import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { createControlClient } from "../src/control/client.ts";

function org(id: string): Record<string, unknown> {
  return { id, name: id, plan: "free", created_at: 1 };
}

function pageBody(ids: readonly string[], cursor: string | null): unknown {
  return { items: ids.map(org), next_cursor: cursor };
}

await describe("control pagination iterator", async () => {
  let server: http.Server;
  let origin: string;
  let requestedCursors: (string | null)[] = [];
  let responder: (cursor: string | null) => unknown = () => pageBody([], null);

  before(async () => {
    server = http.createServer((req, res) => {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      const cursor = url.searchParams.get("cursor");
      requestedCursors.push(cursor);
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(responder(cursor)));
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  after(() => {
    server.close();
  });

  await it("fr_dx_002__iterate_follows_next_cursor_until_null", async () => {
    requestedCursors = [];
    responder = (cursor) => {
      if (cursor === null) return pageBody(["a", "b"], "C1");
      if (cursor === "C1") return pageBody(["c"], "C2");
      return pageBody(["d"], null);
    };
    const client = createControlClient({ baseUrl: origin });
    const ids: string[] = [];
    for await (const item of client.orgs.iterate({ pageSize: 2 })) {
      ids.push(item.id);
    }
    assert.deepEqual(ids, ["a", "b", "c", "d"]);
    assert.deepEqual(requestedCursors, [null, "C1", "C2"]);
  });

  await it("fr_dx_002__iterate_resumes_from_a_supplied_cursor", async () => {
    requestedCursors = [];
    responder = (cursor) => {
      if (cursor === "START") return pageBody(["x"], null);
      return pageBody([], null);
    };
    const client = createControlClient({ baseUrl: origin });
    const ids: string[] = [];
    for await (const item of client.orgs.iterate({ cursor: "START" })) {
      ids.push(item.id);
    }
    assert.deepEqual(ids, ["x"]);
    assert.deepEqual(requestedCursors, ["START"]);
  });

  await it("fr_dx_002__repeated_cursor_fails_closed", async () => {
    requestedCursors = [];
    responder = () => pageBody(["loop"], "LOOP");
    const client = createControlClient({ baseUrl: origin });
    await assert.rejects(async () => {
      for await (const item of client.orgs.iterate()) {
        assert.ok(item.id);
      }
    }, /client\.invalid_config/);
  });
});
