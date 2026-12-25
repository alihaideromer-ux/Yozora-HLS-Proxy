import test from "node:test";
import assert from "node:assert/strict";
import { isAllowedHost } from "../src/proxy-policy.mjs";

const env = { ALLOWED_HOSTS: "example.com,stream.animeparadise.moe" };

test("allows exact numbered Xanime CDN hosts without manual entries", () => {
  for (const host of ["xanivsrc1.org", "xanivsrc6.org", "xanivsrc27.org"]) {
    assert.equal(isAllowedHost(host, env), true, host + " should be allowed");
  }
});

test("does not broaden Xanime CDN trust to lookalike or suffix hosts", () => {
  for (const host of ["xanivsrc.org", "xanivsrc6.com", "xanivsrc6.org.evil.test", "fake-xanivsrc6.org", "xanivsrc6.org.evil"]) {
    assert.equal(isAllowedHost(host, env), false, host + " should be rejected");
  }
});

test("preserves explicitly configured provider hosts and subdomains", () => {
  assert.equal(isAllowedHost("example.com", env), true);
  assert.equal(isAllowedHost("cdn.example.com", env), true);
  assert.equal(isAllowedHost("stream.animeparadise.moe", env), true);
});

console.log("Proxy host policy tests passed: numbered Xanime CDN family, lookalike rejection, and configured hosts.");

test("allows documented MegaPlay media CDN families and subdomains", () => {
  for (const host of ["kotocdn.site","megap.kotocdn.site","mewstream.buzz","cdn.mewstream.buzz","lostproject.club","voltara.click"]) {
    assert.equal(isAllowedHost(host, env), true, host + " should be allowed");
  }
});
test("rejects lookalike MegaPlay CDN hostnames", () => {
  for (const host of ["evil-kotocdn.site","kotocdn.site.evil.test","notmewstream.buzz"]) {
    assert.equal(isAllowedHost(host, env), false, host + " should be rejected");
  }
});
