/** A check or a refusal in the page's own words. It is read before sign-in, place and prices.
 * `priced`: the page shows products, so "denied" may be one of theirs. */
export function stopWords(priced = false): "captcha" | "blocked" | undefined {
  // biome-ignore lint/performance/useDomNodeTextContent: hidden templates and inline scripts contain such words.
  const text = (document.body?.innerText ?? "")
    .slice(0, 50_000)
    // A store says these of the phone or of the roads, not of us.
    .replace(
      /\b(?:location|permission)(?:[^\S\n]|[:-])+access denied|unusual traffic (?:near you|in your area)/gi,
      "",
    );
  if (
    /verify (?:that )?you(?:'re| are) (?:a )?human|are you a robot|unusual traffic/i.test(
      text,
    )
  )
    return "captcha";
  if (
    !priced &&
    /access denied|request blocked|403 forbidden|you have been blocked/i.test(
      text,
    )
  )
    return "blocked";
}
