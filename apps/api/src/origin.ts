const loopbackHosts = ["localhost", "127.0.0.1", "[::1]"];
export function normalizeAppOrigin(value: string): string {
  try {
    const url = new URL(value.trim());
    if (
      !["http:", "https:"].includes(url.protocol) ||
      url.username ||
      url.password ||
      url.pathname !== "/" ||
      url.search ||
      url.hash
    )
      throw new Error();
    return url.origin;
  } catch {
    throw new Error(
      "APP_ORIGIN must be an absolute HTTP or HTTPS origin without credentials, paths, query parameters or fragments.",
    );
  }
}
export function allowedAppOrigins(
  configured: string,
  allowLoopbackAliases: boolean,
): Set<string> {
  const origin = normalizeAppOrigin(configured);
  const allowed = new Set([origin]);
  const url = new URL(origin);
  if (allowLoopbackAliases && loopbackHosts.includes(url.hostname)) {
    for (const hostname of loopbackHosts) {
      const alias = new URL(origin);
      alias.hostname = hostname;
      allowed.add(alias.origin);
    }
  }
  return allowed;
}
