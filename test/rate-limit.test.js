import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { createRateLimiter } from "../src/http/rate-limit.js";

function call(limiter, ip) {
  const result = { passed: false, status: null, headers: {} };
  const res = {
    setHeader: (k, v) => { result.headers[k] = v; },
    status(code) { result.status = code; return this; },
    send() { return this; },
  };
  limiter({ ip, method: "POST", path: "/auth/login" }, res, () => { result.passed = true; });
  return result;
}

describe("createRateLimiter", () => {
  const log = console.log;
  before(() => { console.log = () => {}; });
  after(() => { console.log = log; });

  it("limits each client separately and resets after the window", () => {
    let time = 0;
    const limiter = createRateLimiter({ windowMs: 1000, maxPerIp: 2, now: () => time });
    assert.ok(call(limiter, "a").passed);
    assert.ok(call(limiter, "a").passed);
    time = 400;
    const refused = call(limiter, "a");
    assert.equal(refused.passed, false);
    assert.equal(refused.status, 429);
    assert.equal(refused.headers["Retry-After"], "1");
    assert.ok(call(limiter, "b").passed);
    time = 1000;
    assert.ok(call(limiter, "a").passed);
  });

  it("applies the overall ceiling to guesses spread over many addresses", () => {
    const limiter = createRateLimiter({ windowMs: 1000, maxPerIp: 5, maxTotal: 3, now: () => 0 });
    const passed = ["a", "b", "c", "d"].map((ip) => call(limiter, ip).passed);
    assert.deepEqual(passed, [true, true, true, false]);
  });
});
