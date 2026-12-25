import test from "node:test";
import assert from "node:assert/strict";
import { unpackRecords } from "../src/xanime.mjs";

test("unpacks Qwik base-36 references used by Xanime", () => {
  const fixture = {
    _objs: [
      { aniPath:"/watch/example-series", al_id:"1", title:"Example" },
      { ep_id:"42", ep_index:3, ani_id:"7", epPath:"/title/7/42-episode-3", souPath:"https://xanivsrc1.org/master.m3u8", src_type:"sub", track:["2"] },
      { file:"https://xanivsrc1.org/en.vtt", label:"English" }
    ]
  };
  const rows = unpackRecords(fixture);
  assert.equal(rows[0].aniPath, "/watch/example-series");
  assert.equal(rows[1].track[0].file, "https://xanivsrc1.org/en.vtt");
  assert.equal(rows[1].track[0].label, "English");
});
test("rejects malformed and oversized Qwik object pools", () => {
  assert.throws(() => unpackRecords({ _objs: "bad" }), /Invalid Xanime data/);
  assert.throws(() => unpackRecords({ _objs: new Array(80001).fill({}) }), /Invalid Xanime data/);
});

test("Xanime resolver skips catalogue search when a selected series path is supplied", async () => {
  const original = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async input => {
    const url = new URL(input);
    calls.push(url.pathname);
    if (url.pathname === "/title/example-series/q-data.json") {
      return new Response(JSON.stringify({ _objs: [
        { ep_id:"42", ep_index:1, ani_id:"7", epPath:"/title/example-series/42-episode-1" }
      ] }), { status:200 });
    }
    if (url.pathname === "/title/example-series/42-episode-1/q-data.json") {
      return new Response(JSON.stringify({ _objs: [
        { ep_id:"42", src_type:"sub", souPath:"https://cdn.example/master.m3u8", track:[] }
      ] }), { status:200 });
    }
    throw new Error("Unexpected Xanime request " + url.href);
  };
  try {
    const { resolveXanime } = await import("../src/xanime.mjs");
    const result = await resolveXanime({
      anilistId: 123, malId: 456, title:"Example Series", ep:1, type:"sub", seriesPath:"/title/example-series"
    });
    assert.equal(result.sources.length, 1);
    assert.deepEqual(calls, ["/title/example-series/q-data.json", "/title/example-series/42-episode-1/q-data.json"]);
  } finally { globalThis.fetch = original; }
});
