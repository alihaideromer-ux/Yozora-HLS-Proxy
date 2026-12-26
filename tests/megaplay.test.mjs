import test from "node:test";
import assert from "node:assert/strict";
import { createCipheriv } from "node:crypto";
import { resolveMegaPlay } from "../src/megaplay.mjs";

function withFetch(mock, run) {
  const original = globalThis.fetch;
  globalThis.fetch = mock;
  return Promise.resolve().then(run).finally(() => { globalThis.fetch = original; });
}
function encryptedPayload(value) {
  const key = Buffer.concat([Buffer.from("i?LMTAx0Q6,:}50U"),Buffer.alloc(16)]);
  const iv = Buffer.from("W0;27ToaUpl_P%'c");
  const cipher = createCipheriv("aes-256-cbc",key,iv);
  return Buffer.concat([cipher.update(JSON.stringify(value)),cipher.final()]).toString("base64url");
}

test("MegaPlay resolves current data-id and encrypted getSourcesNew response", async () => {
  await withFetch(async (input, options) => {
    const url = new URL(input);
    if (url.pathname === "/stream/ani/154587/1/sub") {
      assert.equal(options.headers.Referer,"https://megaplay.buzz/");
      return new Response('<div id="megaplay-player" data-id="174608"></div>');
    }
    if (url.pathname === "/stream/getSourcesNew" && url.searchParams.get("id") === "174608") {
      assert.equal(options.headers.Referer,"https://megaplay.buzz/stream/ani/154587/1/sub");
      assert.equal(options.headers.Origin,"https://megaplay.buzz");
      assert.equal(options.headers["X-Requested-With"],"XMLHttpRequest");
      return Response.json({enc:encryptedPayload({file:"https://media.example/master.m3u8"}),tracks:[
        {kind:"captions",file:"https://media.example/en.vtt",label:"English"},
        {kind:"thumbnails",file:"https://media.example/thumbs.vtt",label:"Thumbnails"}
      ]});
    }
    throw new Error("Unexpected request "+url.href);
  },async()=>{
    const result=await resolveMegaPlay({anilistId:154587,ep:1,type:"sub"});
    assert.equal(result.available,true);
    assert.equal(result.sources[0].url,"https://media.example/master.m3u8");
    assert.equal(result.sources[0].referer,"https://megaplay.buzz/");
    assert.equal(result.sources[0].subtitles.length,1);
  });
});

test("MegaPlay still accepts legacy plaintext source payloads", async () => {
  await withFetch(async input => {
    const url=new URL(input);
    if(url.pathname==="/stream/ani/154587/1/sub") return new Response('<div data-id="174608"></div>');
    if(url.pathname==="/stream/getSourcesNew") return Response.json({sources:{file:"https://media.example/legacy.m3u8"},tracks:[]});
    throw new Error("Unexpected request "+url.href);
  },async()=>{
    const result=await resolveMegaPlay({anilistId:154587,ep:1,type:"sub"});
    assert.equal(result.sources[0].url,"https://media.example/legacy.m3u8");
  });
});

test("MegaPlay distinguishes an unmapped AniList title", async () => {
  await withFetch(async()=>new Response("<title>Error - MegaPlay</title>"),async()=>{
    const result=await resolveMegaPlay({anilistId:154587,ep:1,type:"dub"});
    assert.equal(result.found,false);
    assert.equal(result.reason,"mapping_not_found");
  });
});

test("MegaPlay reports the exact failing upstream stage", async () => {
  await withFetch(async()=>new Response("blocked",{status:403}),async()=>{
    await assert.rejects(resolveMegaPlay({anilistId:154587,ep:1,type:"sub"}),/embed request HTTP 403/);
  });
  await withFetch(async input=>{
    const url=new URL(input);
    if(url.pathname==="/stream/ani/154587/1/sub") return new Response('<div data-id="174608"></div>');
    return new Response("blocked",{status:403});
  },async()=>{
    await assert.rejects(resolveMegaPlay({anilistId:154587,ep:1,type:"sub"}),/source metadata request HTTP 403/);
  });
});

test("MegaPlay uses the anime-sdk legacy getSources endpoint when the new endpoint is unavailable", async () => {
  const requested=[];
  await withFetch(async input => {
    const url=new URL(input); requested.push(url.pathname);
    if(url.pathname==="/stream/ani/154587/1/sub") return new Response('<div data-id="174611"></div>');
    if(url.pathname==="/stream/getSourcesNew") return new Response("not found",{status:404});
    if(url.pathname==="/stream/getSources") return Response.json({sources:{file:"https://media.example/sdk-legacy.m3u8"},tracks:[]});
    throw new Error("Unexpected request "+url.href);
  },async()=>{
    const result=await resolveMegaPlay({anilistId:154587,ep:1,type:"sub"});
    assert.equal(result.sources[0].url,"https://media.example/sdk-legacy.m3u8");
    assert.ok(requested.includes("/stream/getSources"));
  });
});

