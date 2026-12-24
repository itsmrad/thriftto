/** Words of a check and of a refusal: one list for the page and for a sheet over it. */
export const CHECK_WORDS =
  /verify (?:that )?you(?:'re| are) (?:a )?human|are you a robot|unusual traffic|press (?:&|and) hold to confirm/i;
/** These say a check only on a sheet or on a page with nothing to buy. */
export const HOLD_WORDS = /press (?:&|and) hold/i;
export const REFUSAL_WORDS =
  /access denied|access to this page has been denied|request blocked|403 forbidden|too many requests|you have been blocked/i;
/** On a page with nothing to buy these say a check too. */
export const CHALLENGE_WORDS =
  /slide to verify|\bpuzzle\b|security check|verify (?:that )?(?:it is|it's|you are|you're) |not a (?:ro)?bot\b|\bdrag the slider|checking your browser/i;
/** Terms put before us on such a page are the user's to answer. */
export const TERMS_WORDS = /accept our terms/i;
/** On such a page, a sheet cover.ts may not see asks for a sign-in in these words. */
export const SIGN_IN_WORDS = /(?:log ?in|sign ?in) to (?:continue|proceed)/i;
/** A store says these of the phone or of the roads, not of us. */
export const ourWords = (text: string) =>
  text.replace(
    /\blocation access denied\b|unusual traffic (?:near you|in your area)/gi,
    "",
  );

/** A check or a refusal in the page's own words. It is read before sign-in, place and prices.
 * `priced`: the page shows products, so "denied" may be one of theirs. */
export function stopWords(priced = false): "captcha" | "blocked" | undefined {
  // biome-ignore lint/performance/useDomNodeTextContent: hidden templates and inline scripts contain such words.
  const text = ourWords((document.body?.innerText ?? "").slice(0, 50_000));
  if (
    CHECK_WORDS.test(text) ||
    // Cloudflare's check. In the page's own text a store can say it while it loads.
    /^\s*just a moment\b/i.test(
      document.querySelector("title")?.textContent ?? "",
    )
  )
    return "captcha";
  if (
    !priced &&
    (HOLD_WORDS.test(text) ||
      (!text.includes("\u20B9") && CHALLENGE_WORDS.test(text)))
  )
    return "captcha";
  if (!priced && REFUSAL_WORDS.test(text)) return "blocked";
}
