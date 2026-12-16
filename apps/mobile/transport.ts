function loopback(url: URL) {
  return ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
}

function canonicalHttp(raw: string, url: URL) {
  return (
    url.protocol === "http:" &&
    (raw === url.origin || raw.startsWith(`${url.origin}/`))
  );
}

function tailnet(url: URL) {
  const parts = url.hostname.split(".");
  return (
    parts.length === 4 &&
    parts[0] === "100" &&
    Number(parts[1]) >= 64 &&
    Number(parts[1]) <= 127 &&
    parts.every(
      (part) => /^(0|[1-9]\d{0,2})$/.test(part) && Number(part) <= 255,
    )
  );
}

export function pricesEndpoint(env?: { EXPO_PUBLIC_PRICES_ENDPOINT?: string }) {
  const raw = env
    ? env.EXPO_PUBLIC_PRICES_ENDPOINT
    : process.env.EXPO_PUBLIC_PRICES_ENDPOINT;
  if (!raw) return undefined;
  try {
    const url = new URL(raw);
    if (url.username || url.password) return undefined;
    if (
      url.protocol !== "https:" &&
      !(canonicalHttp(raw, url) && (loopback(url) || tailnet(url)))
    )
      return undefined;
    if (raw === url.origin) return `${raw}/v2/prices`;
    return url.pathname.endsWith("/v2/prices") ? raw : undefined;
  } catch {
    return undefined;
  }
}

export function allowedTransport(
  raw: string,
  url: URL,
  allowLoopback: boolean,
) {
  if (url.username || url.password) return false;
  if (url.protocol === "https:") return true;
  if (!canonicalHttp(raw, url)) return false;
  if (loopback(url)) return allowLoopback;
  const prices = pricesEndpoint();
  return !!prices && url.origin === new URL(prices).origin;
}
