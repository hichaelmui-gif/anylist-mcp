import { describe, it, afterEach } from "node:test";
import assert from "node:assert/strict";
import { isRedirectUriAllowed } from "../src/http/security.js";

describe("isRedirectUriAllowed", () => {
  afterEach(() => { delete process.env.ALLOWED_REDIRECT_HOSTS; });

  it("allows Claude callbacks by default", () => {
    assert.ok(isRedirectUriAllowed("https://claude.ai/api/mcp/auth_callback"));
    assert.ok(isRedirectUriAllowed("https://claude.com/api/mcp/auth_callback"));
  });

  it("allows ChatGPT's two callbacks and nothing else there", () => {
    assert.ok(isRedirectUriAllowed("https://chatgpt.com/connector_platform_oauth_redirect"));
    assert.ok(isRedirectUriAllowed("https://chatgpt.com/connector/oauth/6mt_L-yi2KyC"));
    for (const path of ["", "/", "/connector/oauth/", "/connector/oauth/a/../../x", "/connector/oauth/a/b", "/share/abc", ":8443/connector/oauth/abc"]) {
      assert.ok(!isRedirectUriAllowed(`https://chatgpt.com${path}`), path);
    }
    assert.ok(!isRedirectUriAllowed("http://chatgpt.com/connector/oauth/abc"));
    assert.ok(!isRedirectUriAllowed("https://chatgpt.com.evil.example/connector/oauth/abc"));
  });

  it("allows http only on loopback", () => {
    assert.ok(isRedirectUriAllowed("http://localhost:6274/callback"));
    assert.ok(isRedirectUriAllowed("http://127.0.0.1:8080/cb"));
    assert.ok(!isRedirectUriAllowed("http://claude.ai/api/mcp/auth_callback"));
  });

  it("rejects other hosts, lookalikes, and garbage", () => {
    assert.ok(!isRedirectUriAllowed("https://evil.example/cb"));
    assert.ok(!isRedirectUriAllowed("https://claude.ai.evil.example/cb"));
    assert.ok(!isRedirectUriAllowed("https://evil.example/?x=https://claude.ai"));
    assert.ok(!isRedirectUriAllowed("javascript:alert(1)"));
    assert.ok(!isRedirectUriAllowed(undefined));
  });

  it("adds ALLOWED_REDIRECT_HOSTS on top of the defaults", () => {
    process.env.ALLOWED_REDIRECT_HOSTS = " My.Home-Assistant.io , ";
    assert.ok(isRedirectUriAllowed("https://my.home-assistant.io/redirect/oauth"));
    assert.ok(isRedirectUriAllowed("https://claude.ai/api/mcp/auth_callback"));
    assert.ok(!isRedirectUriAllowed("https://evil.example/cb"));
  });

  it("treats an empty ALLOWED_REDIRECT_HOSTS as just the defaults", () => {
    process.env.ALLOWED_REDIRECT_HOSTS = "";
    assert.ok(isRedirectUriAllowed("https://claude.ai/api/mcp/auth_callback"));
    assert.ok(!isRedirectUriAllowed("https://evil.example/cb"));
  });
});
