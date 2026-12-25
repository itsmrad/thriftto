import { parseUrl } from "@thriftto/capture";
import {
  AMAZON_NOW_ENTRY,
  navigationDecision,
  type Provider,
  STORES,
} from "./capture.ts";
import { capturePath } from "./paths.ts";
import { controls } from "./session.ts";

export { minutesMapPage } from "./minutes-press.ts";
export const canInspect = capturePath;
/** Stands before a page's answer when its header surely shows another place. No word of the header goes with it. */
export const ELSEWHERE = "elsewhere:";
/** The same answer as an unfinished search: a check or a refusal in it stays, its prices don't. */
export function unpriced(message: string) {
  try {
    const report = JSON.parse(message);
    if (!report.candidates?.length) return message;
    return JSON.stringify({
      ...report,
      candidates: [],
      diagnostic: { cards: 0, reason: "searchIncomplete" },
    });
  } catch {
    // Whoever reads the answer refuses it.
    return message;
  }
}
/** Before a reader's answer: that is all so far, and it goes on looking. */
export const STILL_LOADING = "loading:";
export const NOW_HOME = "https://www.amazon.in/tez/browse/home";
export const NOW_SEARCH = AMAZON_NOW_ENTRY.replace(
  "/browse?",
  "/browse/search?",
);
/** A query as a page's own address writes it: with %27 where encodeURIComponent leaves an apostrophe. */
export const asAddress = (encoded: string) => encoded.replaceAll("'", "%27");
/**
 * One search word as a store's page may write it in its address: spaces as %20 or +, signs encoded or plain, capitals
 * kept or not. No other word: what a store corrects, adds or leaves out is another search.
 */
