/**
 * What the look kit takes from a shop's page. It runs in the page and reads only.
 * Values that may be a token, or say who is looking, are taken out before anything leaves the page.
 */
export type Piece = { text: string; cut: boolean };
export type LookPage = {
  href: string;
  title: string;
  /** The page itself shows a check, a refusal or a sign-in. */
  stop: boolean;
  /** Where the browser tells it. */
  status: number | null;
  viewport: { width: number; height: number; pixelRatio: number };
  userAgent: string;
  source: Piece | null;
  /** `window.__myx`, `window.__INITIAL_STATE__` and the scripts that hold page data. */
  data: Record<string, Piece>;
  /** Only to choose the one product. */
  links: string[];
};

const MAX_TEXT = 10_000_000;
const MAX_LINKS = 3000;
const GONE = "[removed]";
const SECRET =
  "token|csrf|xsrf|session|secret|passw|cookie|jwt|bearer|credential|authorization|api_?key|visitor|(?:device|user|account|customer)_?id";
const secret = new RegExp(SECRET, "i");
const QUOTE = `\\\\{0,8}["']|&quot;|&#34;|&#39;`;
/** `"aToken":"…"`, `token = '…'`, `data-token="…"`, `?token=…`, also as text inside other text. */
const PAIR = new RegExp(
  `(?<![\\w$-])((?:${QUOTE})?)([\\w$-]{0,40}(?:${SECRET})[\\w$-]{0,40}|ue_sid|ssid)\\1(\\s*[:=]\\s*)` +
    `(?:(${QUOTE})(?:(?!\\4)(?:\\\\+[^\\\\]|[^\\\\])){0,20000}?\\4|\\{[^{}]{0,8192}\\}|\\[[^\\[\\]]{0,8192}\\]|[\\w.%+/~-]+)`,
  "gi",
);
const FIELD = /<(?:input|meta)\b[^>]{0,4000}>/gi;
const NAMED = new RegExp(
  `\\b(?:name|id|property)=["'][^"']{0,80}(?:${SECRET})`,
  "i",
);

export function scrub(text: string) {
  return (
    text
      .replace(FIELD, (tag) =>
        NAMED.test(tag)
          ? tag.replace(
              /\b(value|content)=(?:"[^"]*"|'[^']*')/gi,
              `$1="${GONE}"`,
            )
          : tag,
      )
      .replace(
        PAIR,
        (_, around: string, name: string, sign: string, quote?: string) => {
          const mark = quote ?? around;
          return `${around}${name}${around}${sign}${mark}${GONE}${mark}`;
        },
      )
      // Web tokens. The first check keeps a long run of letters from being tried at each of them.
      .replace(
        /(?<![\w-]{4})eyJ[\w-]{8,4000}\.[\w-]{8,8000}\.[\w-]{0,4000}/g,
        GONE,
      )
      // Amazon's session number, wherever it stands.
      .replace(/\b\d{3}-\d{7}-\d{7}\b/g, GONE)
  );
}

function piece(text: string): Piece {
  return {
    text: scrub(text.slice(0, MAX_TEXT)),
    cut: text.length > MAX_TEXT,
  };
}

/** One part that can't be read doesn't cost the others. */
function attempt<T>(read: () => T): T | null {
  try {
    return read();
  } catch {
    return null;
  }
}

const CHECK =
  /are you (?:a )?(?:human|robot)|not a robot|verify (?:that )?you are|captcha|access denied|unusual traffic|checking your browser|too many requests/i;
const SIGN_IN =
  /^\/(?:[^/]+\/)?(?:log-?in|sign-?in|auth|claim|captcha|challenge|validatecaptcha)(?:\/|$)/i;

/** A check, a refusal or a sign-in instead of the page asked for. */
export const stops = (path: string, words: string) =>
  SIGN_IN.test(path) || CHECK.test(words);

export function lookAt(win: Window, doc: Document): LookPage {
  const data: Record<string, Piece> = {};
  for (const name of ["__myx", "__INITIAL_STATE__"])
    attempt(() => {
      // Taken as a value: a getter is not run.
      const value = Object.getOwnPropertyDescriptor(win, name)?.value;
      if (value === undefined) return;
      data[`window.${name}`] = piece(
        JSON.stringify(value, (key, inner) =>
          secret.test(key) ? GONE : inner,
        ),
      );
    });
  attempt(() => {
    for (const [index, script] of [
      ...doc.querySelectorAll("script"),
    ].entries()) {
      const text = script.textContent ?? "";
      const name =
        script.id === "__NEXT_DATA__"
          ? "#__NEXT_DATA__"
          : script.getAttribute("type") === "application/ld+json"
            ? "ld+json"
            : /__(?:INITIAL_STATE__|myx)/.exec(text.slice(0, 500))?.[0];
      if (name) data[`script ${index} ${name}`] = piece(text);
    }
  });
  const title = attempt(() => doc.title) ?? "";
  const words = attempt(() => doc.body?.innerText?.slice(0, 2000)) ?? "";
  return {
    href: scrub(win.location.href),
    title: scrub(title),
    stop: stops(win.location.pathname, `${title}\n${words}`),
    status:
      attempt(() => {
        const [entry] = win.performance.getEntriesByType("navigation");
        return (entry as { responseStatus?: number }).responseStatus;
      }) || null,
    viewport: {
      width: win.innerWidth,
      height: win.innerHeight,
      pixelRatio: win.devicePixelRatio,
    },
    userAgent: attempt(() => win.navigator.userAgent) ?? "",
    source: attempt(() => piece(doc.documentElement.outerHTML)),
    data,
    links:
      attempt(() =>
        [...doc.querySelectorAll("a[href]")]
          .slice(0, MAX_LINKS)
          .map((link) => scrub((link as HTMLAnchorElement).href)),
      ) ?? [],
  };
}
