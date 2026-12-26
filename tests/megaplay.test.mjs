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
    assert.equal(result.subtitleCapabilities.delivery,"external-tracks");
    assert.equal(result.subtitleCapabilities.hardsubRequest,"undocumented");
    assert.equal(result.sources[0].hardsubAvailable,"unknown");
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

test("MegaPlay rejects invalid IDs and episode values", async()=>{
  await assert.rejects(resolveMegaPlay({anilistId:0,ep:1,type:"sub"}),/valid AniList ID/);
  await assert.rejects(resolveMegaPlay({anilistId:154587,ep:0,type:"sub"}),/valid AniList ID/);
});
