export function minutesBanner() {
  const nodes = document.querySelectorAll<HTMLElement>(
    'h1,h2,h3,p,span,div,section,[role="dialog"],[role="alertdialog"]',
  );
  for (const node of Array.from(nodes).slice(0, 350)) {
    if (
      node.childElementCount > 6 ||
      !Array.from(node.childNodes).some(
        (child) =>
          child.nodeType === 3 &&
          /closed for the day/i.test(child.textContent ?? ""),
      ) ||
      node.closest("[hidden],[aria-hidden=true],article,form") ||
      node.getClientRects?.().length === 0 ||
      (typeof getComputedStyle === "function" &&
        getComputedStyle(node).visibility !== "visible")
    )
      continue;
    const parent = node.parentElement;
    const banner =
      parent && parent !== document.body && parent.childElementCount <= 6
        ? parent
        : node;
    // biome-ignore lint/performance/useDomNodeTextContent: Only use rendered hours from the matching banner.
    const hours = minutesClosure(banner.innerText);
    if (hours) return hours;
  }
}

export function minutesClosure(text: string) {
  const match =
    /closed for the day!\s*we['’]ll be back at\s+((?:1[0-2]|0?[1-9])(?::[0-5]\d)?)\s*([ap]m)\b/i.exec(
      text,
    );
  return match ? `closed:${match[1]} ${match[2]?.toUpperCase()}` : undefined;
}

export function closedMinutes(message: string, now: Date) {
  const match = /^closed:(1[0-2]|0?[1-9])(?::([0-5]\d))? ([AP]M)$/.exec(
    message,
  );
  if (!match) return;
  const hour = (Number(match[1]) % 12) + (match[3] === "PM" ? 12 : 0);
  const minute = hour * 60 + Number(match[2] ?? 0);
  const day = 86_400_000;
  const ist = now.getTime() + 330 * 60_000;
  const delay = (minute * 60_000 - (ist % day) + day) % day;
  return {
    status: "closed" as const,
    opens: message.slice(7),
    until: now.getTime() + delay,
  };
}
