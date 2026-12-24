# Yozora HLS Proxy

Standalone Cloudflare Worker for the shared Yozora/Tsukiro HLS streaming stack.

This repository owns the proxy runtime, provider resolvers, playlist rewriting, host policy, and regression tests. The Worker remains deployed at:

`https://yozora-hls-proxy.alihaideromer.workers.dev`

## Endpoints

- `GET /health` — health check
- `GET /proxy/inspect?url=<encoded-upstream-url>` — inspect upstream host policy
- `GET /proxy/stream?url=<encoded-upstream-url>&referer=<optional-referer>` — proxy a playlist, key, map, or media segment
- `GET /provider/anime-search?q=<title>` — Xanime index search
- `GET /provider/anime-identity?q=<title>` — identity lookup
- `GET /provider/anilist-search?q=<title>` — AniList search
- `GET /provider/xanime?... `, `/provider/animeparadise?... `, `/provider/megaplay?... ` — provider resolvers

HLS playlists are rewritten so child playlists, segments, key URIs, and `EXT-X-MAP` resources also pass through this Worker. Media bodies are streamed without buffering the complete segment. Range headers are forwarded.

## Configuration

`wrangler.toml` contains the shared app-origin allowlist and upstream-host allowlist used by the deployed Worker. Keep both lists synchronized with actual projects/providers.

- `CORS_ORIGINS`: exact Yozora and Tsukiro preview/production origins. Do not replace with `*`.
- `ALLOWED_HOSTS`: comma-separated upstream hostnames. Add a provider host only when needed and permitted.
- CORS is not authentication. Keep `ALLOWED_HOSTS` narrow and monitor usage.

Do not commit API tokens, credentials, or other secrets. Use Cloudflare Worker secrets for secret values.

## Local development and tests

Requires Node.js 20 or newer.

```sh
npm install
npm test
npm run test:integration
npm run dev
```

`npm test` runs deterministic provider, playlist, and URL-policy unit tests. The integration suite calls the live Worker and public sample streams, so run it deliberately after deployment.

## Cloudflare Workers Builds

The intended production source is this repository's `main` branch. The Cloudflare Git connection is pending authorization of the GitHub account in Cloudflare; no Git-backed build trigger is active yet.

- Root directory: `/`
- Build command: `npm test`
- Deploy command: `npx wrangler deploy`
- Preview builds: enabled for non-production branches
- Production branch: `main`

The deploy command updates the existing Worker script name `yozora-hls-proxy`; it does not create a second public endpoint.

## Security and limits

- Only HTTP(S), standard ports, and explicitly allowlisted upstream hosts are accepted.
- Local/private hostnames and common private IPv4 ranges are blocked.
- Redirect destinations are revalidated against the host allowlist.
- Cloudflare Worker execution, subrequest, and response-size limits apply.
- The Worker forwards a supplied Referer; it does not bypass authentication, DRM, geo restrictions, or provider access controls.

## Repository ownership

The previous copy lived at `Yozora/hls-lab/cloudflare-worker`. This repository is now the source of truth for the standalone Worker. The HLS Lab frontend and its FastAPI reference proxy remain in the Yozora repository.
