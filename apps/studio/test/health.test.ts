import { describe, it } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { fetchHealth, parseBaseUrl } from "../src/lib/health.ts";

await describe("studio health probe", async () => {
  await it("parses_valid_base_urls_and_rejects_the_rest", () => {
    assert.equal(parseBaseUrl("https://api.example.com").hostname, "api.example.com");
    assert.equal(parseBaseUrl("http://127.0.0.1:3001").protocol, "http:");
    assert.equal(parseBaseUrl("http://localhost:3001").hostname, "localhost");
    for (const bad of [
      "",
      "not-a-url",
      "/relative",
      "http://example.com",
      "ftp://example.com/x",
      "https://user:pass@example.com",
      42,
      null,
    ]) {
      assert.throws(() => parseBaseUrl(bad), Error, JSON.stringify(bad));
    }
  });

  await it("reports_ok_only_for_a_matching_health_shape", async () => {
    let mode: "ok" | "error" | "bad-shape" | "hang" = "ok";
    const server = http.createServer((_req, res) => {
      if (mode === "hang") {
        return; // never responds → timeout path
      }
      if (mode === "bad-shape") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ status: "meh" }));
        return;
      }
      if (mode === "error") {
        res.writeHead(500, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: { code: "internal.error" } }));
        return;
      }
      res.writeHead(200, { "content-type": "application/json", "x-request-id": "req_srv" });
      res.end(JSON.stringify({ status: "ok", request_id: "req_srv" }));
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address() as AddressInfo;
    const base = new URL(`http://127.0.0.1:${String(address.port)}`);
    try {
      const status = await fetchHealth(base);
      assert.equal(status.ok, true);
      assert.equal(status.requestId, "req_srv");

      mode = "error";
      assert.equal((await fetchHealth(base)).ok, false);
      mode = "bad-shape";
      assert.equal((await fetchHealth(base)).ok, false);
      mode = "hang";
      assert.equal((await fetchHealth(base, 100)).ok, false);
      assert.equal((await fetchHealth(base, 0)).ok, false);
    } finally {
      server.close();
    }
  });
});
