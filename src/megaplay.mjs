const BASE_URL = "https://megaplay.buzz";
const ANIKOTO_URL = "https://anikotoapi.site";
const ANILIST_URL = "https://graphql.anilist.co";
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36";
const MP_KEY = new Uint8Array([
  105,63,76,77,84,65,120,48,81,54,44,58,125,53,48,85,
  0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0
]);
const MP_IV = new TextEncoder().encode("W0;27ToaUpl_P%'c");
const recentCache = new Map();
const aniListTitleCache = new Map();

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

function normalize(value) {
  return String(value || "").toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g,"").replace(/[^a-z0-9]+/g," ").trim();
}
function titleScore(query, item) {
  const q = normalize(query);
  const names = [item?.title,item?.name,item?.english,item?.romaji,item?.title_english,item?.title_romaji,
    item?.alternativeTitle?.english,item?.alternativeTitle?.romaji].filter(x => typeof x === "string").map(normalize).filter(Boolean);
  if (!q || !names.length) return 0;
  if (names.includes(q)) return 100;
  if (names.some(x => x.includes(q) || q.includes(x))) return 84;
  const wanted = new Set(q.split(" ").filter(x => x.length > 2));
  const best = Math.max(...names.map(name => {
    const words = new Set(name.split(" ").filter(x => x.length > 2));
    let hits = 0; for (const word of wanted) if (words.has(word)) hits++;
    return wanted.size ? hits / wanted.size : 0;
  }));
  return Math.round(best * 70);
}
function catalogRows(payload) {
  const root = payload?.data ?? payload;
  if (Array.isArray(root)) return root;
  for (const key of ["anime","results","items","series","list"]) {
    if (Array.isArray(root?.[key])) return root[key];
  }
  if (Array.isArray(root?.data)) return root.data;
  return [];
}
async function recentAnimePage(page, signal) {
  const key = "page:" + page, cached = recentCache.get(key);
  if (cached && cached.expiresAt > Date.now()) return cached.rows;
  const response = await fetchStage(ANIKOTO_URL + "/recent-anime?page=" + page + "&per_page=40", {
    headers: { "User-Agent":UA, "Accept":"application/json" }
  }, signal, "Anikoto catalog page " + page);
  const payload = await response.json();
  const rows = catalogRows(payload);
  recentCache.set(key,{rows,expiresAt:Date.now()+5*60*1000});
  return rows;
}
async function findAnikotoSeries(title, malId, signal) {
  const target = normalize(title), mal = String(Number(malId) || "");
  // Anikoto documents a paginated recent catalogue, not a title-search route.
  // Search a small cached window rather than hammering its rate-limited API.
  for (const page of [1,2,3]) {
    let rows;
    try { rows = await recentAnimePage(page,signal); }
    catch (error) { if (page===1) throw error; break; }
    const ranked = rows.map(item => {
      const rowMal = String(Number(item?.ani_id || item?.mal_id || item?.malId || item?.idMal) || "");
      const score = mal && rowMal === mal ? 110 : titleScore(target,item);
      return {item,score};
    }).filter(x => x.score >= 84).sort((a,b) => b.score-a.score);
    if (ranked.length) {
      const row = ranked[0].item;
      const id = row.id || row._id || row.anime_id || row.series_id;
      if (id != null) return { id:String(id), title:row.title || row.name || title, score:ranked[0].score };
    }
  }
  return null;
}
function aniListCandidateScore(query, item) {
  const q = normalize(query);
  const names = [item?.title?.english,item?.title?.romaji,item?.title?.native,
    ...(Array.isArray(item?.synonyms) ? item.synonyms : [])]
    .filter(x => typeof x === "string").map(normalize).filter(Boolean);
  if (!q || !names.length) return 0;
  let best = 0;
  for (const name of names) {
    if (name === q) best = Math.max(best,100);
    else if (name.includes(q) || q.includes(name)) best = Math.max(best,84);
    else {
      const a = new Set(q.split(" ").filter(Boolean)), b = new Set(name.split(" ").filter(Boolean));
      const overlap = [...a].filter(x => b.has(x)).length;
      const token = overlap / Math.max(a.size,b.size,1);
      const bigrams = value => {
        const out = new Set();
        for (let i=0;i<value.length-1;i++) out.add(value.slice(i,i+2));
        return out;
      };
      const aa=bigrams(q), bb=bigrams(name);
      let common=0; for (const x of aa) if (bb.has(x)) common++;
      const dice = aa.size+bb.size ? 2*common/(aa.size+bb.size) : 0;
      best = Math.max(best,Math.round(Math.max(token,dice)*100));
    }
  }
  return best;
}

