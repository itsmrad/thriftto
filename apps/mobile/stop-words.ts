/** A check or a refusal in the page's own words. It is read before sign-in, place and prices.
 * `priced`: the page shows products, so "denied" may be one of theirs. */
export function stopWords(priced = false): "captcha" | "blocked" | undefined {
  // biome-ignore lint/performance/useDomNodeTextContent: hidden templates and inline scripts contain such words.
  const text = (document.body?.innerText ?? "")
    .slice(0, 50_000)
    // A store says these of the phone or of the roads, not of us.
    .replace(
      /\blocation access denied\b|unusual traffic (?:near you|in your area)/gi,
      "",
    );
  if (
    /verify (?:that )?you(?:'re| are) (?:a )?human|are you a robot|unusual traffic|press (?:&|and) hold to confirm/i.test(
      text,
    ) ||
    // Cloudflare's check. In the page's own text a store can say it while it loads.
    /^\s*just a moment\b/i.test(
      document.querySelector("title")?.textContent ?? "",
    )
  )
    return "captcha";
  if (!priced && /press (?:&|and) hold/i.test(text)) return "captcha";
  if (
    !priced &&
    /access denied|access to this page has been denied|request blocked|403 forbidden|too many requests|you have been blocked/i.test(
      text,
    )
  )
    return "blocked";
}
