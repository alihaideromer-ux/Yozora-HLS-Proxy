const API_BASE = "https://api.animeparadise.moe";
const STREAM_BASE = "https://stream.animeparadise.moe";
const REFERER = "https://animeparadise.moe/";
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36";

function normalize(value) {
  return String(value || "").toLowerCase().normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
}
function titleScore(requested, item) {
  const keys = [item?.alternativeTitle?.english, item?.alternativeTitle?.romaji, item?.title]
    .map(normalize).filter(Boolean);
  if (!keys.length) return 0;
  if (keys.includes(requested)) return 100;
  if (keys.some(k => k.includes(requested) || requested.includes(k))) return 78;
  const wanted = new Set(requested.split(" ").filter(x => x.length > 2));
  const best = Math.max(...keys.map(k => {
    const words = new Set(k.split(" ").filter(x => x.length > 2));
    let hits = 0;
    for (const word of wanted) if (words.has(word)) hits++;
    return wanted.size ? hits / wanted.size : 0;
  }));
  return Math.round(best * 65);
}
async function fetchJson(url, signal) {
  const response = await fetch(url, {
    headers: { "User-Agent": UA, "Accept": "application/json", "Referer": REFERER, "Origin": "https://animeparadise.moe" },
    signal
  });
  if (!response.ok) throw new Error("AnimeParadise upstream HTTP " + response.status);
  return response.json();
}
function normalizeSubtitles(entries) {
  if (!Array.isArray(entries)) return [];
  return entries.slice(0, 12).map((item, index) => ({
    url: typeof item === "string" ? item : item?.url || item?.file || item?.src,
    label: typeof item === "string" ? "Subtitle " + (index + 1) : String(item?.label || item?.lang || item?.language || "Subtitle " + (index + 1))
  })).filter(item => typeof item.url === "string" && /^https:\/\//i.test(item.url));
}

export async function searchAnimeParadise(title) {
  const query = String(title || "").trim().slice(0, 160);
  if (!query) return { provider: "AnimeParadise", results: [] };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20000);
  try {
    const search = await fetchJson(API_BASE + "/search?q=" + encodeURIComponent(query) + "&limit=20", controller.signal);
    const requested = normalize(query);
    const results = (Array.isArray(search?.data) ? search.data : [])
      .map(item => ({
        item,
        score: titleScore(requested, item)
      }))
      .filter(row => row.score >= 70)
      .sort((a, b) => b.score - a.score)
      .slice(0, 10)
      .map(({ item, score }) => ({
        id: 0,
        malId: null,
        title: item.alternativeTitle?.english || item.alternativeTitle?.romaji || item.title || "Untitled",
        path: "",
        provider: "AnimeParadise",
        providerId: String(item._id || ""),
        score
      }))
      .filter(item => item.providerId && item.title !== "Untitled");
    return { provider: "AnimeParadise", results };
  } finally {
    clearTimeout(timer);
  }
}

export async function resolveAnimeParadise({ title, ep, type = "sub", providerId }) {
  const query = String(title || "").trim().slice(0, 160);
  const episodeNumber = Number(ep);
  if (!query || !Number.isSafeInteger(episodeNumber) || episodeNumber < 1) {
    throw new Error("A title and valid episode number are required.");
  }
  if (type !== "sub") {
    throw new Error("AnimeParadise currently provides Sub only; Dub is not available through this provider.");
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30000);
  try {
    let anime;
    const directProviderId = String(providerId || "").trim();
    if (directProviderId && /^[a-zA-Z0-9_-]{1,100}$/.test(directProviderId)) {
      // A selected AnimeParadise catalogue result already contains its own ID.
      // Reuse it instead of searching the same catalogue again for this episode.
      anime = { _id: directProviderId, title: query, alternativeTitle: { english: query } };
    } else {
      const search = await fetchJson(API_BASE + "/search?q=" + encodeURIComponent(query) + "&limit=20", controller.signal);
      const items = Array.isArray(search?.data) ? search.data : [];
      const requested = normalize(query);
      const ranked = items.map(item => ({ item, score: titleScore(requested, item) }))
        .sort((a, b) => b.score - a.score);
      const match = ranked[0];
      if (!match || match.score < 70) {
        return { provider: "AnimeParadise", found: false, reason: "title_not_found", message: "No confident AnimeParadise title match." };
      }
      anime = match.item;
    }
    if (!anime?._id) throw new Error("AnimeParadise search result did not include an anime ID.");
    const episodePayload = await fetchJson(API_BASE + "/anime/" + encodeURIComponent(anime._id) + "/episode", controller.signal);
    const episodes = Array.isArray(episodePayload?.data) ? episodePayload.data : [];
    const episode = episodes.find(item => Number(item.number) === episodeNumber);
    if (!episode?.uid) {
      return { provider: "AnimeParadise", found: true, available: false, reason: "episode_not_found", title: anime.alternativeTitle?.english || anime.title };
    }
    const resolved = await fetchJson(API_BASE + "/ep/" + encodeURIComponent(episode.uid) + "?origin=" + encodeURIComponent(anime._id), controller.signal);
    const streamLink = resolved?.data?.episode?.streamLink;
    if (typeof streamLink !== "string" || !/^https:\/\//i.test(streamLink)) {
      throw new Error("AnimeParadise did not return a valid stream link.");
    }
    const streamUrl = STREAM_BASE + "/m3u8?url=" + encodeURIComponent(streamLink);
    return {
      provider: "AnimeParadise",
      found: true,
      available: true,
      title: anime.alternativeTitle?.english || anime.title,
      episode: episodeNumber,
      type: "sub",
      sources: [{ url: streamUrl, referer: REFERER, provider: "AnimeParadise", subtitles: normalizeSubtitles(resolved?.data?.episode?.subData) }]
    };
  } finally {
    clearTimeout(timer);
  }
}
