const BASE_URL = "https://megaplay.buzz";
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36";

// MegaPlay's current player wraps the source JSON in a public AES-256-CBC payload.
// These values mirror the player implementation; the old plaintext response is
// still accepted so the resolver survives either response format.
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
    return { ...payload, sources: decoded.sources || { file:decoded.file }, ...decoded };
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

    const sourcesUrl = BASE_URL + "/stream/getSourcesNew?id=" + encodeURIComponent(fileId);
    const sourcesResponse = await fetchStage(sourcesUrl, {
      headers: {
        "User-Agent":UA,
        "Accept":"application/json,text/plain,*/*",
        "Referer":embedUrl,
        "X-Requested-With":"XMLHttpRequest"
      }
    }, controller.signal, "source metadata request");
    let payload;
    try { payload = await sourcesResponse.json(); }
    catch { throw new Error("MegaPlay source metadata response was not JSON."); }
    payload = await decodeSourcePayload(payload);
    const file = payload?.sources?.file;
    if (typeof file !== "string" || !/^https?:\/\//i.test(file)) {
      throw new Error("MegaPlay source metadata returned no usable video URL (data-id " + fileId + ").");
    }
    const subtitles = normalizeTracks(payload.tracks);
    return {
      provider:"MegaPlay", found:true, available:true,
      anilistId:id, episode, type,
      subtitleCapabilities:{
        audioModes:["sub","dub"],
        delivery:subtitles.length ? "external-tracks" : "no-external-tracks-reported",
        hardsubRequest:"undocumented",
        hardsubAvailable:"unknown"
      },
      sources:[{
        url:file, referer:embedUrl, provider:"MegaPlay",
        subtitles,
        subtitleDelivery:subtitles.length ? "external-tracks" : "no-external-tracks-reported",
        hardsubAvailable:"unknown"
      }]
    };
  } finally {
    clearTimeout(timer);
  }
}
