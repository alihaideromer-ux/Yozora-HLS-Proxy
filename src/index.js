import { rewritePlaylist } from "./playlist.mjs";
import { resolveXanime, unpackRecords } from "./xanime.mjs";
import { resolveAnimeParadise } from "./animeparadise.mjs";
import { resolveMegaPlay } from "./megaplay.mjs";
import { searchAniListIdentity } from "./kitsu-identity.mjs";
import { isAllowedHost } from "./proxy-policy.mjs";
import { isAllowedOrigin } from "./cors-policy.mjs";
const APP = "Yozora HLS Proxy Worker";
const MAX_PLAYLIST_BYTES = 5 * 1024 * 1024;
const MAX_REDIRECTS = 5;

function corsHeaders(request, env) {
  const origin = request.headers.get("Origin") || "";
  const allowed = (env.CORS_ORIGINS || "").split(",").map(x => x.trim()).filter(Boolean);
  const headers = new Headers({
    "Access-Control-Allow-Methods": "GET, OPTIONS",
    "Access-Control-Allow-Headers": "Range, Content-Type",
    "Access-Control-Expose-Headers": "Content-Range, Accept-Ranges, Content-Length, Content-Type",
    "Vary": "Origin"
  });
  if (allowed.includes("*") || isAllowedOrigin(origin, allowed)) headers.set("Access-Control-Allow-Origin", allowed.includes("*") ? "*" : origin);
  return headers;
}

function validateUrl(raw, env) {
  let u;
  try { u = new URL(raw); } catch (_) { throw new Error("Invalid upstream URL"); }
  if (u.protocol !== "https:" && u.protocol !== "http:") throw new Error("Only HTTP(S) upstream URLs are allowed");
  if (u.username || u.password) throw new Error("URL credentials are not allowed");
  if (u.port && u.port !== "80" && u.port !== "443") throw new Error("Non-standard ports are not allowed");
  const h = u.hostname.toLowerCase();
  if (h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local") ||
      h === "0.0.0.0" || h === "::1" || h.startsWith("127.") ||
      h.startsWith("10.") || h.startsWith("192.168.") ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(h) || h === "169.254.169.254" ||
      h.startsWith("169.254.") || h === "[::1]" || h === "[::]") {
    throw new Error("Private or local upstream hosts are blocked");
  }
  if (!isAllowedHost(h, env)) throw new Error("Upstream host is not in ALLOWED_HOSTS");
  return u;
}

function isPlaylist(url, contentType) {
  return new URL(url).pathname.toLowerCase().endsWith(".m3u8") ||
    (contentType || "").toLowerCase().includes("mpegurl");
}

async function fetchUpstream(rawUrl, referer, range, env) {
  let current = rawUrl;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const u = validateUrl(current, env);
    const headers = new Headers({
      "User-Agent": env.UPSTREAM_USER_AGENT || "Mozilla/5.0 (compatible; YozoraHLSProxy/1.0)"
    });
    if (referer) {
      headers.set("Referer", referer);
      try { headers.set("Origin", new URL(referer).origin); } catch (_) {}
    }
    headers.set("Accept", "*/*");
    if (range) headers.set("Range", range);
    const response = await fetch(u.toString(), { method: "GET", headers, redirect: "manual" });
    if (![301, 302, 303, 307, 308].includes(response.status)) return response;
    const location = response.headers.get("Location");
    if (!location) return response;
    if (hop === MAX_REDIRECTS) throw new Error("Too many upstream redirects");
    current = new URL(location, u).toString();
  }
  throw new Error("Too many upstream redirects");
}