test("MegaPlay searches AniList titles when no catalogue ID is supplied", async () => {
  await withFetch(async (input, options) => {
    const url=new URL(input);
    if(url.pathname==="/stream/ani/999999/1/sub") return new Response("<title>Error - MegaPlay</title>");
    if(url.hostname==="graphql.anilist.co") {
      assert.equal(options.method,"POST");
      const body=JSON.parse(options.body);
      assert.equal(body.variables.search,"The Exiled Heavy Knight Knows How to Game the System");
      return Response.json({data:{Page:{media:[{
        id:186742,idMal:61014,episodes:12,seasonYear:2025,
        title:{english:"The Exiled Heavy Knight Knows How to Game the System",romaji:"",native:""},
        synonyms:[]
      }]}}});
    }
    if(url.pathname==="/stream/ani/186742/1/sub") return new Response('<div data-id="174612"></div>');
    if(url.pathname==="/stream/getSourcesNew") return Response.json({sources:{file:"https://media.example/exiled-heavy-knight.m3u8"},tracks:[]});
    throw new Error("Unexpected request "+url.href);
  },async()=>{
    const result=await resolveMegaPlay({anilistId:999999,title:"The Exiled Heavy Knight Knows How to Game the System",ep:1,type:"sub"});
    assert.equal(result.available,true);
    assert.equal(result.anilistId,186742);
    assert.equal(result.mappingMethod,"anilist-title-search");
    assert.equal(result.sources[0].url,"https://media.example/exiled-heavy-knight.m3u8");
  });
});

test("MegaPlay rejects invalid IDs and episode values", async()=>{
  await assert.rejects(resolveMegaPlay({anilistId:0,ep:1,type:"sub"}),/valid AniList ID/);
  await assert.rejects(resolveMegaPlay({anilistId:154587,ep:0,type:"sub"}),/valid episode number/);
});

test("MegaPlay falls back from AniList mapping to MAL mapping", async () => {
  const requested=[];
  await withFetch(async (input, options) => {
    const url=new URL(input); requested.push(url.pathname);
    if(url.pathname==="/stream/ani/154587/1/sub") return new Response("not found",{status:404});
    if(url.pathname==="/stream/mal/5114/1/sub") {
      assert.equal(options.headers.Referer,"https://megaplay.buzz/");
      return new Response('<div data-id="174609"></div>');
    }
    if(url.pathname==="/stream/getSourcesNew") return Response.json({sources:{file:"https://media.example/mal.m3u8"},tracks:[]});
    throw new Error("Unexpected request "+url.href);
  },async()=>{
    const result=await resolveMegaPlay({anilistId:154587,malId:5114,ep:1,type:"sub"});
    assert.equal(result.available,true);
    assert.equal(result.sources[0].url,"https://media.example/mal.m3u8");
    assert.ok(requested.includes("/stream/mal/5114/1/sub"));
  });
});

test("MegaPlay uses Anikoto episode embed IDs when external ID mappings are missing", async () => {
  const requested=[];
  await withFetch(async (input, options) => {
    const url=new URL(input); requested.push(url.pathname);
    if(url.pathname==="/recent-anime") return Response.json({data:[{id:77,title:"Catalog Only Series"}]});
    if(url.pathname==="/series/77") return Response.json({data:{episodes:[
      {number:1,episode_embed_id:"835403",embed_url:{sub:"https://megaplay.buzz/stream/s-2/835403/sub"}}
    ]}});
    if(url.pathname==="/stream/s-2/835403/sub") {
      assert.equal(options.headers.Referer,"https://megaplay.buzz/");
      return new Response('<div data-id="174610"></div>');
    }
    if(url.pathname==="/stream/getSourcesNew") return Response.json({sources:{file:"https://media.example/catalog.m3u8"},tracks:[]});
    throw new Error("Unexpected request "+url.href);
  },async()=>{
    const result=await resolveMegaPlay({title:"Catalog Only Series",ep:1,type:"sub"});
    assert.equal(result.available,true);
    assert.equal(result.anikotoId,"77");
    assert.equal(result.sources[0].url,"https://media.example/catalog.m3u8");
    assert.ok(requested.includes("/series/77"));
  });
});
