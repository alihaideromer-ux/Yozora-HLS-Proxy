const BASE_URL = "https://megaplay.buzz";
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36";
const ALLOWED_PLAYER_HOSTS = new Set(["megaplay.buzz", "www.megaplay.buzz", "vidtube.site", "www.vidtube.site"]);
const MAX_PLAYER_ROUTES = 4;

const MP_KEY = new Uint8Array([
  105,63,76,77,84,65,120,48,81,54,44,58,125,53,48,85,
  0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0
]);
const MP_IV = new TextEncoder().encode("W0;27ToaUpl_P%'c");

async function fetchStage(url, options, signal, stage) {
  let response;
  try {
    response = await fetch(url, { ...options, signal, redirect:"follow" });
  } catch (error) {
    if (error?.name === "AbortError") throw new Error("MegaPlay " + stage + " timed out");
    throw new Error("MegaPlay " + stage + " connection failed: " + (error?.message || "network error"));
  }
  if (!response.ok) throw new Error("MegaPlay " + stage + " HTTP " + response.status);
  return response;
}

function decodeBase64Url(value) {
  const normalized = String(value).replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized + "=".repeat((4 - normalized.length % 4) % 4);
  const binary = atob(padded);
  return Uint8Array.from(binary, ch => ch.charCodeAt(0));
}

