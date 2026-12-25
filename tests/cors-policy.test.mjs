import test from "node:test";
import assert from "node:assert/strict";
import { isAllowedOrigin } from "../src/cors-policy.mjs";

test("allows configured origins exactly", () => {
  assert.equal(isAllowedOrigin("https://legacy.example.com", ["https://legacy.example.com"]), true);
  assert.equal(isAllowedOrigin("https://sub.legacy.example.com", ["https://legacy.example.com"]), false);
});

test("allows future preview deployment and branch aliases for the two Pages projects", () => {
  for (const origin of [
    "https://a1b2c3d4.tsukiro-pr-preview.pages.dev",
    "https://feature-branch.tsukiro-pr-preview.pages.dev",
    "https://a1b2c3d4.yozora-engine-pr-preview.pages.dev",
    "https://engine-feature.yozora-engine-pr-preview.pages.dev"
  ]) assert.equal(isAllowedOrigin(origin), true, origin);
});

test("rejects lookalike domains and unsafe origin forms", () => {
  for (const origin of [
    "https://tsukiro-pr-preview.pages.dev",
    "https://eviltsukiro-pr-preview.pages.dev",
    "https://a.tsukiro-pr-preview.pages.dev.evil.test",
    "http://a.tsukiro-pr-preview.pages.dev",
    "https://a.tsukiro-pr-preview.pages.dev:8443",
    "https://a.tsukiro-pr-preview.pages.dev/path",
    "not a url"
  ]) assert.equal(isAllowedOrigin(origin), false, origin);
});
