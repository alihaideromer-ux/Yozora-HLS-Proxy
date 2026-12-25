import test from "node:test";
import assert from "node:assert/strict";
import { resolveAnimeParadise, searchAnimeParadise } from "../src/animeparadise.mjs";

function json(data) {
  return new Response(JSON.stringify(data), { status: 200, headers: { "Content-Type": "application/json" } });
}
function withFetch(mock, run) {
  const original = globalThis.fetch;
  globalThis.fetch = mock;
  return Promise.resolve().then(run).finally(() => { globalThis.fetch = original; });
}

test("AnimeParadise resolves an exact title and episode to an HLS source", async () => {
  await withFetch(async input => {
    const url = new URL(input);
    if (url.pathname === "/search") return json({ data: [{ _id: "anime-1", title: "Frieren", alternativeTitle: { english: "Frieren: Beyond Journey's End" } }] });
    if (url.pathname === "/anime/anime-1/episode") return json({ data: [{ uid: "ep-1", number: "1", title: "Episode 1" }] });
    if (url.pathname === "/ep/ep-1") return json({ data: { episode: { streamLink: "https://origin.example/master.m3u8", subData: [{ file: "https://subs.example/en.vtt", label: "English" }] } } });
    throw new Error("Unexpected request " + url.href);
  }, async () => {
    const result = await resolveAnimeParadise({ title: "Frieren: Beyond Journey's End", ep: 1, type: "sub" });
    assert.equal(result.provider, "AnimeParadise");
    assert.equal(result.available, true);
    assert.equal(result.sources.length, 1);
    assert.match(result.sources[0].url, /^https:\/\/stream\.animeparadise\.moe\/m3u8\?url=/);
    assert.equal(result.sources[0].subtitles[0].label, "English");
  });
});

test("AnimeParadise reports missing titles and episodes separately", async () => {
  await withFetch(async input => {
    const url = new URL(input);
    if (url.pathname === "/search") return json({ data: [{ _id: "anime-2", title: "Other Show" }] });
    if (url.pathname === "/anime/anime-2/episode") return json({ data: [{ uid: "ep-1", number: "1" }] });
    throw new Error("Unexpected request " + url.href);
  }, async () => {
    const missing = await resolveAnimeParadise({ title: "No Such Anime", ep: 1 });
    assert.equal(missing.found, false);
    const missingEpisode = await resolveAnimeParadise({ title: "Other Show", ep: 8 });
    assert.equal(missingEpisode.found, true);
    assert.equal(missingEpisode.reason, "episode_not_found");
  });
});

test("AnimeParadise reports Dub as unsupported without making a request", async () => {
  await withFetch(async () => { throw new Error("fetch should not be called"); }, async () => {
    await assert.rejects(
      resolveAnimeParadise({ title: "Frieren", ep: 1, type: "dub" }),
      /Sub only/
    );
  });
});

test("AnimeParadise title discovery returns ranked provider-specific matches", async () => {
  await withFetch(async input => {
    const url = new URL(input);
    if (url.pathname === "/search") return json({ data: [
      { _id: "anime-1", title: "Sousou no Frieren", alternativeTitle: { english: "Frieren: Beyond Journey's End", romaji: "Sousou no Frieren" } },
      { _id: "anime-2", title: "Other Series" }
    ] });
    throw new Error("Unexpected request " + url.href);
  }, async () => {
    const result = await searchAnimeParadise("Frieren: Beyond Journey's End");
    assert.equal(result.provider, "AnimeParadise");
    assert.equal(result.results.length, 1);
    assert.equal(result.results[0].provider, "AnimeParadise");
    assert.equal(result.results[0].providerId, "anime-1");
    assert.equal(result.results[0].title, "Frieren: Beyond Journey's End");
  });
});

test("AnimeParadise resolver skips title search when a provider ID is supplied", async () => {
  await withFetch(async input => {
    const url = new URL(input);
    if (url.pathname === "/anime/anime-known/episode") return json({ data: [{ uid:"ep-known", number:"2" }] });
    if (url.pathname === "/ep/ep-known") return json({ data: { episode: { streamLink:"https://origin.example/known.m3u8" } } });
    throw new Error("Unexpected request " + url.href);
  }, async () => {
    const result = await resolveAnimeParadise({ title:"Known Anime", providerId:"anime-known", ep:2, type:"sub" });
    assert.equal(result.available, true);
    assert.equal(result.episode, 2);
  });
});
