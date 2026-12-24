/**
 * The cover over a company's page. Only `open` lets taps through, and it is reached by our button,
 * then the confirmation. Anything else brings the cover back.
 */
export type Cover =
  | { step: "covered" }
  | { step: "asking"; since: number }
  | { step: "lifting" }
  | { step: "open" };

export type CoverEvent =
  | { type: "ask"; at: number; allowed: boolean }
  | { type: "confirm"; at: number }
  | { type: "lifted" }
  /** Cancel, leaving the page, the app in the background, another trip, another address. */
  | { type: "cover" };

/** The confirmation takes no tap this soon, so the second half of a double tap does nothing. */
export const ARM_MS = 700;
/** The cover stays this long after the confirming tap, so its second half stays off the page. */
export const LIFT_MS = 600;

/** An address to compare with another, however it is written. Nothing when it can't be read. */
export function address(url: string) {
  try {
    return decodeURIComponent(new URL(url).href);
  } catch {
    return undefined;
  }
}

export const COVERED: Cover = { step: "covered" };

export function cover(state: Cover, event: CoverEvent): Cover {
  switch (event.type) {
    case "cover":
      return COVERED;
    case "ask":
      return state.step === "covered" && event.allowed
        ? { step: "asking", since: event.at }
        : state;
    case "confirm":
      return state.step === "asking" && event.at - state.since >= ARM_MS
        ? { step: "lifting" }
        : state;
    case "lifted":
      return state.step === "lifting" ? { step: "open" } : state;
  }
}
