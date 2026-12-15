export type Page = "ok" | "login" | "location" | "captcha";

export function pageState(found: number): Page {
  const text = (document.body?.textContent ?? "")
    .slice(0, 50_000)
    .toLowerCase();
  if (
    document.querySelector(
      'iframe[src*="captcha"], iframe[src*="challenge"], [id*="captcha" i], [class*="captcha" i]',
    ) ||
    /verify (?:that )?you(?:'re| are) (?:a )?human|are you a robot|unusual traffic/.test(
      text,
    )
  )
    return "captcha";
  if (
    /\/(?:login|signin|sign-in|ap\/signin|account\/login)\b/i.test(
      location.pathname,
    ) ||
    (!found &&
      document.querySelector(
        'input[type="password"], input[autocomplete="one-time-code"]',
      ))
  )
    return "login";
  if (
    !found &&
    /(?:select|enter|detect|choose|set|add) (?:your )?(?:delivery )?(?:location|address|pincode)/.test(
      text,
    )
  )
    return "location";
  return "ok";
}
