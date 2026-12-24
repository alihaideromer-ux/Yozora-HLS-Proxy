export function proxiedUrl(base, absolute, referer) {
  const out = new URL("/proxy/stream", base);
  out.searchParams.set("url", absolute);
  if (referer) out.searchParams.set("referer", referer);
  return out.toString();
}

export function rewritePlaylist(body, upstreamUrl, proxyBase, referer) {
  return body.split(/\r?\n/).map(line => {
    const s = line.trim();
    if (!s) return line;
    if (s.startsWith("#")) {
      return line.replace(/URI="([^"]+)"/g, (_, uri) =>
        'URI="' + proxiedUrl(proxyBase, new URL(uri, upstreamUrl).toString(), referer) + '"');
    }
    return proxiedUrl(proxyBase, new URL(s, upstreamUrl).toString(), referer);
  }).join("\n") + "\n";
}
