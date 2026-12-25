const BASE = "https://kitsu.io/api/edge";
const UA = "Mozilla/5.0 (compatible; YozoraIdentity/1.0)";

function normalize(value) {
  return String(value || "").toLowerCase().normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "").replace(/[^\\p{L}\\p{N}]+/gu, " ").trim();
}
function scoreTitle(query, candidate) {
  const q = normalize(query), c = normalize(candidate);
  if (!q || !c) return 0;
  if (q === c) return 100;
  if (c.includes(q) || q.includes(c)) return 82;
  const a = new Set(q.split(" ")), b = new Set(c.split(" "));
  const overlap = [...a].filter(x => b.has(x)).length;
  return Math.round(65 * overlap / Math.max(a.size, b.size));
}
async function getJson(url, signal) {
  const response = await fetch(url, {
    headers: { "Accept": "application/vnd.api+json", "User-Agent": UA },
    signal
  });
  if (!response.ok) throw new Error("Kitsu HTTP " + response.status);
  return response.json();
}
export async function searchAniListIdentity(query) {
  const q = String(query || "").trim().slice(0, 100);
  if (q.length < 2) return { provider:"Kitsu", results:[] };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort("Kitsu identity lookup timed out"), 10000);
  try {
    const searchUrl = BASE + "/anime?filter[text]=" + encodeURIComponent(q) + "&page[limit]=10";
    const payload = await getJson(searchUrl, controller.signal);
    const candidates = (payload.data || []).map(item => {
      const a = item.attributes || {};
      const titles = [a.canonicalTitle, ...Object.values(a.titles || {})].filter(Boolean);
      return { kitsuId:String(item.id), title:a.canonicalTitle || a.titles?.en || a.titles?.en_jp || titles[0] || "Untitled", titles,
        englishTitle:a.titles?.en || a.canonicalTitle || "", romajiTitle:a.titles?.en_jp || "",
        nativeTitle:a.titles?.ja_jp || a.titles?.ja || "", score:Math.max(0,...titles.map(t => scoreTitle(q,t))) };
    }).filter(x => x.score >= 55).sort((a,b) => b.score-a.score).slice(0,8);
    const mapped = await Promise.all(candidates.map(async item => {
      const mappings = await getJson(BASE + "/anime/" + encodeURIComponent(item.kitsuId) + "/mappings", controller.signal);
      const rows = mappings.data || [];
      const ani = rows.find(x => x.attributes?.externalSite === "anilist/anime" && /^\d+$/.test(String(x.attributes.externalId || "")));
      const mal = rows.find(x => x.attributes?.externalSite === "myanimelist/anime" && /^\d+$/.test(String(x.attributes.externalId || "")));
      if (!ani) return null;
      return { id:Number(ani.attributes.externalId), anilistId:Number(ani.attributes.externalId),
        malId:mal ? Number(mal.attributes.externalId) : null, title:item.title,
        aliases:item.titles, englishTitle:item.englishTitle, romajiTitle:item.romajiTitle, nativeTitle:item.nativeTitle,
        kitsuId:item.kitsuId, score:item.score, provider:"Kitsu" };
    }));
    return { provider:"Kitsu", results:mapped.filter(Boolean) };
  } catch (error) {
    if (error.name === "AbortError") throw new Error("Kitsu identity lookup timed out after 10 seconds");
    throw new Error("Kitsu identity lookup failed: " + (error.message || "upstream unavailable"));
  } finally {
    clearTimeout(timer);
  }
}
