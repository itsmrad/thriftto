/**
 * What this build may do, fixed when the build is made. A development build may name a made-up
 * server; a release has none unless its source was changed for that one file.
 */
const named =
  typeof __DEV__ !== "undefined" && __DEV__
    ? process.env.EXPO_PUBLIC_RIDES_MADE_UP
    : undefined;

/** Only this machine: plain for a development build, sealed for a release file. */
export function madeUpOrigin(raw = named) {
  if (
    raw &&
    /^(?:http:\/\/127\.0\.0\.1|https:\/\/localhost):\d{4,5}$/.test(raw)
  )
    return raw;
}

export const madeUp = madeUpOrigin();

/** The cover lifts only over a page of the made-up server, so never over a company's own. */
export function mayUncover(url: string, origin = madeUp) {
  return !!origin && url.startsWith(`${origin}/`);
}
