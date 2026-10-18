import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import {
  CONTROL_REQUEST_ID_HEADER,
  ControlClient,
  IDEMPOTENCY_KEY_HEADER,
  REPLAY_HEADER,
  newIdempotencyKey,
} from "../src/control/client.ts";
import { parseOrg } from "../src/control/parse.ts";

interface Seen {
  method: string;
  url: string;
  requestId: string | undefined;
  idempotencyKey: string | undefined;
  body: string;
}

let seen: Seen | undefined;
let handler: (req: http.IncomingMessage, res: http.ServerResponse) => void = (_req, res) => {
  res.writeHead(200, { "content-type": "application/json" });
  res.end("{}");
};

const ORG = { id: "org_1", name: "Acme", plan: "free", created_at: 1 };

function sendJson(res: http.ServerResponse, status: number, body: unknown, headers = {}): void {
  res.writeHead(status, { "content-type": "application/json", ...headers });
  res.end(JSON.stringify(body));
}

await describe("control client config (fail closed)", async () => {
  await it("fr_dx_002__invalid_config_matrix_rejected", () => {
    const bad = [
      { baseUrl: "" },
      { baseUrl: "not-a-url" },
      { baseUrl: "http://example.com" },
      { baseUrl: "https://user:pass@example.com" },
      { baseUrl: "ftp://example.com" },
      { baseUrl: "https://example.com", timeoutMs: 0 },
      { baseUrl: "https://example.com", timeoutMs: 61_000 },
      { baseUrl: "https://example.com", maxBodyBytes: 0 },
      { baseUrl: "https://example.com", maxBodyBytes: 100_000_000 },
    ];
    for (const config of bad) {
      assert.throws(
        () => ControlClient.create(config),
        (error: unknown) =>
          error instanceof Error && (error as { code?: string }).code === "client.invalid_config",
        JSON.stringify(config),
      );
    }
  });

  await it("fr_api_013__idempotency_key_is_prefixed_and_bounded", () => {
    const key = newIdempotencyKey();
    assert.match(key, /^idem_[0-9a-f]{26}$/);
    assert.notEqual(key, newIdempotencyKey());
  });
});

await describe("control client requests", async () => {
  let server: http.Server;
  let origin: string;

  before(async () => {
    server = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (chunk: Buffer) => chunks.push(chunk));
      req.on("end", () => {
        // NOTE (reviewed): object-injection warning is a known-safe test stub;
        // header names are module constants.
        seen = {
          method: req.method ?? "",
          url: req.url ?? "",
          requestId: req.headers[CONTROL_REQUEST_ID_HEADER] as string | undefined,
          idempotencyKey: req.headers[IDEMPOTENCY_KEY_HEADER] as string | undefined,
          body: Buffer.concat(chunks).toString("utf8"),
        };
        handler(req, res);
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  after(() => {
    server.close();
  });

  await it("fr_dx_002__get_sends_request_id_and_no_idempotency_key", async () => {
    handler = (_req, res) => sendJson(res, 200, ORG);
    const client = ControlClient.create({ baseUrl: origin });
    const result = await client.request({
      method: "GET",
      path: "/v1/orgs/org_1",
      parse: parseOrg,
    });
    assert.equal(result.data.id, "org_1");
    assert.equal(result.replay, false);
    assert.equal(result.requestId.startsWith("req_"), true);
    assert.equal(seen?.method, "GET");
    assert.equal(seen?.url, "/v1/orgs/org_1");
    assert.equal(seen?.requestId, result.requestId);
    assert.equal(seen?.idempotencyKey, undefined);
  });

  await it("fr_dx_002__write_sends_idempotency_key_and_reports_replay", async () => {
    handler = (_req, res) => sendJson(res, 201, ORG, { [REPLAY_HEADER]: "true" });
    const client = ControlClient.create({ baseUrl: origin });
    const result = await client.request({
      method: "POST",
      path: "/v1/orgs",
      body: { name: "Acme" },
      idempotencyKey: "idem_fixed",
      parse: parseOrg,
    });
    assert.equal(result.replay, true);
    assert.equal(seen?.idempotencyKey, "idem_fixed");
    assert.equal(seen?.body, JSON.stringify({ name: "Acme" }));
  });

  await it("fr_dx_002__over_long_idempotency_key_fails_closed", async () => {
    const client = ControlClient.create({ baseUrl: origin });
    await assert.rejects(
      client.request({
        method: "POST",
        path: "/v1/orgs",
        body: { name: "Acme" },
        idempotencyKey: "x".repeat(129),
        parse: parseOrg,
      }),
      /client\.invalid_config/,
    );
  });

  await it("fr_dx_002__server_errors_map_to_structured_codes", async () => {
    const client = ControlClient.create({ baseUrl: origin });
    const cases: ReadonlyArray<readonly [number, string]> = [
      [400, "control.bad_request"],
      [404, "control.not_found"],
      [409, "control.conflict"],
      [501, "control.not_implemented"],
      [500, "internal.error"],
    ];
    for (const [status, code] of cases) {
      const retryable = code === "control.conflict";
      handler = (_req, res) =>
        sendJson(res, status, {
          error: { code, message: "nope", request_id: "req_srv", retryable },
        });
      await assert.rejects(
        client.request({ method: "GET", path: "/v1/orgs/org_1", parse: parseOrg }),
        (error: unknown) =>
          error instanceof Error &&
          (error as { code?: string }).code === code &&
          (error as { requestId?: string }).requestId === "req_srv",
        `status ${status}`,
      );
    }
  });

  await it("fr_dx_002__malformed_success_body_is_bad_response_with_real_request_id", async () => {
    handler = (_req, res) => sendJson(res, 200, { id: 5 });
    const client = ControlClient.create({ baseUrl: origin });
    await assert.rejects(
      client.request({ method: "GET", path: "/v1/orgs/org_1", parse: parseOrg }),
      (error: unknown) =>
        error instanceof Error &&
        (error as { code?: string }).code === "client.bad_response" &&
        (error as { requestId?: string }).requestId?.startsWith("req_") === true,
    );
  });

  await it("fr_dx_002__malformed_json_is_bad_response", async () => {
    handler = (_req, res) => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end("{not json");
    };
    const client = ControlClient.create({ baseUrl: origin });
    await assert.rejects(
      client.request({ method: "GET", path: "/v1/orgs/org_1", parse: parseOrg }),
      /client\.bad_response/,
    );
  });

  await it("fr_dx_002__timeout_is_client_timeout", async () => {
    handler = () => {
      // Never respond; the client timeout must fire.
    };
    const client = ControlClient.create({ baseUrl: origin, timeoutMs: 50 });
    await assert.rejects(
      client.request({ method: "GET", path: "/v1/orgs/org_1", parse: parseOrg }),
      /client\.timeout/,
    );
  });

  await it("fr_api_003__origin_changing_and_dotdot_paths_are_rejected", async () => {
    const client = ControlClient.create({ baseUrl: origin });
    await assert.rejects(
      client.request({ method: "GET", path: "https://evil.example/x", parse: parseOrg }),
      /client\.invalid_config/,
    );
    await assert.rejects(
      client.request({ method: "GET", path: "/a/../b", parse: parseOrg }),
      /client\.invalid_config/,
    );
  });
});
