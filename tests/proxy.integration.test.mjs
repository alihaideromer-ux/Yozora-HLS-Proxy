import assert from "node:assert/strict";

const proxyBase = process.env.PROXY_BASE || "https://yozora-hls-proxy.alihaideromer.workers.dev/proxy/stream";
const sources = {
  aes: "https://samplefiles-cdn.com/streaming/hls/aes128/playlist.m3u8",
  fmp4: "https://samplefiles-cdn.com/streaming/hls/fmp4/playlist.m3u8"
};

function proxied(upstream) {
  return proxyBase + "?url=" + encodeURIComponent(upstream);
}

async function fetchText(url, label) {
  const response = await fetch(url);
  assert.equal(response.status, 200, label + " returned HTTP " + response.status);
  return response.text();
}

async function fetchResource(url, label) {
  const response = await fetch(url);
  assert.equal(response.status, 200, label + " returned HTTP " + response.status);
  const bytes = new Uint8Array(await response.arrayBuffer());
  assert.ok(bytes.length > 0, label + " returned an empty body");
  return { response, bytes };
}

const aesManifest = await fetchText(proxied(sources.aes), "AES-128 manifest");
assert.match(aesManifest, /#EXT-X-KEY:METHOD=AES-128/i, "AES-128 key tag is missing");
const keyUri = aesManifest.match(/#EXT-X-KEY:[^\r\n]*URI="([^"]+)"/i)?.[1];
assert.ok(keyUri, "AES-128 key URI is missing");
assert.ok(keyUri.startsWith(proxyBase), "AES-128 key URI was not rewritten through the proxy");
const { bytes: keyBytes } = await fetchResource(keyUri, "AES-128 key");
assert.equal(keyBytes.length, 16, "AES-128 key must contain 16 bytes");

const fmp4Manifest = await fetchText(proxied(sources.fmp4), "fMP4 manifest");
assert.match(fmp4Manifest, /#EXT-X-MAP:/i, "fMP4 initialization map is missing");
const mapUri = fmp4Manifest.match(/#EXT-X-MAP:[^\r\n]*URI="([^"]+)"/i)?.[1];
assert.ok(mapUri, "fMP4 initialization map URI is missing");
assert.ok(mapUri.startsWith(proxyBase), "fMP4 initialization map URI was not rewritten through the proxy");
const { bytes: mapBytes } = await fetchResource(mapUri, "fMP4 initialization map");
assert.ok(mapBytes.length > 8, "fMP4 initialization map is unexpectedly short");

const segmentPath = fmp4Manifest.split(/\r?\n/).map(line => line.trim()).find(line => line && !line.startsWith("#"));
assert.ok(segmentPath, "fMP4 media segment URI is missing");
assert.ok(segmentPath.startsWith(proxyBase), "fMP4 media segment URI was not rewritten through the proxy");
await fetchResource(segmentPath, "fMP4 media segment");

// Live integration coverage runs against the deployed Cloudflare Worker.\nconsole.log("Proxy integration tests passed: AES-128 manifest and 16-byte key, fMP4 EXT-X-MAP and media segment.");
// Verify that the proxy forwards a caller-supplied Referer header upstream.
const refererValue = "https://yozora.example/hls-lab/";
const refererUrl = proxied("https://httpbingo.org/headers") + "&referer=" + encodeURIComponent(refererValue);
const refererResponse = await fetch(refererUrl);
assert.equal(refererResponse.status, 200, "Referer echo endpoint returned HTTP " + refererResponse.status);
const echoed = await refererResponse.json();
const echoedReferer = echoed.headers?.Referer || echoed.headers?.referer || [];
assert.ok((Array.isArray(echoedReferer) ? echoedReferer : [echoedReferer]).includes(refererValue), "Upstream did not receive the supplied Referer header");
console.log("Referer forwarding test passed: upstream received the supplied Referer header.");


// Verify media requests use a browser-like User-Agent rather than the old bot-style default.
const uaResponse = await fetch(proxied("https://httpbingo.org/headers"));
assert.equal(uaResponse.status, 200, "User-Agent echo endpoint returned HTTP " + uaResponse.status);
const uaPayload = await uaResponse.json();
const echoedUa = uaPayload.headers?.["User-Agent"] || uaPayload.headers?.["user-agent"] || [];
assert.ok((Array.isArray(echoedUa) ? echoedUa : [echoedUa]).some(value => /Chrome\/131/.test(value)), "Upstream did not receive the browser-like Chrome User-Agent");
console.log("Upstream User-Agent forwarding test passed: browser-like Chrome UA reached upstream.");
