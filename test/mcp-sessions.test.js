import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createSessionStore } from "../src/http/mcp-sessions.js";

describe("createSessionStore", () => {
  it("returns a session only to the user that owns it", () => {
    const store = createSessionStore();
    const entry = { userId: "user-a", transport: {} };
    store.set("sid1", entry);

    assert.equal(store.get("sid1", "user-a"), entry);     // owner
    assert.equal(store.get("sid1", "user-b"), null);      // another user's bearer
    assert.equal(store.get("unknown", "user-a"), null);   // unknown session
  });

  it("stops returning a session once deleted", () => {
    const store = createSessionStore();
    store.set("sid1", { userId: "user-a" });
    store.delete("sid1");
    assert.equal(store.get("sid1", "user-a"), null);
  });

  it("closes idle sessions, but not used ones or those tied to a connection", () => {
    let time = 0;
    const closed = [];
    const entry = (name, extra) => ({ userId: "u", server: { close: async () => closed.push(name) }, ...extra });
    const store = createSessionStore({ idleMs: 100, now: () => time });
    store.set("idle", entry("idle"));
    store.set("used", entry("used"));
    store.set("sse", entry("sse", { endsWithConnection: true }));
    time = 60;
    store.get("used", "u");
    time = 120;

    assert.equal(store.sweep(), 1);
    assert.deepEqual(closed, ["idle"]);
    assert.equal(store.get("idle", "u"), null);
    assert.ok(store.get("used", "u"));
    assert.ok(store.get("sse", "u"));
  });
});
