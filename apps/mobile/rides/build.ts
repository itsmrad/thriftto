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

/**
 * Real companies whose page the person may uncover, by the address it starts with, such as
 * "https://rides.example". Empty: no build can book at a company yet. Each one is switched on in a
 * pull request of its own, after a live check with it.
 */
export const UNCOVER: readonly string[] = [];

/** With a made-up server the cover lifts over that server's pages only, whatever is listed. */
export function mayUncover(
  url: string,
  origin = madeUp,
  listed: readonly string[] = UNCOVER,
) {
  return (origin ? [origin] : listed).some((at) => url.startsWith(`${at}/`));
}
