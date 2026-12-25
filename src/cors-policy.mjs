const TRUSTED_PAGES_PREVIEW_SUFFIXES = [
  ".tsukiro-pr-preview.pages.dev",
  ".yozora-engine-pr-preview.pages.dev"
];

export function isAllowedOrigin(origin, configuredOrigins = []) {
  if (!origin) return false;
  if (configuredOrigins.includes(origin)) return true;

  let parsed;
  try {
    parsed = new URL(origin);
  } catch (_) {
    return false;
  }

  // Pages previews are HTTPS-only and must be a bare origin, not a URL with
  // credentials, a path, query, fragment, or a non-standard port.
  if (parsed.protocol !== "https:" || parsed.origin !== origin ||
      parsed.username || parsed.password || parsed.port) return false;

  const hostname = parsed.hostname.toLowerCase();
  return TRUSTED_PAGES_PREVIEW_SUFFIXES.some(suffix =>
    hostname.length > suffix.length &&
    hostname.endsWith(suffix)
  );
}
