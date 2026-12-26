const XANIME = "https://xanime.me";
const ANILIST = "https://graphql.anilist.co";
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36";

export function unpackRecords(data) {
  const pool = data?._objs;
  if (!Array.isArray(pool) || pool.length > 80000) throw new Error("Invalid Xanime data");
  function value(v) {
    if (typeof v !== "string" || !/^[a-z0-9]{1,6}$/.test(v)) return v;
    const i = parseInt(v, 36);
    return i < pool.length ? pool[i] : v;
  }
  return pool.filter(n => n && typeof n === "object" && !Array.isArray(n)).map(n => {
    const out = Object.create(null);
    for (const [key, ref] of Object.entries(n)) out[key] = value(ref);
    if (Array.isArray(out.track)) out.track = out.track.slice(0,12).map(value).map(t =>
      t && typeof t === "object" ? { file:value(t.file||t.url||t.src), label:value(t.label||t.lang) } : t);
    return out;
  });
}

function subtitleTracks(items) {
  if (!Array.isArray(items)) return [];
  return items.slice(0,12).map(t => ({
    url: typeof t === "string" ? t : t?.file || t?.url || t?.src,
    lang: String(t?.label || t?.lang || t?.language || "Subtitles").replace(/[\x00-\x1f\x7f-\x9f]/g,"").slice(0,40)
  })).filter(t => typeof t.url === "string" && /^https:\/\//i.test(t.url) && !/\.ass\b|thumbnail/i.test(t.url));
}

async function fetchJson(url, referer, signal) {
  const response = await fetch(url, { headers: { "User-Agent":UA, "Accept":"application/json", "Referer":referer, "Origin":new URL(referer).origin }, signal, redirect:"follow" });
  if (!response.ok) throw Object.assign(new Error("Xanime request failed ("+response.status+")"), {status:response.status});
  const data = await response.json();
  return data;
}

export async function resolveXanime({anilistId, malId, title, ep, type, seriesPath}, env) {
  const id = Number(anilistId), episodeNumber = Number(ep);
  if (!Number.isSafeInteger(id) || id < 1 || id > 2147483647 ||
      !Number.isSafeInteger(episodeNumber) || episodeNumber < 1 || episodeNumber > 2147483647 ||
      !["sub","dub"].includes(type)) throw new Error("Valid AniList ID, episode and sub/dub type are required.");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort("Provider lookup timed out"), 18000);
  try {
    const animeTitle = String(title || "").trim().slice(0,160);
    const mal = Number(malId) || 0;
    if (!animeTitle) throw new Error("AniList title is required for Xanime matching.");
    const referer = XANIME + "/";
    const search = unpackRecords(await fetchJson(XANIME+"/search/q-data.json?word="+encodeURIComponent(title),referer,controller.signal));
    const requestedPath = String(seriesPath || "").trim().replace(/^https?:\/\/xanime\.me/i,"");
    const normalizedRequestedPath = requestedPath.replace(/^\/watch\//,"/title/");
    const matchedSeries = (normalizedRequestedPath ? search.find(n => n.aniPath &&
      n.aniPath.replace(/^\/watch\//,"/title/") === normalizedRequestedPath) : null) ||
      search.find(n => n.aniPath && (Number(n.al_id) === id ||
        (!Number(n.al_id) && mal && Number(n.ani_id_mal) === mal)));
    const path = String(matchedSeries?.aniPath || normalizedRequestedPath).replace(/^\/watch\//,"/title/");
    // Xanime index paths are not guaranteed to contain the numeric series ID.
    // Accept its slug path, then recover the provider ID from the episode data.
    if (!/^\/title\/[\w-]+$/.test(path || "")) throw new Error("Xanime has no exact AniList series match.");
    const pathId = Number(path.match(/^\/title\/(\d+)\//)?.[1]) || 0;
    const episodes = unpackRecords(await fetchJson(XANIME+path+"/q-data.json",referer,controller.signal));
    const seriesId = Number(matchedSeries?.ani_id || pathId ||
      episodes.find(n => n.ani_id && Number(n.ani_id) > 0)?.ani_id || 0);
    const episode = episodes.find(n => n.ep_id && Number(n.ep_index) === episodeNumber &&
      (!n.ani_id || !seriesId || String(n.ani_id) === String(seriesId)));
    if (!episode || !/^\d+$/.test(String(episode.ep_id))) throw new Error("Xanime episode match not found.");
    const episodePath = String(episode.epPath || "").replace(/^\/watch\//,"/title/");
    const route = /^\/title\/[\w-]+$/.test(episodePath) ? episodePath :
      (seriesId ? "/title/"+seriesId+"/"+episode.ep_id+"-episode-"+episodeNumber : "");
    if (!route) throw new Error("Xanime episode record did not provide a resolvable episode path.");
    const rows = unpackRecords(await fetchJson(XANIME+route+"/q-data.json",referer,controller.signal));
    const sources = rows.filter(n => String(n.ep_id) === String(episode.ep_id) &&
      String(n.src_type).toLowerCase() === type && typeof n.souPath === "string" &&
      /^https:\/\//i.test(n.souPath)).slice(0,8).map(n => ({
        url:new URL(n.souPath,XANIME).href, subtitles:subtitleTracks(n.track), provider:"Xanime", referer
      }));
    if (!sources.length) throw new Error("Xanime returned no "+type+" sources for this episode.");
    const hasExternalTracks = sources.some(source => source.subtitles.length > 0);
    sources.forEach(source => {
      source.subtitleDelivery = source.subtitles.length ? "external-tracks" : "no-external-tracks-reported";
      source.hardsubAvailable = "unknown";
    });
    return {
      provider:"Xanime",anilistId:id,episode:episodeNumber,type,sources,referer,
      subtitleCapabilities:{
        audioModes:["sub","dub"],
        delivery:hasExternalTracks ? "external-tracks" : "no-external-tracks-reported",
        hardsubRequest:"undocumented",
        hardsubAvailable:"unknown"
      }
    };
  } finally { clearTimeout(timer); }
}
