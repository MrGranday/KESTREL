import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { makeApp, makeOrg, makeProject, postKey } from "./http-support.ts";

interface AuditJson {
  actor: string;
  action: string;
  target: string;
  at: number;
}

await describe("HTTP /v1/audit (SRS 11.1)", async () => {
  await it("sec_log_02__audit_records_every_write_in_order", async () => {
    const { app } = makeApp();
    const orgId = await makeOrg(app);
    const { ref } = await makeProject(app, orgId);
    await postKey(app, ref, { kind: "secret", name: "s" }, "k1");
    const res = await app.inject({ method: "GET", url: "/v1/audit" });
    assert.equal(res.statusCode, 200);
    const page = res.json<{ items: AuditJson[]; next_cursor: string | null }>();
    assert.deepEqual(
      page.items.map((entry) => entry.action),
      ["org.created", "project.created", "key.created"],
    );
    assert.equal(page.next_cursor, null);
  });

  await it("srs_11_1__audit_pages_are_bounded_and_positional", async () => {
    const { app } = makeApp();
    await makeOrg(app, "a", "k1");
    await makeOrg(app, "b", "k2");
    await makeOrg(app, "c", "k3");
    const first = await app.inject({ method: "GET", url: "/v1/audit?page_size=2" });
    const page1 = first.json<{ items: AuditJson[]; next_cursor: string | null }>();
    assert.equal(page1.items.length, 2);
    assert.ok(page1.next_cursor);
    const second = await app.inject({
      method: "GET",
      url: `/v1/audit?page_size=2&cursor=${encodeURIComponent(page1.next_cursor)}`,
    });
    const page2 = second.json<{ items: AuditJson[]; next_cursor: string | null }>();
    assert.equal(page2.items.length, 1);
    assert.equal(page2.next_cursor, null);
    // No overlap between pages.
    const ids = new Set([...page1.items, ...page2.items].map((e) => e.target));
    assert.equal(ids.size, 3);
  });

  await it("sec_code_02__audit_bad_cursor_is_400", async () => {
    const { app } = makeApp();
    await makeOrg(app);
    const res = await app.inject({ method: "GET", url: "/v1/audit?cursor=!!!" });
    assert.equal(res.statusCode, 400);
  });
});
