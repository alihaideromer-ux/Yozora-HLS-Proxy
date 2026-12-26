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

test("MegaPlay resolves encrypted getSourcesNew and keeps subtitle tracks", async () => {
  await withFetch(async (input, options) => {
    const url = new URL(input);
    if (url.pathname === "/stream/ani/154587/1/sub") {
      assert.equal(options.headers.Referer,"https://megaplay.buzz/");
      return new Response('<div id="megaplay-player" data-id="174608"></div>');
    }
    if (url.pathname === "/stream/getSourcesNew" && url.searchParams.get("id") === "174608") {
      assert.equal(options.headers.Referer,"https://megaplay.buzz/stream/ani/154587/1/sub");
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
    assert.equal(result.sources[0].referer,"https://megaplay.buzz/stream/ani/154587/1/sub");
    assert.equal(result.sources[0].subtitles.length,1);
    assert.equal(result.resolution.routesSucceeded,1);
  });
});

test("MegaPlay falls back to legacy getSources when getSourcesNew fails", async () => {
  await withFetch(async input => {
    const url=new URL(input);
    if(url.pathname==="/stream/ani/154587/1/sub") return new Response('<div data-id="174608"></div>');
    if(url.pathname==="/stream/getSourcesNew") return new Response("not found",{status:404});
    if(url.pathname==="/stream/getSources") {
      assert.equal(url.searchParams.get("platform"),"OTHER");
      assert.equal(url.searchParams.get("st"),"other");
      return Response.json({sources:{file:"https://media.example/legacy.m3u8"},tracks:[]});
    }
    throw new Error("Unexpected request "+url.href);
  },async()=>{
    const result=await resolveMegaPlay({anilistId:154587,ep:1,type:"sub"});
    assert.equal(result.sources[0].url,"https://media.example/legacy.m3u8");
    assert.equal(result.sources[0].sourceEndpoint,"getSources fallback");
  });
});

test("MegaPlay discovers and resolves additional player routes advertised by the embed", async () => {
  await withFetch(async input => {
    const url=new URL(input);
    if(url.hostname==="megaplay.buzz"&&url.pathname==="/stream/ani/154587/1/sub") {
      return new Response('<div data-id="174608"></div><a href="https://vidtube.site/stream/ani/154587/1/sub">Server 2</a>');
    }
    if(url.hostname==="vidtube.site"&&url.pathname==="/stream/ani/154587/1/sub") {
      return new Response('<div data-id="174609"></div>');
    }
    if(url.hostname==="megaplay.buzz"&&url.pathname==="/stream/getSourcesNew") {
      assert.equal(url.searchParams.get("id"),"174608");
      return Response.json({sources:{file:"https://media.example/a/master.m3u8"},tracks:[]});
    }
    if(url.hostname==="vidtube.site"&&url.pathname==="/stream/getSourcesNew") {
      assert.equal(url.searchParams.get("id"),"174609");
      return Response.json({sources:{file:"https://media.example/b/master.m3u8"},tracks:[]});
    }
    throw new Error("Unexpected request "+url.href);
  },async()=>{
    const result=await resolveMegaPlay({anilistId:154587,ep:1,type:"sub"});
    assert.equal(result.resolution.routesTried,2);
    assert.equal(result.resolution.routesSucceeded,2);
    assert.equal(result.sources.length,2);
    assert.equal(result.sources[1].route,"https://vidtube.site/stream/ani/154587/1/sub");
  });
});

test("MegaPlay ignores untrusted player links in embed HTML", async () => {
  await withFetch(async input => {
    const url=new URL(input);
    if(url.pathname==="/stream/ani/154587/1/sub") {
      return new Response('<div data-id="174608"></div><a href="https://evil.example/stream/ani/154587/1/sub">Bad</a>');
    }
    if(url.pathname==="/stream/getSourcesNew") return Response.json({sources:{file:"https://media.example/only.m3u8"},tracks:[]});
    throw new Error("Unexpected request "+url.href);
  },async()=>{
    const result=await resolveMegaPlay({anilistId:154587,ep:1,type:"sub"});
    assert.equal(result.resolution.routesTried,1);
    assert.equal(result.sources.length,1);
  });
});

test("MegaPlay distinguishes an unmapped AniList title", async () => {
  await withFetch(async()=>new Response("<title>Error - MegaPlay</title>"),async()=>{
    const result=await resolveMegaPlay({anilistId:154587,ep:1,type:"dub"});
    assert.equal(result.found,false);
    assert.equal(result.reason,"mapping_not_found");
  });
});

test("MegaPlay rejects invalid IDs and episode values", async()=>{
  await assert.rejects(resolveMegaPlay({anilistId:0,ep:1,type:"sub"}),/valid AniList ID/);
  await assert.rejects(resolveMegaPlay({anilistId:154587,ep:0,type:"sub"}),/valid AniList ID/);
});
