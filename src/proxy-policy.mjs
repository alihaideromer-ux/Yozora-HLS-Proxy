export function isAllowedHost(hostname, env) {
  const allowed = (env.ALLOWED_HOSTS || "").split(",").map(x => x.trim().toLowerCase()).filter(Boolean);
  const host = String(hostname || "").toLowerCase().replace(/\.$/, "");
  // Xanime rotates media across xanivsrcN.org hosts. Trust only this exact
  // numbered hostname family; do not allow arbitrary suffixes or subdomains.
  if (/^xanivsrc\d+\.org$/.test(host)) return true;
  return allowed.some(domain => host === domain || host.endsWith("." + domain));
}
