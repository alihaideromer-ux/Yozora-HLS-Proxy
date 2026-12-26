# Yozora HLS Proxy

Standalone Cloudflare Worker for the shared Yozora/Tsukiro HLS streaming stack.

This repository owns the proxy runtime, provider resolvers, playlist rewriting, upstream-host policy, and regression tests. It is the single source of truth for the Worker implementation.

**Production Worker:** https://yozora-hls-proxy.alihaideromer.workers.dev

## Endpoints

- `GET /health` — health check
- `GET /proxy/inspect?url=<encoded-upstream-url>` — inspect upstream host policy
- `GET /proxy/stream?url=<encoded-upstream-url>&referer=<optional-referer>` — proxy a playlist, key, map, or media segment
- `GET /provider/anime-search?q=<title>` — Xanime index search
- `GET /provider/anime-identity?q=<title>` — identity lookup
- `GET /provider/anilist-search?q=<title>` — AniList search
- `GET /provider/xanime?... `, `/provider/animeparadise?... `, `/provider/megaplay?... ` — provider resolvers

HLS playlists are rewritten so child playlists, segments, key URIs, and `EXT-X-MAP` resources also pass through this Worker. Media bodies are streamed without buffering the complete segment. Range headers are forwarded.

## Consumer projects

Yozora, Tsukiro, and future apps consume this deployed Worker over HTTPS. They should call its provider endpoints for source resolution and use `/proxy/stream` as the HLS proxy base.

Consumer apps must not copy the Worker implementation or maintain their own provider-resolver copies. App-specific responsibilities remain in the app: catalogue identity, UI, episode selection, continue-watching, and passing normalized sources to the playback engine.

The shared Playback Engine owns browser-side playback behavior (ArtPlayer, hls.js, quality/audio/subtitle controls, failover, and diagnostics). It does not own provider scraping or resolver code.

## Configuration

`wrangler.toml` contains the shared app-origin allowlist and upstream-host allowlist used by the deployed Worker.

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

The `main` branch of this repository is connected to Cloudflare Workers Builds.

- Root directory: `/`
- Production build command: `npm test`
- Preview build command: `npm test`
- Production deploy command: `npx wrangler deploy`
- Preview deploy command: `npx wrangler preview`
- Automatic builds: enabled
- Preview builds: enabled
- Production branch: `main`

The first production build completed successfully: all 19 tests passed, and Wrangler deployed Worker version `1a4694d6-a0ce-4438-ab15-b6659f14136f` to the production URL above. The `/health` endpoint was then confirmed to return `status: "ok"`.

The deploy command updates the existing Worker script name `yozora-hls-proxy`; it does not create a second public endpoint.

## Security and limits

- Only HTTP(S), standard ports, and explicitly allowlisted upstream hosts are accepted.
- Local/private hostnames and common private IPv4 ranges are blocked.
- Redirect destinations are revalidated against the host allowlist.
- Cloudflare Worker execution, subrequest, and response-size limits apply.
- The Worker forwards a supplied Referer; it does not bypass authentication, DRM, geo restrictions, or provider access controls.

## Repository ownership

The previous implementation was maintained inside the Yozora project. This repository is now the source of truth for the standalone Worker. Keep any historical or diagnostic copies in consumer projects clearly marked as archived/reference-only; do not deploy them as independent provider services.


## Subtitle delivery and hard-sub status

The provider adapters currently request only the documented audio modes. They do **not** send a hard-sub request:

| Provider | Request modes observed in this Worker | Subtitle data observed | Hard-sub request |
| --- | --- | --- | --- |
| MegaPlay | `/stream/ani/{anilistId}/{episode}/sub` or `/dub` | `getSourcesNew` returns external caption/subtitle tracks when available | Not documented |
| Xanime | `src_type=sub` or `src_type=dub` | Episode source records may contain external `track` entries | Not documented |
| AnimeParadise | Sub only | Episode response may contain `subData` subtitle entries | Not documented |

MegaPlay's public API documents only the `sub` / `dub` language segment. Its source metadata response exposes a video file and optional subtitle tracks; it does not document a `hardsub` query parameter or a hard-subbed source selector. See https://megaplay.buzz/api.

The Worker now reports `subtitleCapabilities` and per-source `subtitleDelivery` / `hardsubAvailable` metadata. `external-tracks` means subtitles are separate tracks, not burned into the picture. `no-external-tracks-reported` means the provider response supplied no recognized external track; it does **not** prove that the video is hard-subbed. `hardsubAvailable: "unknown"` is intentional until a provider documents or exposes a verifiable hard-subbed variant.

Do not send guessed parameters such as `hardsub=true` or `type=hardsub`: they are not part of the documented provider contract and could break otherwise working resolution. A provider-specific hard-sub request can be added once a real endpoint/parameter or distinct source variant is verified.