export function wordSpellings(word: string) {
  return [
    ...new Set(
      [word, word.toLowerCase()].flatMap((text) => {
        const encoded = encodeURIComponent(text);
        // As a form writes it. The page's own script runs this too, so it uses the language alone.
        const form = encoded.replace(
          /[!'()~]/g,
          (sign) => `%${sign.charCodeAt(0).toString(16).toUpperCase()}`,
        );
        return [
          asAddress(encoded),
          encoded,
          form,
          // An address may hold these as they are. "&", "#", "%" and "+" would change the word.
          asAddress(encoded).replace(
            /%(?:2C|2F|3A|3B|3D|3F|40|24)/g,
            decodeURIComponent,
          ),
        ].flatMap((value) => [value, value.replaceAll("%20", "+")]);
      }),
    ),
  ];
}
export function nowListing(query: string) {
  return `${NOW_SEARCH}&searchKeyword=${asAddress(encodeURIComponent(query))}`;
}
export function nowDestinations(query: string) {
  const prefix = `${NOW_SEARCH}&searchKeyword=`;
  return [
    NOW_HOME,
    NOW_SEARCH,
    ...wordSpellings(query).map((word) => prefix + word),
    prefix + asAddress(encodeURIComponent(encodeURIComponent(query))),
  ];
}
export function openStoreControl(
  provider: Provider,
  /** `coverScript`: what lies over the page. */
  cover: string,
) {
  const start = STORES[provider].start;
  const label =
    /^(?:(?:select|choose|set|change|enter|add|update) (?:your )?(?:delivery )?(?:location|address|pin ?code)|deliver to|delivery location)$/i;
  return `(()=>{${cover}
    if(window!==top||location.href!==${JSON.stringify(start)}||
      document.querySelector('dialog[open],[role="dialog"],[aria-modal="true"]'))return;
    const matches=[...document.querySelectorAll('button,[role="button"],header [aria-label],[data-testid="location-selector"],[class*="LocationBar__Container"]')].filter(el=>{
      if(el.closest('form,[disabled],[hidden],[inert],[aria-hidden="true"],[aria-disabled="true"]'))return false;
      const text=(el.getAttribute("aria-label")||el.innerText||"").trim().replace(/\\s+/g," ");
      if(!${label}.test(text)&&!el.matches('[data-testid="location-selector"],[class*="LocationBar__Container"]'))return false;
      const box=el.getBoundingClientRect();
      return box.width>0&&box.height>0&&el.contains(document.elementFromPoint(box.left+box.width/2,box.top+box.height/2));
    });
    if(matches.length===1&&thrifttoCover.pressable(matches[0]))matches[0].click();
  })();true;`;
}

/**
 * Opens the store's own sign-in from its place page. It presses one control: the one that says "Login", or else the
 * account icon, known by the store's mark, its label or its address. A phone's header may show only that icon.
 * If it isn't clear which one it is, nothing is pressed. It never types or sends anything.
 */
export function openSignIn(
  provider: Provider,
  /** `coverScript`: what lies over the page. */
  cover: string,
) {
  const start = new URL(STORES[provider].start);
  const marks =
    controls[provider] +
    (provider === "blinkit" ? ',[class*="ProfileButton__"]' : "");
  const login =
    /^(?:log ?in|sign ?in)(?: ?(?:\/|or) ?(?:sign ?up|register))?$/i;
  const account =
    /^(?:(?:(?:my|your|user) )?(?:account|profile)(?: (?:icon|button))?)?$/i;
  const path =
    /^\/(?:account|my-account|profile|log-?in|sign-?in|(?:auth|account|customer\/account)\/login)\/?$/i;
  return `(()=>{${cover}
    const {pressable,visible}=thrifttoCover;
    // A query is still the same page, a route after "#" is not.
    if(window!==top||location.origin!==${JSON.stringify(start.origin)}||location.pathname!==${JSON.stringify(start.pathname)}||
      /^#!?\\//.test(location.hash))return;
    const marks=${JSON.stringify(marks)};
    const words=el=>(el.getAttribute("aria-label")||(el.innerText??el.textContent)||"").replace(/\\s+/g," ").replace(/[\\s\u203a\u00bb>\u2192]+$/,"").trim();
    const link=el=>{const a=el.closest("a[href]");try{return a&&new URL(a.getAttribute("href"),location.href)}catch{}};
    const found=[...document.querySelectorAll(marks+',a[href],button,[role="button"],[aria-label]')].filter(el=>{
      if(!visible(el)||el.closest('form,footer,[disabled],[aria-disabled="true"]'))return false;
      const to=link(el);
      if(el.closest("a[href]")&&to?.origin!==location.origin)return false;
      const box=el.getBoundingClientRect();
      return box.width>0&&box.height>0&&el.contains(document.elementFromPoint(box.left+box.width/2,box.top+box.height/2));
    });
    const only=list=>{
      const inner=list.filter(el=>!list.some(other=>other!==el&&el.contains(other)));
      // A page can offer the sign-in once more further down.
      const top=inner.length>1?inner.filter(el=>el.matches(marks)||el.closest("header,nav")):inner;
      return top.length===1?top[0]:undefined;
    };
    const says=found.filter(el=>${login}.test(words(el)));
    const control=only(says.length?says:found.filter(el=>${account}.test(words(el))&&
      (words(el)||el.matches(marks)||(el.matches("a")&&${path}.test(link(el)?.pathname??"")))));
    if(!control||!pressable(control))return;
    // As a finger does: what lies inside may be what listens. A drawing can't be clicked by a script.
    const box=control.getBoundingClientRect();
    const at=document.elementFromPoint(box.left+box.width/2,box.top+box.height/2);
    const part=at?.closest("svg")?.parentElement??at;
    (part&&control.contains(part)?part:control).click();
  })();true;`;
}
/** Instamart's sign-in, account and basket are Swiggy's: these hosts by name, none below them. */
const SWIGGY = /^https:\/\/(?:www\.)?swiggy\.(?:com|in)$/;
export function visibleDecision(
  href: string,
  top?: boolean,
  store?: Provider,
  /** Buying or paying, where other pages keep their rule. */
  paying = false,
) {
  const decision = navigationDecision(href, true);
  const instamart = store === "instamart" && !paying;
  if (decision === "block") return "block";
  // Visible store pages need third-party frames such as reCAPTCHA; hidden capture pages keep their own stricter rule.
  if (top === false)
    return instamart && !/^(?:https|about):/i.test(href) ? "block" : "load";
  // Only loaded: no script of ours runs on Swiggy's pages outside Instamart.
  if (store === "instamart" && SWIGGY.test(new URL(href).origin)) return "load";
  return instamart ? "external" : decision;
}

/** The payment apps a store's checkout may open, by the scheme of their links. */
const PAY_APPS: Partial<Record<string, string>> = {
  "upi:": "your UPI app",
  "tez:": "Google Pay",
  "gpay:": "Google Pay",
  "phonepe:": "PhonePe",
  "paytmmp:": "Paytm",
  "bhim:": "BHIM",
  "credpay:": "CRED",
};
/** Android's intent link as the plain address it stands for. The app it asks for is left out: the phone picks one. */
function plainAddress(href: string) {
  const [, rest, extras] = /^intent:(.*?)#Intent;(.*)$/is.exec(href) ?? [];
  const scheme = /(?:^|;)scheme=([^;]+)/i.exec(extras ?? "")?.[1];
  return scheme ? `${scheme}:${rest}` : href;
}
/**
 * For the page the user pays on, and no other. The store hands the payment to pages nobody can list, such as a bank's,
 * and only this web view has their session. A payment app's link gives that app's name and its plain address.
 */
export function checkoutDecision(
  href: string,
  top: boolean | undefined,
  store: Provider,
) {
  const url = URL.parse(plainAddress(href));
  if (url && !url.username && !url.password) {
    const app = PAY_APPS[url.protocol];
    if (app) return { app, url: url.href };
    if (/^https:/i.test(href)) return "load";
  }
  return visibleDecision(href, top, store, true);
}

/** A store's own hosts, and every host below them. */
export function ownHosts(provider: Provider) {
  const own = [STORES[provider].host.replace(/^www\./, "")];
  if (provider === "instamart") own.push("swiggy.in", "instamart.in");
  return own;
}
/** Whether this host is the store's own. */
export const ownHost = (provider: Provider, host: string) =>
  ownHosts(provider).some(
    (store) => host === store || host.endsWith(`.${store}`),
  );

export function signInRedirect(start: string, target: string) {
  const url = URL.parse(target);
  return (
    !!url &&
    url.origin === URL.parse(start)?.origin &&
    !url.username &&
    !url.password &&
    (/^\/(?:login|signin|sign-in|ap\/signin|account\/login)\/?$/i.test(
      url.pathname,
    ) ||
      (url.origin === "https://www.bigbasket.com" &&
        url.pathname === "/auth/login/") ||
      (url.origin === "https://www.amazon.in" && url.pathname === "/ax/claim"))
  );
}

/** A store sent the page to a check. It is never loaded again by the app itself. */
export function checkRedirect(target: string) {
  return /^\/(?:captcha|challenge|errors\/validateCaptcha)\/?$/i.test(
    URL.parse(target)?.pathname ?? "",
  );
}

/**
 * BigBasket's search as its page may write it: the same word in another spelling (%20 or +), and the two other parts in
 * any order, or both gone. No other word and no other part.
 */
export function bigbasketSpellings(href: string) {
  const url = parseUrl(href);
  const word = url?.searchParams.get("q");
  if (
    url?.origin !== "https://www.bigbasket.com" ||
    !/^\/ps\/?$/.test(url.pathname) ||
    !word ||
    !canInspect(href)
  )
    return [];
  const base = `${url.origin}${url.pathname}?`;
  const [sort, page] = ["sorted_on=relevance", "page=1"];
  return [
    ...new Set([
      asAddress(encodeURIComponent(word)),
      encodeURIComponent(word),
      new URLSearchParams({ q: word }).toString().slice("q=".length),
    ]),
  ].flatMap((value) => {
    const q = `q=${value}`;
    return [
      [q],
      [q, sort, page],
      [q, page, sort],
      [sort, q, page],
      [page, q, sort],
      [sort, page, q],
      [page, sort, q],
    ].map((parts) => base + parts.join("&"));
  });
}

/**
 * An add's page, or its search as the store may write it: the same words in another spelling, no other word and no
 * other part.
 */
export function addDestinations(href: string) {
  const urls = new Set([href, ...bigbasketSpellings(href)]);
  const url = parseUrl(href);
  if (!url || !canInspect(href)) return [...urls];
  const listing = `${NOW_SEARCH}&searchKeyword=`;
  const now = url.searchParams.get("searchKeyword");
  if (
    now &&
    href.startsWith(listing) &&
    !/[&#]/.test(href.slice(listing.length))
  )
    for (const word of wordSpellings(now)) urls.add(listing + word);
  const jiomart = url.searchParams.get("q");
  if (
    jiomart &&
    url.origin === "https://www.jiomart.com" &&
    url.pathname === "/products" &&
    url.searchParams.size === 1
  )
    for (const word of wordSpellings(jiomart))
      urls.add(`${url.origin}${url.pathname}?q=${word}`);
  return [...urls];
}

export function searchDestinations(href: string) {
  const urls = addDestinations(href);
  const source = parseUrl(href);
  if (
    source?.origin === "https://www.swiggy.com" &&
    source.pathname === "/instamart/search" &&
    source.searchParams.size === 1 &&
    canInspect(href)
  ) {
    const query = source.searchParams.get("query");
    if (query)
      for (const value of new Set([
        asAddress(encodeURIComponent(query)),
        source.searchParams.toString().slice("query=".length),
      ])) {
        const base = source.origin + source.pathname;
        urls.push(
          `${base}?custom_back=true&query=${value}`,
          `${base}?query=${value}&custom_back=true`,
        );
      }
  }
  return urls;
}

/**
 * For the development log: how the address a store's page went to differs from its search. Yes, no and a count only,
 * never the word or the address.
 */
export function leftSearch(
  destinations: readonly string[],
  word: string,
  to?: string,
) {
  if (!to) return "opened a window";
  const url = parseUrl(to);
  if (!url) return "address unreadable";
  const known = destinations.flatMap((href) => parseUrl(href) ?? []);
  const plain = (text: string) =>
    text.toLowerCase().replace(/\s+/g, " ").trim();
  const parts = new Set(known.flatMap((at) => [...at.searchParams.keys()]));
  const yes = (is: boolean) => (is ? "yes" : "no");
  return [
    `site same ${yes(known.some((at) => at.origin === url.origin))}`,
    `path same ${yes(known.some((at) => at.pathname === url.pathname))}`,
    `word same ${yes([...url.searchParams.values()].some((value) => plain(value) === plain(word)))}`,
    `parts added ${[...url.searchParams.keys()].filter((key) => !parts.has(key)).length}`,
    `after # ${yes(!!url.hash)}`,
  ].join(" · ");
}

export function minutesLocationGate(href: string) {
  const url = URL.parse(href);
  return (
    url?.origin === "https://www.flipkart.com" &&
    !url.username &&
    !url.password &&
    !url.hash &&
    url.pathname === "/hyperlocal-preview-page" &&
    url.searchParams.getAll("marketplace").length === 1 &&
    url.searchParams.get("marketplace") === "HYPERLOCAL" &&
    !!url.searchParams.get("originalUrl")
  );
}

export function minutesAddressSwitch(href: string, search: string) {
  const url = URL.parse(href);
  if (
    url?.origin !== "https://www.flipkart.com" ||
    url.username ||
    url.password ||
    url.hash ||
    url.pathname !== "/flipkart-minutes-store" ||
    url.searchParams.size !== 3 ||
    url.searchParams.get("marketplace") !== "HYPERLOCAL" ||
    url.searchParams.get("autoSwitchAddress") !== "true"
  )
    return false;
  const original = url.searchParams.get("originalUrl");
  const back = original && URL.parse(original, url.origin);
  if (
    !back ||
    back.origin !== url.origin ||
    back.username ||
    back.password ||
    back.hash ||
    back.pathname !== "/search"
  )
    return false;
  const requested = URL.parse(search);
  return (
    requested?.origin === url.origin &&
    requested.pathname === "/search" &&
    requested.searchParams.get("marketplace") === "HYPERLOCAL" &&
    back.searchParams.getAll("q").length === 1 &&
    back.searchParams.get("q") === requested.searchParams.get("q") &&
    (back.searchParams.size === 1 ||
      (back.searchParams.size === 2 &&
        back.searchParams.get("marketplace") === "HYPERLOCAL"))
  );
}

/** In the page: sends under the code of the moment, and once more when that code is renewed. */
export const renewable = `const renewable=(code,send)=>{let said=[];
  const say=data=>{said.push([location.href,data]);send(code,data);};
  window.addEventListener?.("thriftto-document",({detail})=>{if(detail.from!==code)return;code=detail.to;
    const again=said;said=[];for(const [at,data] of again)if(at===location.href)say(data);});
  return say;};`;

/**
 * Android reports a page that only changed its own address like a new load, so we ask the page which document it is.
 * That is only a hint, a page can make it up. What counts is the exact origin and a one-time code that is new
 * after every "load started": the page before never gets it, so nothing it still says is taken.
 */
export function pageDocument(newId: () => string) {
  type Decided = ((same: boolean) => void) | undefined;
  let doc: string | undefined;
  let ask = "";
  let origin: string | undefined;
  let decided: Decided;
  let told: Decided;
  let waiting: (() => void) | undefined;
  return {
    /** After "load started". The new code goes only to the document we know, and never to another origin. */
    ask(
      web: { injectJavaScript: (code: string) => void } | null,
      url: string,
      code: { from: string; to: string } | undefined,
      then: Decided,
      /** Hears the answer too, but nothing waits for it. */
      tell?: Decided,
    ) {
      origin = URL.parse(url)?.origin;
      ask = newId();
      doc ??= ask;
      decided = then;
      told = tell;
      if (!then) waiting = undefined;
      web?.injectJavaScript(`(()=>{if(window!==top||location.origin!==${JSON.stringify(origin)})return;
        const key="__thrifttoDocument",code=${JSON.stringify(code ?? null)};
        if(!(key in window))Object.defineProperty(window,key,{value:"${ask}"});
        const doc=String(window[key]);
        window.ReactNativeWebView.postMessage("thriftto-document:${ask}:"+doc);
        if(code&&doc===${JSON.stringify(doc)})window.dispatchEvent(new CustomEvent("thriftto-document",{detail:code}));
      })();true;`);
    },
    /** True while we wait for the answer: `then` runs after it. */
    wait(then: () => void) {
      if (decided) waiting = then;
      return !!decided;
    },
    /** True if this message was the answer. */
    heard(sender: string, data: string) {
      const prefix = `thriftto-document:${ask}:`;
      if (
        !ask ||
        URL.parse(sender)?.origin !== origin ||
        !data.startsWith(prefix)
      )
        return false;
      const same = data.slice(prefix.length) === doc;
      const [decide, then, hear] = [decided, waiting, told];
      doc = data.slice(prefix.length);
      ask = "";
      decided = waiting = told = undefined;
      hear?.(same);
      decide?.(same);
      then?.();
      return true;
    },
  };
}

export function bridge(
  operation: string,
  href: string,
  product?: string,
  nowQuery?: string,
) {
  const nowSearch =
    !product &&
    href === NOW_HOME &&
    !!nowQuery?.trim() &&
    nowQuery.length <= 80;
  const destinations = nowSearch
    ? nowDestinations(nowQuery as string)
    : product
      ? addDestinations(href)
      : searchDestinations(href);
  let committed: string | undefined;
  let closed = false;
  const origin = URL.parse(href)?.origin;
  const allows = (url: string) =>
    destinations.includes(url) &&
    (!committed || committed === href || url === committed);
  return {
    allows,
    commit(url: string) {
      const canonicalCommit = committed === href && url !== href;
      if (
        closed ||
        (committed && !canonicalCommit) ||
        !destinations.includes(url) ||
        !(canInspect(url) || nowSearch)
      ) {
        closed = true;
        return false;
      }
      committed = url;
      return true;
    },
    invalidate() {
      closed = true;
    },
    /** A new one-time code. From here on nothing said under the old one counts. */
    renew(to: string) {
      if (!committed || closed) return;
      const from = operation;
      operation = to;
      return { from, to };
    },
    script(code: string) {
      if (!committed || closed) return "";
      const payload = JSON.stringify({ operation, href: committed, product });
      const allowed = committed === href ? destinations : [committed];
      return `(()=>{const allowed=${JSON.stringify(allowed)};if(window!==top||!allowed.includes(location.href))return;
        const documentAtStart=document;
        const send=window.ReactNativeWebView.postMessage.bind(window.ReactNativeWebView);
        const context=${payload};
        ${renewable}
        const say=renewable(context.operation,(operation,data)=>send(JSON.stringify({...context,operation,data})));
        ((window)=>{${nowSearch ? `window.__thrifttoQuery=${JSON.stringify(nowQuery)};` : ""}${code}
        })({ReactNativeWebView:{postMessage(data){
          if(allowed.includes(location.href)&&document===documentAtStart)say(data);
        }}});
      })();true;`;
    },
    accept(sender: string, data: string, diagnostic?: (data: unknown) => void) {
      if (!committed || closed || !origin || data.length > 2_000_000) return;
      if (!allows(sender) && sender !== origin && sender !== `${origin}/`)
        return;
      try {
        const envelope: unknown = JSON.parse(data);
        if (
          !envelope ||
          typeof envelope !== "object" ||
          !("operation" in envelope) ||
          envelope.operation !== operation ||
          !("href" in envelope) ||
          envelope.href !== committed ||
          ("product" in envelope ? envelope.product : undefined) !== product ||
          !("data" in envelope) ||
          typeof envelope.data !== "string"
        )
          return;
        if (
          (typeof __DEV__ === "undefined" || __DEV__) &&
          product &&
          diagnostic &&
          envelope.data.length <= 4096 &&
          envelope.data.startsWith('{"type":"thriftto-cart-trace",')
        ) {
          diagnostic(JSON.parse(envelope.data));
          return;
        }
        if (
          product &&
          envelope.data.length <= 2048 &&
          envelope.data.startsWith("{")
        ) {
          const report: unknown = JSON.parse(envelope.data);
          if (
            report &&
            typeof report === "object" &&
            "type" in report &&
            report.type === "thriftto-cart" &&
            "status" in report &&
            report.status === "progress"
          )
            return envelope.data;
        }
        if (product || !envelope.data.startsWith(STILL_LOADING)) closed = true;
        return envelope.data;
      } catch {
        return;
      }
    },
  };
}