async function searchAniListCandidates(title, signal) {
  const query = String(title || "").trim().slice(0,160);
  if (query.length < 2) return [];
  const cacheKey = normalize(query);
  const cached = aniListTitleCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) return cached.rows;
  const gql = 'query ($search:String) { Page(perPage:15) { media(search:$search,type:ANIME,sort:SEARCH_MATCH) { id idMal episodes seasonYear title { english romaji native } synonyms } } }';
  const response = await fetchStage(ANILIST_URL, {
    method:"POST",
    headers:{"Content-Type":"application/json","Accept":"application/json","User-Agent":"Yozora-HLS-Proxy/1.0"},
    body:JSON.stringify({query:gql,variables:{search:query}})
  }, signal, "AniList title search");
  const payload = await response.json();
  if (payload?.errors?.length) throw new Error("AniList title search: " + (payload.errors[0].message || "GraphQL error"));
  const rows = (payload?.data?.Page?.media || []).map(item => ({
    id:Number(item.id), malId:Number(item.idMal)||null, episodes:Number(item.episodes)||null,
    year:Number(item.seasonYear)||null, title:item.title || {}, synonyms:item.synonyms || [],
    score:aniListCandidateScore(query,item)
  })).filter(item => Number.isSafeInteger(item.id) && item.id > 0 && item.score >= 72)
    .sort((a,b)=>b.score-a.score).slice(0,6);
  aniListTitleCache.set(cacheKey,{rows,expiresAt:Date.now()+10*60*1000});
  if (aniListTitleCache.size > 200) aniListTitleCache.delete(aniListTitleCache.keys().next().value);
  return rows;
}

