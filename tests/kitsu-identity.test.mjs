import test from "node:test";
import assert from "node:assert/strict";
import { searchAniListIdentity } from "../src/kitsu-identity.mjs";

function withFetch(mock, run) {
  const original = globalThis.fetch;
  globalThis.fetch = mock;
  return Promise.resolve().then(run).finally(() => { globalThis.fetch = original; });
}

test("Kitsu identity resolver maps a title to AniList and MAL IDs", async () => {
  await withFetch(async input => {
    const url = new URL(input);
    if (url.pathname === "/api/edge/anime") return Response.json({data:[
      {id:"1",attributes:{canonicalTitle:"Cowboy Bebop",titles:{en:"Cowboy Bebop",en_jp:"Cowboy Bebop"}}}
    ]});
    if (url.pathname === "/api/edge/anime/1/mappings") return Response.json({data:[
      {attributes:{externalSite:"anilist/anime",externalId:"1"}},
      {attributes:{externalSite:"myanimelist/anime",externalId:"1"}}
    ]});
    throw new Error("Unexpected request "+url.href);
  }, async () => {
    const result = await searchAniListIdentity("Cowboy Bebop");
    assert.equal(result.provider,"Kitsu");
    assert.equal(result.results.length,1);
    assert.equal(result.results[0].id,1);
    assert.equal(result.results[0].malId,1);
  });
});

test("Kitsu identity resolver omits candidates without AniList mapping", async () => {
  await withFetch(async input => {
    const url = new URL(input);
    if (url.pathname === "/api/edge/anime") return Response.json({data:[
      {id:"2",attributes:{canonicalTitle:"Example Anime",titles:{en:"Example Anime"}}}
    ]});
    if (url.pathname === "/api/edge/anime/2/mappings") return Response.json({data:[]});
    throw new Error("Unexpected request "+url.href);
  }, async () => {
    const result = await searchAniListIdentity("Example Anime");
    assert.deepEqual(result.results,[]);
  });
});

test("Kitsu identity resolver handles short queries without network calls", async () => {
  const result = await searchAniListIdentity("a");
  assert.deepEqual(result.results,[]);
});
