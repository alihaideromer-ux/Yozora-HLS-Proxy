import assert from "assert";
import { rewritePlaylist } from "../src/playlist.mjs";

const base = "https://cdn.example.test/anime/episode/master.m3u8";
const proxy = "https://proxy.example.test";
const referer = "https://watch.example.test/";

function upstream(proxyUrl) {
  const parsed = new URL(proxyUrl);
  assert.equal(parsed.origin, proxy);
  assert.equal(parsed.pathname, "/proxy/stream");
  assert.equal(parsed.searchParams.get("referer"), referer);
  return parsed.searchParams.get("url");
}

const master = [
  "#EXTM3U",
  "#EXT-X-VERSION:6",
  "#EXT-X-STREAM-INF:BANDWIDTH=1200000,RESOLUTION=1280x720",
  "720/index.m3u8?token=abc",
  "#EXT-X-STREAM-INF:BANDWIDTH=600000,RESOLUTION=640x360",
  "https://media.example.test/360/index.m3u8"
].join("\n");
const rewrittenMaster = rewritePlaylist(master, base, proxy, referer).trim().split("\n");
assert.equal(rewrittenMaster[0], "#EXTM3U");
assert.equal(upstream(rewrittenMaster[3]), "https://cdn.example.test/anime/episode/720/index.m3u8?token=abc");
assert.equal(upstream(rewrittenMaster[5]), "https://media.example.test/360/index.m3u8");

const media = [
  "#EXTM3U",
  "#EXT-X-TARGETDURATION:6",
  "#EXT-X-KEY:METHOD=AES-128,URI=\"../keys/key.bin?auth=1\"",
  "#EXT-X-MAP:URI=\"../init/segment.mp4\"",
  "#EXTINF:6.0,",
  "segments/00001.m4s?sig=xyz",
  "#EXT-X-ENDLIST"
].join("\r\n");
const rewrittenMedia = rewritePlaylist(media, "https://cdn.example.test/path/level/index.m3u8", proxy, referer).trim().split("\n");
assert.equal(rewrittenMedia[0], "#EXTM3U");
assert.ok(rewrittenMedia[2].startsWith("#EXT-X-KEY:METHOD=AES-128,URI="));
assert.equal(upstream(rewrittenMedia[2].match(/URI="([^"]+)"/)[1]), "https://cdn.example.test/path/keys/key.bin?auth=1");
assert.equal(upstream(rewrittenMedia[3].match(/URI="([^"]+)"/)[1]), "https://cdn.example.test/path/init/segment.mp4");
assert.equal(upstream(rewrittenMedia[5]), "https://cdn.example.test/path/level/segments/00001.m4s?sig=xyz");
assert.equal(rewrittenMedia[6], "#EXT-X-ENDLIST");


const renditions = [
  "#EXTM3U",
  '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",NAME="English",DEFAULT=YES,AUTOSELECT=YES,URI="audio/en/index.m3u8?lang=en"',
  '#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subs",NAME="English",DEFAULT=YES,AUTOSELECT=YES,URI="../subtitles/en/index.m3u8?track=1"',
  '#EXT-X-STREAM-INF:BANDWIDTH=1800000,RESOLUTION=1280x720,AUDIO="audio",SUBTITLES="subs"',
  "video/main.m3u8?quality=720"
].join("\n");
const rewrittenRenditions = rewritePlaylist(renditions, base, proxy, referer).trim().split("\n");
assert.equal(
  upstream(rewrittenRenditions[1].match(/URI="([^"]+)"/)[1]),
  "https://cdn.example.test/anime/episode/audio/en/index.m3u8?lang=en"
);
assert.equal(
  upstream(rewrittenRenditions[2].match(/URI="([^"]+)"/)[1]),
  "https://cdn.example.test/anime/subtitles/en/index.m3u8?track=1"
);
assert.equal(
  upstream(rewrittenRenditions[4]),
  "https://cdn.example.test/anime/episode/video/main.m3u8?quality=720"
);

const nestedMedia = [
  "#EXTM3U",
  "#EXT-X-STREAM-INF:BANDWIDTH=900000",
  "levels/low/playlist.m3u8",
  "#EXT-X-STREAM-INF:BANDWIDTH=2400000",
  "../high/playlist.m3u8?token=nested"
].join("\n");
const rewrittenNested = rewritePlaylist(
  nestedMedia,
  "https://cdn.example.test/catalog/title/master.m3u8",
  proxy,
  referer
).trim().split("\n");
assert.equal(
  upstream(rewrittenNested[2]),
  "https://cdn.example.test/catalog/title/levels/low/playlist.m3u8"
);
assert.equal(
  upstream(rewrittenNested[4]),
  "https://cdn.example.test/catalog/high/playlist.m3u8?token=nested"
);

console.log("Playlist rewrite tests passed: master variants, nested playlists, audio/subtitle renditions, relative/absolute URLs, query strings, AES key URI, EXT-X-MAP URI, and segment paths.");
