const base = (process.env.WORKER_BASE_URL || "https://yozora-hls-proxy-staging.alihaideromer.workers.dev").replace(/\/$/, "");
const origin = process.env.TEST_ORIGIN || "https://tsukiro-git-playback-engine-v060-integration-personal-a8df.vercel.app";
const routes = [
  ["/provider/anime-search?q=Bleach", "Xanime"],
  ["/provider/animeparadise-search?q=Bleach", "AnimeParadise"],
  ["/provider/anime-identity?q=Bleach", "Kitsu identity"],
  ["/provider/anilist-search?q=Bleach", "AniList"]
];
let failures = 0;

async function request(path, options = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30000);
  const started = Date.now();
  try {
    const response = await fetch(base + path, { ...options, signal: controller.signal, cache: "no-store" });
    const body = await response.text();
    let json = null;
    try { json = body ? JSON.parse(body) : null; } catch {}
    return { response, body, json, ms: Date.now() - started };
  } finally {
    clearTimeout(timer);
  }
}

async function check(label, fn, retry = true) {
  for (let attempt = 1; attempt <= (retry ? 2 : 1); attempt++) {
    try {
      await fn();
      console.log("PASS", label, "attempt", attempt);
      return;
    } catch (error) {
      if (attempt === (retry ? 2 : 1)) {
        failures++;
        console.error("FAIL", label, error.message);
      } else {
        console.warn("RETRY", label, error.message);
        await new Promise(resolve => setTimeout(resolve, 1500));
      }
    }
  }
}

await check("Worker health", async () => {
  const { response, json } = await request("/health", { headers: { Origin: origin, Accept: "application/json" } });
  if (!response.ok || json?.status !== "ok") throw new Error("HTTP " + response.status + " · " + JSON.stringify(json));
  if (response.headers.get("access-control-allow-origin") !== origin) throw new Error("Health response missing matching CORS origin");
});

await check("CORS preflight", async () => {
  const { response } = await request("/health", { method: "OPTIONS", headers: {
    Origin: origin, "Access-Control-Request-Method": "GET", "Access-Control-Request-Headers": "content-type"
  }});
  if (response.status !== 204) throw new Error("Expected HTTP 204, got " + response.status);
  if (response.headers.get("access-control-allow-origin") !== origin) throw new Error("Preflight missing matching CORS origin");
  if (!(response.headers.get("access-control-allow-methods") || "").includes("GET")) throw new Error("Preflight missing GET permission");
});

for (const [path, label] of routes) {
  await check(label + " discovery", async () => {
    const { response, json, body, ms } = await request(path, { headers: { Origin: origin, Accept: "application/json" } });
    if (!response.ok) throw new Error("HTTP " + response.status + " · " + body.slice(0, 240));
    if (response.headers.get("access-control-allow-origin") !== origin) throw new Error("Missing matching CORS origin");
    if (!json || typeof json !== "object") throw new Error("Invalid JSON response");
    const results = Array.isArray(json.results) ? json.results.length : "n/a";
    console.log("INFO", label, "response", ms + "ms", "results:", results);
  });
}

if (failures) {
  console.error("Worker monitoring failed:", failures, "check(s).");
  process.exit(1);
}
console.log("Worker monitoring passed.");
