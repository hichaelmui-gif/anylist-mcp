import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Runs the real server, because what matters is which paths the whole app
// answers: a path rule in front of it (Cloudflare Access) covers /login, /setup
// and /auth, so the sign-in forms must not be served anywhere else.
describe("sign-in exposure", () => {
  let dir, child, base;
  let output = "";

  before(async () => {
    const port = await new Promise((resolve) => {
      const probe = createServer().listen(0, "127.0.0.1", () => {
        const { port } = probe.address();
        probe.close(() => resolve(port));
      });
    });
    base = `http://127.0.0.1:${port}`;
    dir = mkdtempSync(path.join(tmpdir(), "anylist-mcp-exposure-"));
    writeFileSync(path.join(dir, "allowed-emails.txt"), "a@example.com\n");
    child = spawn(process.execPath, [fileURLToPath(new URL("../src/http/index.js", import.meta.url))], {
      cwd: dir,
      env: {
        PATH: process.env.PATH, HOME: dir, PORT: String(port), DATA_DIR: dir,
        SERVER_SECRET_KEY: "ab".repeat(32), SESSION_SECRET: "test",
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    child.stdout.on("data", (d) => { output += d; });
    child.stderr.on("data", (d) => { output += d; });
    for (let i = 0; i < 100; i += 1) {
      const up = await fetch(`${base}/health`).then((r) => r.ok, () => false);
      if (up) return;
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error(`Server did not start:\n${output}`);
  });

  after(() => {
    child?.kill();
    rmSync(dir, { recursive: true, force: true });
  });

  const post = (url, fields) => fetch(base + url, {
    method: "POST", redirect: "manual", body: new URLSearchParams(fields),
  });

  it("serves the sign-in forms only at their exact paths", async () => {
    for (const url of ["/mcp/auth/login", "/mcp/auth/register", "/AUTH/login", "/Auth/Register", "/LOGIN", "/Setup"]) {
      const res = await post(url, { email: "a@example.com", password: "wrong" });
      const body = await res.text();
      assert.ok(!/Invalid email or password/.test(body), url);
      assert.ok(res.status >= 400, `${url} gave ${res.status}`);
    }
  });

  it("still offers OAuth details and a refusal at /mcp without a sign-in", async () => {
    for (const url of ["/.well-known/oauth-authorization-server", "/mcp/.well-known/oauth-authorization-server"]) {
      assert.equal((await fetch(base + url)).status, 200, url);
    }
    const res = await fetch(`${base}/mcp`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ secret: "oat milk" }),
    });
    assert.equal(res.status, 401);
    assert.ok(!output.includes("oat milk"), "request bodies stay out of the log");
  });

  it("refuses short passwords, then blocks repeated attempts", async () => {
    const short = await post("/auth/register", { email: "a@example.com", password: "short" });
    assert.match(await short.text(), /at least 12 characters/);

    const statuses = [];
    for (let i = 0; i < 10; i += 1) {
      statuses.push((await post("/auth/login", { email: "a@example.com", password: "wrong" })).status);
    }
    assert.equal(statuses[0], 200);
    assert.equal(statuses.at(-1), 429);
  });
});