async function resolveEmbed(embedUrl, signal) {
  let embedResponse;
  try {
    embedResponse = await fetchStage(embedUrl, {
      headers: {
        "User-Agent":UA,
        "Accept":"text/html,application/xhtml+xml,application/json,text/plain,*/*",
        "Referer":BASE_URL + "/",
        "Origin":BASE_URL
      }
    }, signal, "embed request");
  } catch (error) {
    // A missing AniList mapping should allow MAL/Anikoto candidates to run.
    // Treat only not-found responses as a mapping miss; do not retry 403/429.
    if (/HTTP (404|410)\b/.test(error.message)) return { mapped:false };
    throw error;
  }
  const html = await embedResponse.text();
  if (html.includes("<title>Error - MegaPlay</title>")) return { mapped:false };
  const fileId = html.match(/\bdata-id=["'](\d+)["']/i)?.[1] || html.match(/File\s+(\d+)\s+-/i)?.[1];
  if (!fileId) throw new Error("MegaPlay embed response did not contain a player data-id.");
  const sourceHeaders = {
    "User-Agent":UA,
    "Accept":"application/json,text/plain,*/*",
    "Referer":embedUrl,
    "Origin":BASE_URL,
    "X-Requested-With":"XMLHttpRequest"
  };
  let payload = null, sourceError = null;
  // Prefer the current endpoint; retain the anime-sdk legacy endpoint as a
  // compatibility fallback for older MegaPlay embeds.
  try {
    const response = await fetchStage(BASE_URL + "/stream/getSourcesNew?id=" + encodeURIComponent(fileId), {
      headers:sourceHeaders
    }, signal, "source metadata request");
    payload = await decodeSourcePayload(await response.json());
    if (typeof payload?.sources?.file !== "string" || !/^https?:\/\//i.test(payload.sources.file)) {
      throw new Error("MegaPlay new source endpoint returned no usable video URL.");
    }
  } catch (error) {
    sourceError = error;
    if (/HTTP (403|429)\b/.test(error?.message || "")) throw error;
    try {
      const legacy = await fetchStage(BASE_URL + "/stream/getSources?id=" + encodeURIComponent(fileId), {
        headers:sourceHeaders
      }, signal, "legacy source metadata request");
      payload = await decodeSourcePayload(await legacy.json());
    } catch (legacyError) {
      throw new Error((sourceError?.message || "MegaPlay source metadata failed") +
        "; legacy fallback: " + (legacyError?.message || "failed"));
    }
  }
  const file = payload?.sources?.file;
  if (typeof file !== "string" || !/^https?:\/\//i.test(file)) {
    throw new Error("MegaPlay source metadata returned no usable video URL (player data-id " + fileId + ").");
  }
  return { mapped:true, source:{
    url:file,
    // MegaPlay's media CDN expects the provider origin as Referer/Origin,
    // not the individual episode embed URL used by getSourcesNew.
    referer:BASE_URL + "/",
    provider:"MegaPlay",
    subtitles:normalizeTracks(payload.tracks)
  }};
}

export async function resolveMegaPlay({ anilistId, malId, anikotoId, title, ep, type = "sub" }) {
  const id = Number(anilistId), mal = Number(malId), episode = Number(ep);
  if ((!Number.isSafeInteger(id) || id < 1 || id > 2147483647) &&
      (!Number.isSafeInteger(mal) || mal < 1 || mal > 2147483647) && !anikotoId && !title) {
    throw new Error("A valid AniList ID, MAL ID, Anikoto series ID or title is required.");
  }
  if (!Number.isSafeInteger(episode) || episode < 1 || episode > 2147483647 || !["sub","dub"].includes(type)) {
    throw new Error("A valid episode number and sub/dub type are required.");
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort("MegaPlay lookup timed out"), 30000);
  try {
    const candidates = [];
    if (Number.isSafeInteger(id) && id > 0) candidates.push(BASE_URL + "/stream/ani/" + id + "/" + episode + "/" + type);
    if (Number.isSafeInteger(mal) && mal > 0) candidates.push(BASE_URL + "/stream/mal/" + mal + "/" + episode + "/" + type);
    const failures = [];
    for (const embedUrl of [...new Set(candidates)]) {
      const result = await resolveEmbed(embedUrl,controller.signal);
      if (result.mapped) {
        return {provider:"MegaPlay",found:true,available:true,anilistId:id||null,malId:mal||null,
          anikotoId:null,episode,type,sources:[result.source]};
      }
      failures.push("mapping not found at " + new URL(embedUrl).pathname);
    }

    // Port anime-sdk's native MegaPlay flow: search AniList and try its
    // AniList media IDs as MegaPlay mapping IDs. This bounded fallback runs
    // only after caller-supplied IDs fail.
    if (title) {
      try {
        const titleCandidates = await searchAniListCandidates(title,controller.signal);
        const attempted = new Set([id].filter(Boolean));
        const alternatives = titleCandidates.filter(item => !attempted.has(item.id));
        const tasks = alternatives.map(async candidate => {
          const candidateUrl = BASE_URL + "/stream/ani/" + candidate.id + "/" + episode + "/" + type;
          const result = await resolveEmbed(candidateUrl,controller.signal);
          if (!result.mapped) throw new Error("AniList candidate " + candidate.id + " has no MegaPlay mapping.");
          return {candidate,result};
        });
        const recovered = await Promise.any(tasks).catch(() => null);
        if (recovered) {
          return {provider:"MegaPlay",found:true,available:true,anilistId:recovered.candidate.id,
            requestedAniListId:id||null,malId:recovered.candidate.malId||mal||null,
            anikotoId:null,episode,type,mappingMethod:"anilist-title-search",
            matchedTitle:recovered.candidate.title.english || recovered.candidate.title.romaji || title,
            sources:[recovered.result.source]};
        }
        failures.push("AniList title search found no additional MegaPlay-mapped candidate.");
      } catch (error) {
        failures.push(error.message || "AniList title search failed.");
      }
    }

    // Anikoto remains the final catalogue/embed fallback.
    if (title || anikotoId) {
      let catalogMatch = anikotoId ? {id:String(anikotoId),title:title || ""} : null;
      if (!catalogMatch) {
        try { catalogMatch = await findAnikotoSeries(title,mal,controller.signal); }
        catch (error) {
          if (error?.message?.includes("HTTP 403") || error?.message?.includes("HTTP 429")) throw error;
        }
      }
      if (catalogMatch) {
        try {
          const seriesResponse = await fetchStage(ANIKOTO_URL + "/series/" + encodeURIComponent(catalogMatch.id), {
            headers:{"User-Agent":UA,"Accept":"application/json"}
          },controller.signal,"Anikoto series lookup");
          const payload = await seriesResponse.json();
          const data = payload?.data ?? payload;
          const episodes = Array.isArray(data?.episodes) ? data.episodes : [];
          const episodeRow = episodes.find(item => Number(item.number ?? item.episode ?? item.episode_number) === episode);
          const embedId = episodeRow?.episode_embed_id;
          const explicit = episodeRow?.embed_url?.[type];
          let catalogEmbed = null;
          if (typeof explicit === "string" && /^https:\/\/megaplay\.buzz\//i.test(explicit)) catalogEmbed = explicit;
          else if (embedId && /^\d+$/.test(String(embedId))) catalogEmbed = BASE_URL + "/stream/s-2/" + encodeURIComponent(embedId) + "/" + type;
          if (catalogEmbed) {
            const result = await resolveEmbed(catalogEmbed,controller.signal);
            if (result.mapped) {
              return {provider:"MegaPlay",found:true,available:true,anilistId:id||null,malId:mal||null,
                anikotoId:catalogMatch.id,episode,type,sources:[result.source]};
            }
            failures.push("Anikoto episode embed did not map to a native source.");
          } else {
            failures.push("Anikoto catalogue has no embed ID for episode " + episode + ".");
          }
        } catch (error) {
          if (error?.message?.includes("HTTP 403") || error?.message?.includes("HTTP 429")) throw error;
          failures.push(error.message);
        }
      }
    }
    return {provider:"MegaPlay",found:false,available:false,reason:"mapping_not_found",
      message:failures.length ? "No MegaPlay AniList, MAL, AniList-title-search or Anikoto episode mapping was found. " + failures.join(" ") :
        "No MegaPlay AniList, MAL, AniList-title-search or Anikoto episode mapping was found."};
  } finally {
    clearTimeout(timer);
  }
}
