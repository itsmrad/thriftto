function loopback(url: URL) {
  return ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
}

function canonicalHttp(raw: string, url: URL) {
  return (
    url.protocol === "http:" &&
    (raw === url.origin || raw.startsWith(`${url.origin}/`))
  );
}

function development() {
  return typeof __DEV__ !== "undefined"
    ? __DEV__
    : process.env.NODE_ENV !== "production" && !!process.env.NODE_TEST_CONTEXT;
}

function cleartext(url: URL) {
  if (loopback(url)) return development();
  return (
    (development() || process.env.EXPO_PUBLIC_BUILD_PROFILE === "preview") &&
    url.origin === "http://100.126.9.54:8084"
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
      !(canonicalHttp(raw, url) && cleartext(url))
    )
      return undefined;
    if (raw === url.origin) return `${raw}/v2/prices`;
    return url.pathname.endsWith("/v2/prices") ? raw : undefined;
  } catch {
    return undefined;
  }
}

export function allowedTransport(raw: string, url: URL) {
  if (url.username || url.password) return false;
  if (url.protocol === "https:") return true;
  if (!canonicalHttp(raw, url) || !cleartext(url)) return false;
  if (loopback(url)) return true;
  const prices = pricesEndpoint();
  return !!prices && url.origin === new URL(prices).origin;
}