async function handle(request, env) {
  const cors = corsHeaders(request, env);
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  const url = new URL(request.url);
  if (url.pathname === "/health") {
    return Response.json({ status: "ok", service: APP, version: "1.0.0" }, { headers: cors });
  }
  if (url.pathname === "/proxy/inspect" && request.method === "GET") {
    const raw = url.searchParams.get("url") || "";
    try {
      const parsed = new URL(raw);
      const allowed = isAllowedHost(parsed.hostname, env);
      let reason = "";
      try { validateUrl(raw, env); } catch (error) { reason = error.message || "URL validation failed"; }
      return Response.json({ host: parsed.hostname, allowed, valid: !reason, reason }, { headers: cors });
    } catch (_) {
      return Response.json({ host: "", allowed: false, valid: false, reason: "Invalid upstream URL" }, { status: 400, headers: cors });
    }
  }

  if (url.pathname === "/provider/anime-search" && request.method === "GET") {
    const search = (url.searchParams.get("q") || "").trim().slice(0,100);
    if (search.length < 2) return Response.json({results:[]},{headers:cors});
    try {
      const upstream = await fetch("https://xanime.me/search/q-data.json?word="+encodeURIComponent(search), {
        headers: {"User-Agent":"Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36","Accept":"application/json","Referer":"https://xanime.me/","Origin":"https://xanime.me"}
      });
      if (!upstream.ok) throw new Error("Xanime search returned "+upstream.status);
      const records = unpackRecords(await upstream.json());
      const needle = search.toLowerCase();
      const results = records.map(item => {
        const path = typeof item.aniPath === "string" ? item.aniPath : "";
        const aliases = [item.aniTitle,item.ani_title,item.engTitle,item.english,item.romaji,item.title,item.name,item.aniName,item.name_en,item.title_en,item.nativeTitle,item.native_title,item.japanese,item.japaneseTitle,item.title_jp]
          .filter(v => typeof v === "string" && v.trim()).map(v => v.trim());
        const rawTitle = aliases[0] || "";
        const slug = path.split("/").filter(Boolean).pop() || "";
        const pathTitle = slug.replace(/-\d+$/, "").replace(/[-_]+/g, " ").replace(/\b\w/g, c => c.toUpperCase()).trim();
        const title = rawTitle || pathTitle;
        const id = Number(item.al_id || item.anilist_id || item.aniListId || item.anilistId || 0);
        const malId = Number(item.ani_id_mal || item.mal_id || item.malId || 0) || null;
        return {id,malId,title,aliases,path};
      }).filter(item => item.id > 0 && item.path && item.title &&
        (item.aliases.some(title => title.toLowerCase().includes(needle) || needle.includes(title.toLowerCase())) || item.title.toLowerCase().includes(needle) || item.path.toLowerCase().includes(needle.replace(/\s+/g,"-"))))
        .slice(0,12);
      return Response.json({results},{headers:cors});
    } catch(error) {
      return Response.json({error:error?.message || "Anime search failed"},{status:502,headers:cors});
    }
  }
  if (url.pathname === "/provider/anime-identity" && request.method === "GET") {
    try {
      const result = await searchAniListIdentity(url.searchParams.get("q") || "");
      return Response.json(result, { headers:cors });
    } catch (error) {
      return Response.json({ provider:"Kitsu", error:error?.message || "Identity lookup failed" }, { status:502, headers:cors });
    }
  }
  if (url.pathname === "/provider/anilist-search" && request.method === "GET") {
    const search = (url.searchParams.get("q") || "").trim().slice(0,100);
    if (search.length < 2) return Response.json({results:[]},{headers:cors});
    try {
      const query = 'query ($search:String) { Page(perPage:12) { media(search:$search,type:ANIME,sort:SEARCH_MATCH) { id idMal title { romaji english native } synonyms coverImage { medium } format episodes seasonYear } } }';
      const upstream = await fetch("https://graphql.anilist.co", {
        method:"POST",
        headers:{"Content-Type":"application/json","Accept":"application/json","User-Agent":"Yozora-HLS-Lab/1.0"},
        body:JSON.stringify({query,variables:{search}})
      });
      const payload = await upstream.json();
      if (!upstream.ok || payload.errors) throw new Error(payload.errors?.[0]?.message || ("AniList returned "+upstream.status));
      const results = (payload.data?.Page?.media || []).map(m => ({
        id:m.id, malId:m.idMal || null,
        title:m.title?.english || m.title?.romaji || m.title?.native || "Untitled",
        english:m.title?.english || "", romaji:m.title?.romaji || "", native:m.title?.native || "",
        aliases:[m.title?.english,m.title?.romaji,m.title?.native,...(Array.isArray(m.synonyms)?m.synonyms:[])].filter(Boolean),
        cover:m.coverImage?.medium || "", format:m.format || "",
        episodes:m.episodes || null, year:m.seasonYear || null
      }));
      return Response.json({results},{headers:cors});
    } catch(error) {
      return Response.json({error:error?.message || "AniList search failed"},{status:502,headers:cors});
    }
  }
  if (url.pathname === "/provider/animeparadise-search" && request.method === "GET") {
    const search = (url.searchParams.get("q") || "").trim().slice(0,100);
    if (search.length < 2) return Response.json({results:[]},{headers:cors});
    try {
      const upstream = await fetch("https://api.animeparadise.moe/search?q=" + encodeURIComponent(search) + "&limit=20", {
        headers: { "User-Agent": "Mozilla/5.0 (compatible; YozoraIdentity/1.0)", "Accept": "application/json" }
      });
      if (!upstream.ok) throw new Error("AnimeParadise search returned " + upstream.status);
      const payload = await upstream.json();
      const rows = Array.isArray(payload?.data) ? payload.data : [];
      const results = rows.map(item => {
        const alt = item?.alternativeTitle || {};
        const aliases = [item?.title, alt.english, alt.romaji, alt.japanese, alt.native]
          .filter(value => typeof value === "string" && value.trim());
        return {
          id: 0, malId: null, title: alt.english || alt.romaji || item?.title || "Untitled",
          aliases: [...new Set(aliases)], providerId: String(item?._id || ""),
          provider: "AnimeParadise"
        };
      }).filter(item => item.providerId && item.title !== "Untitled").slice(0,12);
      return Response.json({ provider:"AnimeParadise", results }, { headers:cors });
    } catch (error) {
      return Response.json({ provider:"AnimeParadise", error:error?.message || "AnimeParadise search failed" }, { status:502, headers:cors });
    }
  }
  if (url.pathname === "/provider/animeparadise" && request.method === "GET") {
    try {
      const result = await resolveAnimeParadise({
        title: url.searchParams.get("title"),
        ep: url.searchParams.get("ep"),
        type: url.searchParams.get("type") || "sub"
      });
      return Response.json(result, { headers: cors });
    } catch (error) {
      return Response.json({ provider: "AnimeParadise", error: error?.message || "AnimeParadise lookup failed" }, { status: 502, headers: cors });
    }
  }
  if (url.pathname === "/provider/megaplay" && request.method === "GET") {
    try {
      const result = await resolveMegaPlay({ anilistId:url.searchParams.get("anilistId"), ep:url.searchParams.get("ep"), type:url.searchParams.get("type") || "sub" });
      return Response.json(result, { headers:cors });
    } catch (error) {
      return Response.json({ provider:"MegaPlay", error:error?.message || "MegaPlay lookup failed" }, { status:502, headers:cors });
    }
  }
  if (url.pathname === "/provider/xanime" && request.method === "GET") {
    try {
      const result = await resolveXanime({ anilistId:url.searchParams.get("anilistId"), malId:url.searchParams.get("malId"), title:url.searchParams.get("title"), ep:url.searchParams.get("ep"), type:url.searchParams.get("type") || "sub", seriesPath:url.searchParams.get("seriesPath") }, env);
      return Response.json(result, { headers:cors });
    } catch (error) {
      return Response.json({ error:error?.message || "Xanime provider lookup failed" }, { status:502, headers:cors });
    }
  }
  if (url.pathname !== "/proxy/stream" || request.method !== "GET") {
    return Response.json({ error: "Not found" }, { status: 404, headers: cors });
  }
  const upstreamUrl = url.searchParams.get("url");
  const referer = url.searchParams.get("referer") || "";
  if (!upstreamUrl) return Response.json({ error: "Missing url parameter" }, { status: 400, headers: cors });
  try {
    validateUrl(upstreamUrl, env);
    if (referer) {
      const r = new URL(referer);
      if (r.protocol !== "https:" && r.protocol !== "http:") throw new Error("Invalid Referer URL");
    }
    const upstream = await fetchUpstream(upstreamUrl, referer, request.headers.get("Range"), env);
    if (upstream.status >= 400 && upstream.status !== 416) {
      const upstreamUrlFinal = upstream.url || upstreamUrl;
      const upstreamHost = new URL(upstreamUrlFinal).hostname;
      const upstreamContentType = upstream.headers.get("Content-Type") || "";
      const upstreamServer = upstream.headers.get("Server") || "";
      let upstreamBodyPreview = "";
      try {
        upstreamBodyPreview = (await upstream.text()).replace(/\\s+/g, " ").slice(0, 360);
      } catch (_) {}
      return Response.json({
        error: "Upstream returned an error",
        status: upstream.status,
        upstreamHost,
        upstreamContentType,
        upstreamServer,
        upstreamBodyPreview
      }, { status: upstream.status, headers: cors });
    }
    const headers = new Headers(cors);
    headers.set("Cache-Control", "no-store");
    const contentType = upstream.headers.get("Content-Type") || "application/octet-stream";
    if (isPlaylist(upstream.url || upstreamUrl, contentType)) {
      const body = await upstream.arrayBuffer();
      if (body.byteLength > MAX_PLAYLIST_BYTES) return Response.json({ error: "Playlist exceeds size limit" }, { status: 502, headers });
      const text = new TextDecoder("utf-8").decode(body).replace(/^\uFEFF/, "");
      const rewritten = rewritePlaylist(text, upstream.url || upstreamUrl, url.origin, referer);
      headers.set("Content-Type", "application/vnd.apple.mpegurl; charset=utf-8");
      return new Response(rewritten, { status: upstream.status, headers });
    }
    for (const key of ["Content-Length", "Content-Range", "Accept-Ranges"]) {
      const value = upstream.headers.get(key);
      if (value) headers.set(key, value);
    }
    headers.set("Content-Type", contentType);
    return new Response(upstream.body, { status: upstream.status, headers });
  } catch (error) {
    return Response.json({ error: error && error.message ? error.message : "Proxy request failed" }, { status: 400, headers: cors });
  }
}

export default {
  async fetch(request, env) {
    return handle(request, env);
  }
};
