import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { KestrelClient, REQUEST_ID_HEADER, isSecretKey, newRequestId } from "../src/client.ts";
import { API_KEY_HEADER } from "../src/client.ts";

const PUBLISHABLE = "sb_publishable_testkey1234567890";
const SECRET = "sb_secret_testkey1234567890abcdef";

interface Seen {
  url: string;
  apiKey: string | undefined;
  requestId: string | undefined;
}
let seen: Seen | undefined;
let handler: (req: http.IncomingMessage, res: http.ServerResponse) => void = (_req, res) => {
  res.writeHead(200, { "content-type": "application/json" });
  res.end("{}");
};

await describe("sdk client config (fail closed)", async () => {
  await it("fr_dx_002__invalid_config_matrix_rejected", () => {
    const bad = [
      { baseUrl: "", apiKey: PUBLISHABLE },
      { baseUrl: "not-a-url", apiKey: PUBLISHABLE },
      { baseUrl: "http://example.com", apiKey: PUBLISHABLE }, // http only for loopback
      { baseUrl: "https://user:pass@example.com", apiKey: PUBLISHABLE },
      { baseUrl: "ftp://example.com", apiKey: PUBLISHABLE },
      { baseUrl: "https://example.com", apiKey: "" },
      { baseUrl: "https://example.com", apiKey: "bearer xyz" }, // unknown prefix
      { baseUrl: "https://example.com", apiKey: PUBLISHABLE, timeoutMs: 0 },
      { baseUrl: "https://example.com", apiKey: PUBLISHABLE, timeoutMs: 61_000 },
      { baseUrl: "https://example.com", apiKey: PUBLISHABLE, maxBodyBytes: 0 },
      { baseUrl: "https://example.com", apiKey: PUBLISHABLE, maxBodyBytes: 100_000_000 },
    ];
    for (const config of bad) {
      assert.throws(
        () => KestrelClient.create(config),
        (error: unknown) =>
          error instanceof Error && (error as { code?: string }).code === "client.invalid_config",
        JSON.stringify(config),
      );
    }
  });

  await it("fr_api_003__rejects_origin_changing_and_dotdot_paths", async () => {
    const client = KestrelClient.create({ baseUrl: "https://example.com", apiKey: PUBLISHABLE });
    await assert.rejects(client.request("https://evil.example/x"), /client\.invalid_config/);
    await assert.rejects(client.request("no-leading-slash"), /client\.invalid_config/);
    await assert.rejects(client.request("/a/../b"), /client\.invalid_config/);
    await assert.rejects(
      client.request("/ok", { method: "TRACE" as never }),
      /client\.invalid_config/,
    );
  });
});

await describe("sdk client requests", async () => {
  let server: http.Server;
  let origin: string;

  before(async () => {
    server = http.createServer((req, res) => {
      // NOTE (reviewed): the two security/detect-object-injection warnings on
      // the next lines are known-safe — keys are module constants
      // (API_KEY_HEADER/REQUEST_ID_HEADER), and this is a test-only stub.
      seen = {
        url: req.url ?? "",
        apiKey: req.headers[API_KEY_HEADER] as string | undefined,
        requestId: req.headers[REQUEST_ID_HEADER] as string | undefined,
      };
      handler(req, res);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address() as AddressInfo;
    origin = `http://127.0.0.1:${String(address.port)}`;
  });

  after(async () => {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error === undefined ? resolve() : reject(error))),
    );
  });

  const json = (status: number, body: unknown): typeof handler => {
    return (_req, res) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    };
  };

  await it("fr_api_003__sends_apikey_and_request_id_headers", async () => {
    handler = json(200, { ok: true });
    const client = KestrelClient.create({ baseUrl: origin, apiKey: PUBLISHABLE });
    const { data, requestId } = await client.request("/v1/things");
    assert.deepEqual(data, { ok: true });
    assert.equal(seen?.apiKey, PUBLISHABLE);
    assert.match(seen?.requestId ?? "", /^req_[0-9a-f]{26}$/);
    assert.equal(requestId, seen?.requestId);
  });

  await it("sec_sec_01__api_key_never_in_url_errors_or_logs", async () => {
    handler = json(500, {
      error: { code: "internal.error", message: "boom", request_id: "req_s", retryable: false },
    });
    const client = KestrelClient.create({ baseUrl: origin, apiKey: SECRET });
    await assert.rejects(client.request("/v1/things?debug=1"), (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.ok(!seen?.url.includes(SECRET), `key leaked in url: ${seen?.url}`);
      assert.ok(!String(error).includes(SECRET), "key leaked in error text");
      return true;
    });
  });

  await it("fr_api_003__server_error_shape_passes_through", async () => {
    handler = json(403, {
      error: { code: "policy.denied", message: "Denied.", request_id: "req_srv", retryable: false },
    });
    const client = KestrelClient.create({ baseUrl: origin, apiKey: PUBLISHABLE });
    await assert.rejects(client.request("/v1/things"), (error: unknown) => {
      const err = error as { code?: string; requestId?: string };
      return err.code === "policy.denied" && err.requestId === "req_srv";
    });
  });

  await it("sec_code_07__malformed_json_fails_closed", async () => {
    handler = (_req, res) => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end("not json{{");
    };
    const client = KestrelClient.create({ baseUrl: origin, apiKey: PUBLISHABLE });
    await assert.rejects(client.request("/v1/things"), (error: unknown) => {
      return (error as { code?: string }).code === "client.bad_response";
    });
  });

  await it("sec_code_07__oversized_response_rejected_before_read", async () => {
    handler = (_req, res) => {
      res.writeHead(200, {
        "content-type": "application/json",
        "content-length": "100",
      });
      res.end(JSON.stringify({ pad: "x".repeat(80) }));
    };
    const client = KestrelClient.create({ baseUrl: origin, apiKey: PUBLISHABLE, maxBodyBytes: 16 });
    await assert.rejects(client.request("/v1/things"), (error: unknown) => {
      return (error as { code?: string }).code === "client.bad_response";
    });
  });

  await it("sec_code_07__timeout_reports_client_timeout", async () => {
    handler = () => {
      /* never responds */
    };
    const client = KestrelClient.create({ baseUrl: origin, apiKey: PUBLISHABLE, timeoutMs: 100 });
    await assert.rejects(client.request("/v1/slow"), (error: unknown) => {
      return (error as { code?: string }).code === "client.timeout";
    });
  });

  await it("nfr_obs_001__request_ids_unique_per_call", async () => {
    handler = json(200, {});
    const client = KestrelClient.create({ baseUrl: origin, apiKey: PUBLISHABLE });
    const first = await client.request("/a");
    const second = await client.request("/a");
    assert.notEqual(first.requestId, second.requestId);
  });

  await it("fr_api_007__secret_key_detectable_for_docs_guardrails", () => {
    assert.equal(isSecretKey(SECRET), true);
    assert.equal(isSecretKey(PUBLISHABLE), false);
    assert.match(newRequestId(), /^req_[0-9a-f]{26}$/);
  });
});