async function decodeSourcePayload(payload) {
  if (typeof payload?.sources?.file === "string" && /^https?:\/\//i.test(payload.sources.file)) return payload;
  if (typeof payload?.file === "string" && /^https?:\/\//i.test(payload.file)) {
    return { ...payload, sources:{ file:payload.file } };
  }
  if (typeof payload?.enc !== "string" || !payload.enc) return payload;
  let plaintext;
  try {
    const key = await crypto.subtle.importKey("raw", MP_KEY, { name:"AES-CBC" }, false, ["decrypt"]);
    const decrypted = await crypto.subtle.decrypt({ name:"AES-CBC", iv:MP_IV }, key, decodeBase64Url(payload.enc));
    plaintext = new TextDecoder().decode(decrypted);
  } catch (error) {
    throw new Error("MegaPlay encrypted source payload could not be decrypted: " + (error?.message || "invalid payload"));
  }
  try {
    const decoded = JSON.parse(plaintext);
    return { ...payload, ...decoded, sources:decoded.sources || { file:decoded.file } };
  } catch {
    throw new Error("MegaPlay encrypted source payload was not valid JSON");
  }
}

function normalizeTracks(tracks) {
  if (!Array.isArray(tracks)) return [];
  return tracks.slice(0, 12).filter(t => t && (t.kind === "captions" || t.kind === "subtitles") &&
    typeof t.file === "string" && /^https?:\/\//i.test(t.file))
    .map(t => ({ url:t.file, label:String(t.label || "Subtitles").slice(0,48) }));
}

function discoverPlayerRoutes(html, canonicalUrl) {
  const routes = [canonicalUrl];
  const seen = new Set(routes);
  const attrPattern = /\b(?:href|src)\s*=\s*["']([^"'<>]+)["']/gi;
  let match;
  while ((match = attrPattern.exec(html)) && routes.length < MAX_PLAYER_ROUTES) {
    let candidate;
    try { candidate = new URL(match[1], canonicalUrl); } catch (_) { continue; }
    const host = candidate.hostname.toLowerCase();
    if (!ALLOWED_PLAYER_HOSTS.has(host)) continue;
    if (!/^https?:$/.test(candidate.protocol)) continue;
    if (!/\/stream\/(?:ani|mal)\/\d+\/\d+\/(?:sub|dub)(?:[/?#]|$)/i.test(candidate.pathname + candidate.search)) continue;
    const key = candidate.toString();
    if (!seen.has(key)) { seen.add(key); routes.push(key); }
  }
  return routes;
}

function sourceEndpointCandidates(routeUrl, fileId) {
  const route = new URL(routeUrl);
  const prefix = route.pathname.replace(/\/stream\/.*$/i, "/stream");
  const base = route.origin + (prefix === route.pathname ? "/stream" : prefix);
  const fresh = new URL(base + "/getSourcesNew");
  fresh.searchParams.set("id", fileId);
  const legacy = new URL(base + "/getSources");
  legacy.searchParams.set("id", fileId);
  legacy.searchParams.set("platform", "OTHER");
  legacy.searchParams.set("st", "other");
  return [fresh.toString(), legacy.toString()];
}

async function resolveRoute(routeUrl, fallbackFileId, canonicalUrl, controller) {
  let fileId = fallbackFileId;
  if (routeUrl !== canonicalUrl) {
    const routePage = await fetchStage(routeUrl, {
      headers:{
        "User-Agent":UA,
        "Accept":"text/html,application/xhtml+xml,application/json,text/plain,*/*",
        "Referer":BASE_URL + "/"
      }
    }, controller.signal, "alternate player embed request");
    const routeHtml = await routePage.text();
    if (routeHtml.includes("<title>Error - MegaPlay</title>")) {
      throw new Error("Alternate MegaPlay player has no episode mapping");
    }
    fileId = routeHtml.match(/\\bdata-id=["'](\\d+)["']/i)?.[1] ||
      routeHtml.match(/File\\s+(\\d+)\\s+-/i)?.[1] || fallbackFileId;
  }
  const endpoints = sourceEndpointCandidates(routeUrl, fileId);
  const errors = [];
  for (let i = 0; i < endpoints.length; i++) {
    const endpoint = endpoints[i];
    const label = i === 0 ? "getSourcesNew" : "getSources fallback";
    try {
      const response = await fetchStage(endpoint, {
        headers: {
          "User-Agent":UA,
          "Accept":"application/json,text/plain,*/*",
          "Referer":routeUrl,
          "X-Requested-With":"XMLHttpRequest"
        }
      }, controller.signal, label);
      let payload;
      try { payload = await response.json(); }
      catch { throw new Error("MegaPlay " + label + " response was not JSON"); }
      payload = await decodeSourcePayload(payload);
      const file = payload?.sources?.file;
      if (typeof file !== "string" || !/^https?:\/\//i.test(file)) {
        throw new Error("MegaPlay " + label + " returned no usable video URL");
      }
      return {
        url:file, referer:routeUrl, provider:"MegaPlay",
        route:routeUrl, sourceEndpoint:label,
        subtitles:normalizeTracks(payload.tracks),
        intro:payload.intro || null, outro:payload.outro || null
      };
    } catch (error) {
      errors.push(error.message || String(error));
      if (controller.signal.aborted) throw error;
    }
  }
  throw new Error(errors.join(" · "));
}

export async function resolveMegaPlay({ anilistId, ep, type = "sub" }) {
  const id = Number(anilistId), episode = Number(ep);
  if (!Number.isSafeInteger(id) || id < 1 || id > 2147483647 ||
      !Number.isSafeInteger(episode) || episode < 1 || episode > 2147483647 ||
      !["sub","dub"].includes(type)) {
    throw new Error("A valid AniList ID, episode number and sub/dub type are required.");
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort("MegaPlay lookup timed out"), 18000);
  try {
    const embedUrl = BASE_URL + "/stream/ani/" + id + "/" + episode + "/" + type;
    const embedResponse = await fetchStage(embedUrl, {
      headers: {
        "User-Agent":UA,
        "Accept":"text/html,application/xhtml+xml,application/json,text/plain,*/*",
        "Referer":BASE_URL + "/"
      }
    }, controller.signal, "embed request");
    const html = await embedResponse.text();
    if (html.includes("<title>Error - MegaPlay</title>")) {
      return { provider:"MegaPlay", found:false, available:false, reason:"mapping_not_found",
        message:"MegaPlay has no mapping for AniList ID " + id + ", episode " + episode + " (" + type + ")." };
    }
    const fileId = html.match(/\bdata-id=["'](\d+)["']/i)?.[1] ||
      html.match(/File\s+(\d+)\s+-/i)?.[1];
    if (!fileId) {
      throw new Error("MegaPlay embed response did not contain a player data-id (HTTP " +
        embedResponse.status + ", " + (embedResponse.headers.get("content-type") || "unknown content type") + ").");
    }

    const routes = discoverPlayerRoutes(html, embedUrl);
    const attempts = await Promise.allSettled(routes.map(route => resolveRoute(route, fileId, embedUrl, controller)));
    const sources = [], failures = [];
    attempts.forEach((attempt, index) => {
      if (attempt.status === "fulfilled") {
        if (!sources.some(source => source.url === attempt.value.url)) sources.push(attempt.value);
      } else {
        failures.push({ route:routes[index], error:attempt.reason?.message || String(attempt.reason) });
      }
    });
    if (!sources.length) {
      throw new Error("MegaPlay source resolution failed across " + routes.length + " player route(s): " +
        failures.map(item => item.route + " · " + item.error).join(" | "));
    }
    return {
      provider:"MegaPlay", found:true, available:true,
      anilistId:id, episode, type,
      resolution:{
        strategy:"discovered-player-routes",
        routesTried:routes.length,
        routesSucceeded:sources.length,
        failures
      },
      sources
    };
  } finally {
    clearTimeout(timer);
  }
}
