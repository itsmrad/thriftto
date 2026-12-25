import { interruption, signInWall } from "./address-search";
import {
  AMAZON_PLACE,
  amazonKnows,
  amazonPlacePage,
  samePlacePage,
} from "./amazon-press";
import type { Provider } from "./capture";
import { hasCity, parseHeader, placeOf } from "./confirm-area";
import {
  bodyMarked,
  covers,
  measurable,
  ownPage,
  pageLayers,
  pressable,
  dialogs as sheets,
  sheetsOn,
  shown as standing,
} from "./cover";
import { indianPin } from "./location";
import { placeShape, type ShareRule, traceLine } from "./location-trace";
import { minutesBanner } from "./minutes-hours";
import {
  mapAsks,
  mapCardWords,
  minutesMapPage,
  windowWords,
} from "./minutes-press";
import { addressPrompt, setUp } from "./page-state";
import {
  alsoCity,
  cityName,
  pinFits,
  region,
  sameCity,
  stateName,
  statePrefixes,
  unsettled,
  words,
} from "./place-words";
import { refuses, saying } from "./press";
import { accountPages, observeSession } from "./session";
import { sessionTrace } from "./session-trace";
import {
  CHALLENGE_WORDS,
  CHECK_WORDS,
  HOLD_WORDS,
  ourWords,
  REFUSAL_WORDS,
  SIGN_IN_WORDS,
  stopWords,
  TERMS_WORDS,
} from "./stop-words";

/** After a "Done" on the page before, the same header must still stand this long after the first look. */
const STANDS_MS = 2500;

type Target = {
  provider: Provider;
  pin: string;
  locality: string;
  url: string;
  token: string;
  /** Android: sends under the code of the moment. */
  say?: (state: string) => void;
  /** Only read the page: open and choose nothing. */
  check: boolean;
  /** Done on a page the store moved on to: only a page with the store's header is read. */
  moved?: boolean;
  /** A check on a page that has only just loaded, so the header may still come. */
  waits?: boolean;
  hasPoint?: boolean;
  shared?: string;
  accountOnly?: boolean;
  /** The user says the place is set. */
  done?: boolean;
  askAccount?: boolean;
  /** Amazon Now: a signed-in user may have chosen the place themselves, so amazon.in is only read. */
  own?: boolean;
  /** The set-up that follows the user's own choice of a place. */
  placed?: boolean;
  /** A test's way past the permission switch. */
  permit?: boolean;
  /** Minutes: thriftto itself pressed the row that led to this map page, and not yet its "Confirm". */
  picked?: boolean;
  /** Minutes: "Confirm" was pressed. Only the store's own header can say that it worked. */
  confirmed?: boolean;
  /** Minutes: back in its window after "Confirm", the app may still open the store's own page, once. */
  goHome?: boolean;
  /** Minutes: thriftto's own steps are over, so what is picked now is the user's. */
  byHand?: boolean;
  /** Minutes: what the map page's card said at the last "Confirm", as its words without the PIN. It proved our place. */
  card?: string;
  /** The slow look after the user's own pick, on the addresses where a place is chosen. */
  watch?: boolean;
  /** The user sets this store's place on its page: that is only read, and nothing on it is ever pressed. */
  byUser?: boolean;
  /** After Done the app asks the user about whatever header can be read. */
  asks?: boolean;
  /** The app may take the Done on the page before for this one: its header is told once more, later. */
  stands?: boolean;
  /** The other place that the user has said yes to in this store's header. */
  yes?: string;
  origin?: string;
  paths?: string[];
};
declare const target: Target;

/** Minutes' own marks for its header. */
const minutesMark =
  '[data-testid="delivery-pincode"],[data-testid="address-selector"],[data-testid="pincode"]';
const headers: Record<Provider, string> = {
  blinkit: '[class*="LocationBar__Container"]',
  zepto:
    '[class*="_location-eta"],[data-testid="user-address"],[data-testid="address-button"],[data-testid="delivery-time"]',
  instamart:
    '[data-testid="address-selector"],[data-testid="delivery-location"],[data-testid="address-bar"]',
  bigbasket:
    '[class*="AddressDropdown"],[data-testid="addressDropdown"],[data-testid="location-dropdown"],[aria-label="Select Location" i]',
  jiomart: ".DeliverySection__addressCntAndDropdown",
  "amazon-now": AMAZON_PLACE,
  "flipkart-minutes": `${minutesMark},[aria-label^="Deliver to" i]`,
};

/**
 * Blinkit's place window. While it is open the store marks the whole body as hidden for a screen reader, with the
 * window in it (seen 24 Dec 2026). Only this window is read under such a mark, and only as the one dialog of the page.
 */
function blinkitWindow() {
  if (target.provider !== "blinkit") return;
  const open = document.querySelectorAll(
    "[role=dialog],[aria-modal=true],dialog[open]",
  );
  return open.length === 1 &&
    open[0]?.matches("[aria-modal=true]") &&
    open[0].querySelector('input[class*="LocationSearchBox__InputSelect"]')
    ? open[0]
    : undefined;
}
function visible(selector: string, root: Element | Document = document) {
  const sheet = blinkitWindow();
  return Array.from(root.querySelectorAll<HTMLElement>(selector)).filter(
    (el) => {
      if (el.closest("[hidden],[disabled],[inert],[aria-disabled=true]"))
        return false;
      const hidden = el.closest("[aria-hidden=true]");
      if (
        hidden &&
        // A mark on the window, or on something in it, hides as anywhere else.
        !(sheet?.contains(el) && hidden !== sheet && hidden.contains(sheet))
      )
        return false;
      const box = el.getBoundingClientRect();
      return (
        box.width > 0 &&
        box.height > 0 &&
        el.contains(
          document.elementFromPoint(
            box.left + box.width / 2,
            box.top + box.height / 2,
          ),
        )
      );
    },
  );
}

function label(el: HTMLElement) {
  // biome-ignore lint/performance/useDomNodeTextContent: Hidden addresses are not location evidence.
  return `${el.innerText ?? ""} ${el.getAttribute("aria-label") ?? ""}`
    .replace(/\s+/g, " ")
    .trim();
}

// shortcut: reject ambiguous city labels until the picker supplies a separate city field.
function plausibleCity(part: string) {
  return (
    part.replaceAll(" ", "").length > 3 &&
    !/^dadra (?:and )?nagar haveli|^d n h d d$/.test(part) &&
    !/[^a-z ]|\b(?:block|sector|phase|stage|pocket|tower|road|street|near|home|north|south|east|west|india|bharath?|ncr|nct|dnhdd|rd|lane|market|floor|opposite|opp|behind|state|uttaranchal|uttrakhand|tamilnadu|chh?att?isgarh|telengana|maharastra|andaman)\b/.test(
      part,
    )
  );
}

/** An area that is only a number: one city can have two of "Sector 5" or "Block B". */
const numbered =
  /^(?:sector|block|phase|pocket|ward|stage)\b|^\S+ (?:sector|block|phase|pocket|ward|stage)$|^(?:lane|gali|street|cross|main)(?: no)? \S+$|^(?:road|tower|plot|part|unit|zone|scheme|extension)(?: no)? (?:\d\S*|\w)$|^\d+(?: \d+)?\S*(?: (?:\d+\S*|feet|ft|lane|gali|street|cross|main|road))+$|^(?:\d+\w?|\w)$/;
/**
 * Such an area without its sector names no one place, so nothing without a PIN proves it. Only a sector stands for
 * itself, and not in Delhi, where Rohini and Dwarka both have a Sector 5.
 */
function unsureArea() {
  const { area, within, city } = chosenPlace();
  return (
    numbered.test(area) &&
    !within.length &&
    !(/^sector\b/.test(area) && cityName(city) !== "delhi")
  );
}
/** Another sector, block or phase than the user's: beside their own one, or one like it in the area's name. */
function anotherUnit(parts: string[]) {
  const { area, within } = chosenPlace();
  return parts.some(
    (part) =>
      part !== area &&
      !within.includes(part) &&
      part
        .split(" ")
        .some(
          (word) =>
            /^(?:sector|block|phase|pocket|ward|stage)$/.test(word) &&
            (numbered.test(area) ||
              within.length > 0 ||
              area.split(" ").includes(word)),
        ),
  );
}

function chosenPlace() {
  const [area = "", ...rest] = target.locality.split(",").map(words);
  // "DLF Phase 5, Sector 43, Gurugram": a sector or block is never the city.
  const within: string[] = [];
  while (/^(?:sector|block|phase|stage|pocket)\b/.test(rest[0] ?? ""))
    within.push(rest.shift() ?? "");
  const [second = "", ...more] = rest;
  const city =
    region.test(second) || (stateName(second) && !alsoCity.test(second))
      ? ""
      : second;
  const states = (city ? more : [second, ...more]).filter(Boolean);
  return { area, within, city, states };
}

/** A name that was cut off is not that name: "Sector 5…" can be Sector 56. */
const shownPart = (text: string) =>
  /(?:…|\.{2,})[^\p{L}\p{N}]*$/u.test(text) ? `${words(text)}…` : words(text);

/** Instamart's header as whole lines and comma parts. */
function placeParts(el: HTMLElement) {
  // biome-ignore lint/performance/useDomNodeTextContent: Hidden addresses are not location evidence.
  return `${el.innerText ?? ""}\n${el.getAttribute("aria-label") ?? ""}`
    .split(/[\n,⌄|•·]/)
    .map(shownPart)
    .filter(Boolean);
}
/** The header shows the chosen PIN, or no PIN and the chosen area: usable, not yet proof. */
function namesChosen(el: HTMLElement) {
  const pins = label(el).match(/\b\d{6}\b/g);
  return pins
    ? pins.every((pin) => pin === target.pin)
    : placeParts(el).map(sameCity).includes(sameCity(chosenPlace().area));
}

/** After the area and city, only an optional state and country may remain. */
function stateSuffix(parts: string[]) {
  if (/^(?:india|bharat)$/.test(parts.at(-1) ?? "")) parts.pop();
  if (!parts.length) return "";
  if (parts.length !== 1) return undefined;
  return stateName(parts[0] ?? "") || undefined;
}

function fitsPin(state: string) {
  return pinFits(state, target.pin);
}
/**
 * Streets, blocks and localities may stand before the area, but no city, state, country or postal code.
 * shortcut: an unknown city there reads as a locality; refuse it once there is a list of cities.
 */
function onlyStreets(parts: string[], city: string) {
  return parts.every(
    (part) =>
      cityName(part) !== cityName(city) &&
      !stateName(cityName(part)) &&
      !region.test(part) &&
      !/\p{Nd}(?: ?\p{Nd}){5}/u.test(part),
  );
}

function provesChosen(el: HTMLElement, header = placeParts(el)) {
  const { area, within, city, states } = chosenPlace();
  while (/^(?:home|\d+ ?min(?:s|utes?)?)$/.test(header[0] ?? ""))
    header.shift();

  // A PIN can follow a name or stand alone, never split a name in two.
  const validPin = indianPin.test(target.pin);
  const pins = shownPins(el);
  if (
    pins.length &&
    (!validPin ||
      pins.length !== 1 ||
      pins[0] !== target.pin ||
      header[0] === target.pin)
  )
    return false;
  // The first one counts: a second area behind it is an extra place.
  const at = header.findIndex(
    (part) => part === area || part === `${area} ${target.pin}`,
  );
  if (
    at < 0 ||
    (at &&
      (!pins.length ||
        !onlyStreets(header.slice(0, at), city) ||
        unsettled.test(header.slice(0, at).join(" "))))
  )
    return false;
  const place = header.slice(at);
  const parts = pins.length
    ? place
        .map((part) =>
          part.endsWith(` ${target.pin}`) ? part.slice(0, -7) : part,
        )
        .filter((part) => part !== target.pin)
    : place;
  if (!area || parts.shift() !== area || sameCity(area) === sameCity(city))
    return false;
  if (!pins.length && unsureArea()) return false;
  // The header may leave out the user's own sector, but not show another. A "Block B" needs it: each sector has one.
  for (const part of within)
    if (parts[0] === part) parts.shift();
    else if (numbered.test(area)) return false;
  const hasCity = !!city && cityName(parts[0] ?? "") === cityName(city);
  if (hasCity) parts.shift();

  const typed = stateSuffix(states);
  const shown = stateSuffix(parts);
  if (typed === undefined || shown === undefined) return false;
  if (typed && shown && typed !== shown) return false;
  // Delhi, Chandigarh and Puducherry can be cities. Never ignore an extra city.
  if (alsoCity.test(shown) && !typed && shown !== cityName(city)) return false;
  const state = typed || shown;
  if (state && !fitsPin(state)) return false;
  if (at) {
    const territory = stateName(cityName(city));
    return (
      !!shown ||
      (hasCity && plausibleCity(city) && (!territory || fitsPin(territory)))
    );
  }
  return (
    pins.length === 1 ||
    (hasCity && plausibleCity(city) && (!alsoCity.test(typed) || !!shown))
  );
}

const notPlace =
  /^(?:home|work|(?:delivery )?in|(?:(?:delivery )?in )?\d+ ?min(?:s|utes?)?)$/;
/** Hidden by its style, or cut down to a pixel, as text only for a screen reader is. */
function unseen(el: Element) {
  if (typeof getComputedStyle !== "function") return false;
  const { display, visibility, opacity, overflow } = getComputedStyle(el);
  const box = el.getBoundingClientRect();
  return (
    display === "none" ||
    visibility !== "visible" ||
    opacity === "0" ||
    (overflow !== "visible" && (box.width <= 1 || box.height <= 1))
  );
}
/** Each piece of text on its own, so a wrong split can only refuse a place. The delivery time and a label may stand first. */
function shownPlace(el: Element) {
  const texts = (node: Element): string[] => {
    if (node.matches("[hidden],[aria-hidden=true],svg") || unseen(node))
      return [];
    const found = [""];
    // "Delivery in ", "8" and " minutes" side by side are one text.
    for (const child of Array.from(node.childNodes))
      if (child.nodeType === 3)
        found.push((found.pop() ?? "") + (child.textContent ?? ""));
      else if (child.nodeType === 1) found.push(...texts(child as Element), "");
    return found;
  };
  // The header itself can stand in something transparent.
  const clear = el.checkVisibility?.({ opacityProperty: true }) !== false;
  const parts = (clear ? texts(el) : [])
    .flatMap((text) => text.split(/[\n,⌄|•·]/))
    .map(shownPart)
    .filter(Boolean);
  while (parts[0]) {
    parts[0] = parts[0].replace(/^deliver(?:y|ing)? to\b ?/, "");
    if (parts[0] && !notPlace.test(parts[0])) break;
    parts.shift();
  }
  return parts;
}
const shownPins = (el: Element) =>
  shownPlace(el)
    .join(" ")
    .split(" ")
    .filter((word) => /^\d{6}$/.test(word));
/** The header as it stands, for the user to judge. It goes to the app only, never into a log. */
function wholeHeader(el: HTMLElement) {
  const texts = (node: Node): string[] => {
    const found: string[] = [];
    let run = "";
    for (const child of Array.from(node.childNodes)) {
      if (child.nodeType === 3) run += child.textContent ?? "";
      else if (
        child.nodeType === 1 &&
        !(child as Element).matches("style,script")
      ) {
        found.push(run, ...texts(child));
        run = "";
      }
    }
    return [...found, run].filter((text) => text.trim());
  };
  // biome-ignore lint/performance/useDomNodeTextContent: The user compares what the page shows.
  const text = el.innerText ?? "";
  return text.trim() && text.length < 300
    ? JSON.stringify({
        text,
        label: el.getAttribute("aria-label") ?? "",
        parts: texts(el),
      })
    : "";
}
/** "DLF Phase 3-U Block" is a block and the area it is in. */
function blockIn(area: string) {
  const [, around = "", block = ""] =
    /^(.{4,}) ([a-z0-9]+ block)$/.exec(area) ?? [];
  return { around, block };
}
/**
 * Zepto's row writes "DLF Phase 3-U Block" as "U Block, DLF Phase 3". Both parts whole and side by side, in either
 * order, are our area; alone neither is: DLF Phase 2 has a U Block, too.
 */
function wholeBlock(parts: string[]) {
  const { area } = chosenPlace();
  const { around, block } = blockIn(area);
  const at = parts.findIndex((part, i) => {
    const next = parts[i + 1];
    return (
      !!block &&
      ((part === block && next === around) ||
        (part === around && next === block))
    );
  });
  return at < 0 ? parts : [...parts.slice(0, at), area, ...parts.slice(at + 2)];
}
/** The header has the area's name somewhere in it: that finds the header, and proves nothing. */
function mentionsArea(el: HTMLElement) {
  const text = ` ${words(label(el))} `;
  const pins = text.match(/\b\d{6}\b/g);
  if (pins) return pins.every((pin) => pin === target.pin);
  const { area } = chosenPlace();
  const { around, block } = blockIn(area);
  return (
    area.length >= 4 &&
    (text.includes(` ${area} `) ||
      (!!block && text.includes(` ${around} `) && text.includes(` ${block} `)))
  );
}

/** A header that names a place and not our area: the same PIN beside it proves nothing. */
function namesElsewhere(el: HTMLElement) {
  const { area, city } = chosenPlace();
  return (
    !!area &&
    !` ${words(label(el))} `.includes(` ${area} `) &&
    shownPlace(el)
      .map((part) =>
        // The words beside a PIN are no place of their own.
        part
          .replace(/ ?\b\d{6}\b/g, "")
          .replace(/\b(?:pin ?code|pin|change|edit)\b/g, "")
          .trim(),
      )
      .some(
        (part) =>
          !!part &&
          !notPlace.test(part) &&
          !region.test(part) &&
          !stateName(part) &&
          cityName(part) !== cityName(city),
      )
  );
}

/** The header names, as a part of its own, a state that our PIN isn't in: the store is set to another place. */
function otherPlace(el: HTMLElement) {
  const { area, city } = chosenPlace();
  const parts = shownPlace(el).map(cityName);
  return (
    indianPin.test(target.pin) &&
    !parts.some((part) => part === area || (city && part === cityName(city))) &&
    parts.some((part) => stateName(part) && !fitsPin(stateName(part)))
  );
}

/** "Area, City" or "Area, City, State" and nothing of a product. */
function addressLine(el: HTMLElement) {
  const parts = shownPlace(el)
    .map(cityName)
    .filter((part) => !/\d|^(?:india|bharat)$/.test(part));
  return (
    !el.querySelector("img,picture,button,[role=button]") &&
    !/₹|%|\b(?:off|add)\b/i.test(label(el)) &&
    /\p{L},\s*\p{L}/u.test(label(el)) &&
    parts.length > 1 &&
    !!stateName(parts.at(-1) ?? "")
  );
}

/** For the development log: what the header shows, without a word of it. */
function headerFacts(el: HTMLElement) {
  const pins: string[] = label(el).match(/\b\d{6}\b/g) ?? [];
  const { area, city } = chosenPlace();
  const parts = shownPlace(el)
    .map((part) => part.replace(/ ?\b\d{6}\b/g, ""))
    .filter(Boolean);
  // There is no list of cities, so any part beside the area counts as one.
  const other = parts.filter(
    (part) =>
      part !== area &&
      !notPlace.test(part) &&
      !region.test(part) &&
      (!stateName(part) || alsoCity.test(part)),
  );
  const named = !!area && parts.includes(area);
  return {
    headerRead: true,
    pinShown: pins.length > 0,
    pinOurs: pins.length > 0 && pins.every((pin) => pin === target.pin),
    cityShown: other.length > (named ? 0 : 1),
    cityOurs: !!city && other.some((part) => cityName(part) === cityName(city)),
    areaPart: named,
  };
}

const romans = "0 i ii iii iv v vi vii viii ix x".split(" ");
/** The names a place gives its sectors, blocks and phases: "U Block" and "Block U" are both u. */
function unitsIn(parts: string[]) {
  const found = new Map<string, Set<string>>();
  for (const part of parts) {
    const all = part.split(" ");
    for (const [at, kind] of all.entries()) {
      if (!/^(?:sector|block|phase|pocket|stage)$/.test(kind)) continue;
      // Only a block or a pocket has a letter for its name: "Phase V" is 5.
      const named = /^(?:block|pocket)$/.test(kind)
        ? /^(?:\d{1,3}[a-z]?|[a-z]\d{0,3})$/
        : /^\d{1,3}[a-z]?$/;
      const counted = /^(?:phase|stage)$/.test(kind);
      const before = all[at - 1] ?? "";
      const [next = "", letter = "", then = ""] = all.slice(at + 1);
      // "Sector 26-A" is 26a and not 26, but "Sector 26 A Block" is 26, and "Phase 3-U Block" is 3.
      const joined =
        !counted &&
        /^\d+$/.test(next) &&
        /^[a-z]$/.test(letter) &&
        !/^(?:block|pocket)$/.test(then);
      const names = found.get(kind) ?? new Set<string>();
      const add = (name: string, roman: boolean) => {
        const number = roman ? romans.indexOf(name) : 0;
        const bare =
          number > 0
            ? String(number)
            : name.replace(/^(\d+)(?:st|nd|rd|th)$/, "$1");
        if (named.test(bare)) names.add(bare);
      };
      add(joined ? next + letter : next, counted);
      // "II Phase" is 2, but the i of "Block I Phase 2" is the block's.
      add(before, counted && !names.size);
      if (names.size) found.set(kind, names);
    }
  }
  return found;
}
/**
 * BigBasket's header names another sector, block or phase than the user's place: one PIN has many, with other
 * warehouses. A name that only one of the two gives says nothing against the place. Another PIN isn't asked about:
 * there the place still has to be set.
 */
function contradicts(el: HTMLElement) {
  const pins = shownPins(el);
  if (
    target.provider !== "bigbasket" ||
    !pins.length ||
    pins.some((pin) => pin !== target.pin)
  )
    return false;
  const shown = unitsIn(shownPlace(el));
  return [...unitsIn(target.locality.split(",").map(words))].some(
    ([kind, ours]) => {
      const theirs = shown.get(kind);
      return !!theirs && ![...theirs].some((name) => ours.has(name));
    },
  );
}

function matches(el: HTMLElement, saved = false, deliveryChip = false) {
  const text = words(
    [
      label(el),
      ...Array.from(el.children)
        .filter(
          (node): node is HTMLElement =>
            node.matches("div,span,p,strong") &&
            !node.matches("[hidden],[aria-hidden=true]") &&
            node.getBoundingClientRect().width > 0,
        )
        // biome-ignore lint/performance/useDomNodeTextContent: Inline ETA and address children can run together.
        .map((node) => node.innerText),
    ].join(" "),
  );
  const pins = text.match(/\b\d{6}\b/g);
  // Another PIN refuses wherever it stands. In the header ours is proof only where the user can see it.
  if (pins && !pins.every((pin) => pin === target.pin)) return false;
  if (deliveryChip && target.provider === "instamart") return provesChosen(el);
  // Blinkit's header has to name our area also beside our PIN: DLF Phase 1 and DLF Phase 3 share one.
  if (deliveryChip && target.provider === "blinkit") {
    const lines = visible('[class*="LocationBar__Subtitle"]', el);
    return lines.length < 2 && blinkitHeader(lines[0] ?? el);
  }
  if (deliveryChip && shownPins(el).length) return !contradicts(el);
  if (!deliveryChip && pins) return true;
  // Without a PIN a header must name the area and its city: "Sector 5" is in more than one.
  if (deliveryChip && target.provider === "flipkart-minutes")
    return provesChosen(el, minutesParts(el));
  if (deliveryChip && !saved)
    return provesChosen(el, zeptoNamed(el) ?? shownPlace(el));
  return (
    !saved &&
    !!words(target.locality) &&
    ` ${text} `.includes(` ${words(target.locality)} `)
  );
}

const zeptoPicker = '[data-testid="address-modal"]';
/** Zepto's rows carry no mark, only a name and "area, city, state, India". This is the address, which a press reaches the row by. */
function zeptoRows() {
  const ends = Array.from(
    document.querySelectorAll<HTMLElement>(`${zeptoPicker} *`),
  ).filter((el) => /, ?india$/i.test(label(el)));
  return ends.filter(
    (el) => !ends.some((child) => child !== el && el.contains(child)),
  );
}
/** The lines as the page draws them: a marked word stays in its name, as in "<b>Sector 5</b> Market". */
const drawnPlace = (el: HTMLElement) =>
  // biome-ignore lint/performance/useDomNodeTextContent: only innerText keeps the lines apart.
  (el.innerText ?? "")
    .split(/[\n,⌄|•·]/)
    .map(shownPart)
    .filter(Boolean);
/**
 * Before the city only a sector or a street, as in Blinkit's rows: a name there may be another town, and a PIN
 * is another place. And nowhere in the row or its button an order, a payment, a sign-in or a consent.
 */
function rowClear(address: HTMLElement) {
  const { area } = chosenPlace();
  const place = wholeBlock(drawnPlace(address)).filter((part) => part !== area);
  const button = address.closest("button,[role=button]");
  return (
    !!blinkitParts([area, ...place]) &&
    !binds(wholeRow(address, zeptoRows())) &&
    !(button && binds(button))
  );
}
/** The row's own name is our area, and its city is ours: a market or a sector in another city isn't. */
function namesOurs(address: HTMLElement, list: string) {
  const { area, within, city } = chosenPlace();
  const lines = shownPlace(address).length;
  let row = address;
  while (
    row.parentElement &&
    !row.matches(list) &&
    shownPlace(row).length === lines
  )
    row = row.parentElement;
  const [name = "", ...drawn] = drawnPlace(row);
  const place = list === zeptoPicker ? wholeBlock(drawn) : drawn;
  // Named by one part of our area, the address has to begin with it and go on with the other.
  const split = name === drawn[0] && place[0] === area;
  // A label such as "Home" before it makes it an address of the user's own.
  if ((name !== area && !split) || !words(label(row)).startsWith(name))
    return false;
  // Between the name and the address stands nothing.
  if (drawn.length > drawnPlace(address).length) return false;
  if (place.indexOf("india") !== place.length - 1) return false;
  if (unsureArea() || anotherUnit(place)) return false;
  // Zepto's header names no phase, so the user couldn't see that such a row was another one.
  if (
    list === zeptoPicker &&
    place.some(
      (part) =>
        part !== area &&
        !within.includes(part) &&
        /\b(?:phase|stage)\b/.test(part),
    )
  )
    return false;
  if (numbered.test(area) && !within.every((part) => place.includes(part)))
    return false;
  const at = place.findIndex(
    (part) => !!city && cityName(part) === cityName(city),
  );
  if (at < 0) return false;
  const state = stateSuffix(place.slice(at + 1));
  return state === "" || (!!state && fitsPin(state));
}

const blinkitList = '[class*="LocationSearchList__LocationList"]';
/**
 * Blinkit puts a sector or a street between the area and the city: "DLF Phase 5, Sector 43, Gurugram". That is
 * how it writes our place, unless the area is only a number: one city can have two of "Sector 5".
 * Gives the parts without them, or nothing where anything else stands there: that may be another place.
 */
function blinkitParts([name = "", ...rest]: string[]) {
  const { city, within } = chosenPlace();
  const at = rest.findIndex(
    (part) => !!city && cityName(part) === cityName(city),
  );
  if (at < 0) return;
  const own = rest.slice(0, at).filter((part) => within.includes(part));
  const added = rest.slice(0, at).filter((part) => !within.includes(part));
  // A whole part: "Noida Sector 62" and "DLF Phase 1" are other areas.
  const street =
    /^(?:sector|block|phase|pocket|ward|stage|street|lane) \S+(?: [a-z])?$|^\S+ (?:sector|block|phase|stage)$|\b(?:road|rd|marg|street|lane|main|cross)$/;
  if (
    added.length &&
    (numbered.test(name) ||
      !onlyStreets(added, city) ||
      anotherUnit(added) ||
      !added.every((part) => street.test(part)))
  )
    return;
  return [name, ...own, ...rest.slice(at)];
}
const blinkitRow = (row: HTMLElement) =>
  namesOurs(row, blinkitList) &&
  // More than a state and a country behind the city: it isn't clear which part is the city.
  stateSuffix([...chosenPlace().states]) !== undefined &&
  !!blinkitParts(shownPlace(row));
/** Blinkit cuts a long header off. Its last part must still begin like our own state or "India". */
function blinkitHeader(line: HTMLElement) {
  const parts = shownPlace(line);
  // "Golf Course" and "Extension Road" without a comma between them are one name.
  const texts = (line.textContent ?? "").split(/[\n,⌄|•·]/).map(words);
  if (
    !parts
      .slice(0, -1)
      .every((part) => texts.some((text) => text.endsWith(part)))
  )
    return false;
  if (parts[0] === "home") parts.shift();
  if (parts.at(-1)?.endsWith("…")) {
    const cut = (parts.pop() ?? "").slice(0, -1);
    const may = ["india", ...Object.keys(statePrefixes).filter(fitsPin)];
    if (!cut || !may.some((name) => name.startsWith(cut))) return false;
  }
  const bare = parts
    .map((part) => part.replace(` ${target.pin}`, ""))
    .filter((part) => part !== target.pin);
  // Beside our PIN a flat or a street may stand before our area, but no other phase or block. Without it nothing may.
  const at = Math.max(0, bare.indexOf(chosenPlace().area));
  const before = bare.slice(0, at);
  // Our area and our PIN need no city between them.
  const place =
    blinkitParts(bare.slice(at)) ??
    (shownPins(line).length ? bare.slice(at) : undefined);
  return (
    !!place && !anotherUnit(before) && provesChosen(line, [...before, ...place])
  );
}

/**
 * Zepto's header is a name, a dash and an address, each in its own element: "DLF Phase 1" - "EBRWA DLF-1, DLF Phase 1,
 * Gurugram, Haryana". Where the name is exactly our area, a place may stand before our area in the address, but no
 * other unit and no city. Gives the address from our area on, which still has to prove it.
 */
function zeptoNamed(el: HTMLElement) {
  const { area, city } = chosenPlace();
  // The dash is an element of its own, or bare text. Any other build of the header is refused.
  const [name, dash, address, more] = [...el.childNodes].filter(
    (node) =>
      node.nodeType === 1 || (node.nodeType === 3 && node.textContent?.trim()),
  ) as HTMLElement[];
  // Not by `visible`: the screen may cut the address off before its middle.
  if (
    !el.matches('[data-testid="user-address"]') ||
    name?.nodeType !== 1 ||
    dash?.textContent?.trim() !== "-" ||
    address?.nodeType !== 1 ||
    more ||
    drawnPlace(name).join() !== area ||
    shownPlace(name).join() !== area
  )
    return;
  const parts = shownPlace(address);
  const at = parts.indexOf(area);
  const inside = parts.slice(0, Math.max(at, 0));
  const unit = /\b(?:sector|block|phase|pocket|ward|stage)\b/;
  if (
    // Each place can have a sector 5 of its own.
    (inside.length > 0 && numbered.test(area)) ||
    // One before our area and one behind it: it isn't clear where that is.
    [inside, parts.slice(at + 1)].every((side) =>
      side.some((part) => unit.test(part)),
    ) ||
    unsettled.test(inside.join(" ")) ||
    !onlyStreets(inside, city) ||
    anotherUnit(inside) ||
    inside.some((part) => hasCity(part, city))
  )
    return;
  return blinkitParts(parts.slice(at));
}

/** The parts of a place without our own PIN. Another number stays, and then nothing fits. */
const partsBare = (el: Element, parts = shownPlace(el)) =>
  parts
    .map((part) =>
      part
        .split(" ")
        .filter((word) => word !== target.pin)
        .join(" "),
    )
    .filter(Boolean);
/** "Stage 1" and "1st Stage" are one, with or without an area before them. */
function stageIn(part = "") {
  const [, around = "", number, nth] =
    /^(?:(.+) )?(?:stage (\d+)|(\d+)(?:st|nd|rd|th) stage)$/.exec(part) ?? [];
  return { around, number: number ?? nth };
}
/** Minutes writes "Indiranagar 1st Stage, Bengaluru" as "Stage 1", "Indiranagar", "Bengaluru", too: only just so it is our area. */
function wholeStage(parts: string[]) {
  const { area } = chosenPlace();
  const { around, number } = stageIn(area);
  const [name, below, city = "", ...rest] = parts;
  const its = stageIn(name);
  return around &&
    below === around &&
    !its.around &&
    its.number === number &&
    hasOurCity([city])
    ? [area, city, ...rest]
    : parts;
}
/** Minutes' header without a sector or a street between our area and city. Anything else there stays, and refuses. */
function minutesParts(el: Element) {
  const parts = wholeStage(partsBare(el));
  return blinkitParts(parts) ?? parts;
}
const hasOurCity = (parts: string[]) => {
  const { city } = chosenPlace();
  return !!city && parts.some((part) => cityName(part) === cityName(city));
};
const innermost = (found: HTMLElement[]) =>
  found.filter(
    (el) => !found.some((other) => other !== el && el.contains(other)),
  );
/** The heading exactly as it was seen. Only this one lets us type: "My saved addresses" may be a link in the store. */
const seenHeading = (el: HTMLElement) =>
  !el.childElementCount && /^saved addresses$/i.test(label(el));
/** The heading over the user's own addresses in Minutes' window, in any such words. A guest has none. */
const savedHeading = () =>
  visible("body *").find(
    // The number, or a link to all of them, can stand in an element of its own.
    (el) =>
      /^(?:(?:your|my) )?saved addresses(?: \d+)?(?: (?:see|view) all)?$/.test(
        words(label(el)),
      ),
  );
/** In Minutes' window every address is a saved one or a suggestion, never the bar. It is told by its title, too. */
const minutesWindow = () =>
  location.pathname === "/hyperlocal-preview-page" ||
  !!savedHeading() ||
  visible("body *").some(
    (el) =>
      words(label(el)) === "select delivery address" &&
      // The store's own button with these words opens the window.
      !el.closest("button,[role=button]") &&
      !el.querySelector("button,[role=button]"),
  );
/**
 * Minutes' bar while it names another place: the topmost "Area, City" at the header's place, whatever it names. It
 * is only opened, and the window then proves itself by its own words. That the place is ours is read elsewhere.
 */
function otherBar(most = 6) {
  if (minutesWindow()) return;
  const bars = visible("body *").filter((el) => {
    const box = el.getBoundingClientRect();
    // First what costs little: a results page looks here again and again.
    if (box.top < 0 || box.top + box.height > 230) return false;
    const parts = shownPlace(el);
    return (
      label(el).length < 150 &&
      parts.length > 1 &&
      parts.length <= most &&
      /[\p{L}\p{N}],\s*\p{L}/u.test(label(el)) &&
      !/₹|%|\b(?:off|add|\d+ ?min(?:s|utes?)?$)\b/i.test(label(el)) &&
      !leadsOff.test(label(el)) &&
      ![el, el.parentElement].some((at) =>
        at?.querySelector("img,picture,button,[role=button],input"),
      ) &&
      !el.closest(
        "a[href],button,form,main,section,article,footer,[role=dialog]",
      )
    );
  });
  return innermost(bars).sort(
    (a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top,
  )[0];
}
/** The delivery time, as Minutes writes it over the place. */
const minutesTime =
  /^(?:(?:deliver(?:y|ing) |get it )?in )?\d+(?: \d+)? ?(?:min(?:s|utes?)?|hrs?|hours?)$/;
/** Words of Minutes' page that name no place, and the count on the basket. */
const pageWord =
  /^(?:log ?in|sign ?in|cart|account|profile|search|flipkart|minutes|\d{1,2})$/;
/**
 * The place under the time is still missing, or can't be read: then a line further down is no header. An arrow beside
 * the time says nothing.
 */
function placeless(time: Element, bar: Element) {
  const { bottom } = time.getBoundingClientRect();
  for (
    let el: Element | null = time;
    el && !el.contains(bar);
    el = el.parentElement
  )
    for (
      let next = el.nextElementSibling;
      next && !next.contains(bar);
      next = next.nextElementSibling
    ) {
      const text = words(next.textContent ?? "");
      const { top, height, width } = next.getBoundingClientRect();
      // It is drawn, and its middle stands beside the time: an empty place has no height, or stands below.
      const arrow =
        height > 0 &&
        width <= 40 &&
        top + height / 2 < bottom &&
        !texts(next).join("").trim() &&
        ![next, ...next.querySelectorAll("*")].some((el) =>
          el.getAttribute("aria-label"),
        );
      if (!(text ? minutesTime.test(text) || pageWord.test(text) : arrow))
        return true;
    }
  return false;
}
/**
 * At Minutes, whether this is its header. It was only ever seen with the delivery time directly over the place: without the
 * time there the header is still empty, or elsewhere. And no other text stands above or beside it, as that may be the
 * header: a building there has no comma.
 */
function leads(bar: HTMLElement) {
  if (target.provider !== "flipkart-minutes" || bar.matches(minutesMark))
    return true;
  const { top, bottom } = bar.getBoundingClientRect();
  // The page's own header element is one without the time, too.
  let timed = !!bar.closest("header,[role=banner]");
  const around = (el: Element) => el !== bar && el.contains(bar);
  for (const el of [document.body, ...document.body.querySelectorAll("*")]) {
    if (
      ![...el.childNodes].some(
        (node) => node.nodeType === 3 && words(node.textContent ?? ""),
      ) ||
      el.closest("svg,script,style,noscript")
    )
      continue;
    const box = el.getBoundingClientRect();
    const drawn = box.width || box.height;
    if (
      drawn &&
      (box.top >= bottom || box.right <= 0 || box.left >= globalThis.innerWidth)
    )
      continue;
    // Something transparent may be a header that is still coming.
    const style =
      typeof getComputedStyle === "function" ? getComputedStyle(el) : undefined;
    if (
      (!drawn && style?.display !== "contents") ||
      (style &&
        (style.visibility !== "visible" ||
          (style.overflow !== "visible" &&
            (box.width <= 1 || box.height <= 1))))
    )
      continue;
    // "In ", "8" and " mins" can be three elements.
    let part: Element | null = el;
    let text = "";
    while (part && !around(part)) {
      text = words(part.textContent ?? "");
      if (minutesTime.test(text) || pageWord.test(text)) break;
      part = part.parentElement;
    }
    if (!part || around(part)) {
      if (bar.contains(el)) continue;
      return false;
    }
    if (!minutesTime.test(text)) continue;
    if (
      !bar.contains(part) &&
      (top - part.getBoundingClientRect().bottom >= 12 || placeless(part, bar))
    )
      return false;
    timed = true;
  }
  return timed;
}
/** Every text on the page, each as the words of its element. It stays in the page. */
const pageTexts = () =>
  new Set(
    [...document.body.querySelectorAll("*")].map((el) =>
      words(el.textContent ?? ""),
    ),
  );
/**
 * Minutes' address lines can have blanks for commas. Then only their very end tells our city: with a state behind it.
 * Before it only a single sector or block is split off, or the area our stage is in: a flat, a name or a town in front
 * of a street can't be told.
 */
const minutesPlace = (el: Element) => {
  const { around } = stageIn(chosenPlace().area);
  const parts = partsBare(el).flatMap((part) => {
    const line = part.split(" ");
    const country = line.at(-1) === "india" ? line.splice(-1) : [];
    for (let at = 0; at < line.length; at++)
      for (let to = at + 1; to < line.length; to++) {
        const city = line.slice(at, to).join(" ");
        const state = line.slice(to).join(" ");
        const before = line.slice(0, at).join(" ");
        if (
          hasOurCity([city]) &&
          stateName(state) &&
          (before === around ||
            /^(?:(?:sector|block|phase|pocket|ward|stage) \S+)?$/.test(before))
        )
          return [before, city, state, ...country].filter(Boolean);
      }
    return [part];
  });
  return wholeStage(parts);
};
/** An address without commas: "... Noida Uttar Pradesh India". Other words before "India" are no address. */
const endsInState = (part: string) => {
  const line = part.split(" ");
  return (
    line.pop() === "india" &&
    line.some((_, at) => !!stateName(line.slice(at).join(" ")))
  );
};
/**
 * Minutes' suggestions carry no mark. They are the addresses that `stood` nowhere on the page before we typed, and
 * not below the heading of the saved ones. `ours`: those that begin with our area and name our city.
 */
function minutesRows(stood: Set<string>) {
  const { area } = chosenPlace();
  const heading = savedHeading();
  const fresh = visible("body *").filter(
    (el) =>
      (el.textContent ?? "").length < 250 &&
      !(heading && heading.compareDocumentPosition(el) & 4) &&
      [el, ...el.querySelectorAll("*")].every((part) => {
        const text = words(part.textContent ?? "");
        return !text || text === area || !stood.has(text);
      }),
  );
  const ours = innermost(
    fresh.filter((el) => {
      const [name = ""] = shownPlace(el);
      const place = minutesPlace(el);
      return (
        (name === area || !!stageIn(name).number) &&
        words(label(el)).startsWith(name) &&
        place[0] === area &&
        hasOurCity(place)
      );
    }),
  );
  const address = (el: Element) =>
    minutesPlace(el).some(
      (part) =>
        part === "india" ||
        endsInState(part) ||
        !!stateName(part) ||
        hasOurCity([part]),
    );
  const others = innermost(fresh.filter(address)).filter((el) => {
    // Without a row of ours nothing is pressed, and the box around would be the whole page.
    if (!ours.length) return true;
    if (ours.some((row) => row.contains(el))) return false;
    // A suggestion has a name beside its address. A line alone beside our row is a note on it, whatever it ends in.
    let box: Element = el;
    for (
      let up = el.parentElement;
      up && !ours.some((row) => up?.contains(row));
      up = up.parentElement
    )
      box = up;
    const all = words(texts(box).join(" "));
    // The name stands in an element of its own: "Mum lives in <b>Haryana India</b>" is one line.
    const loose = (up: Element) =>
      [...up.childNodes].some(
        (node) => node.nodeType === 3 && words(node.textContent ?? ""),
      );
    return [...box.querySelectorAll("*")].some((part) => {
      if (!address(part) || words(texts(part).join(" ")) === all) return false;
      for (let up = part.parentElement; up; up = up.parentElement) {
        if (loose(up)) return false;
        if (up === box) return true;
      }
      return false;
    });
  });
  return { ours, rows: [...ours, ...others] };
}
/** The row, from its name on, or any box around it up to the whole row, stood there before we typed. */
function stoodBefore(row: HTMLElement, whole: HTMLElement, stood: Set<string>) {
  const { area } = chosenPlace();
  for (let el: HTMLElement | null = row; el; el = el.parentElement) {
    const text = words(el.textContent ?? "");
    if (stood.has(text) && (el === whole || text.startsWith(area))) return true;
    if (el === whole) return false;
  }
  return false;
}
/**
 * A row that begins with exactly our area, then our city, with nothing but a sector or a street between them.
 * JioMart also writes "Indiranagar 1st Stage" as "Stage 1", "Indiranagar", and nothing else before the city.
 */
function namedRow(row: HTMLElement) {
  const parts = partsBare(row);
  const place = blinkitParts(wholeStage(parts));
  return (
    place?.[0] === chosenPlace().area &&
    // A row named "Home" shows our area only further on.
    words(label(row)).startsWith(parts[0] ?? "") &&
    provesChosen(row, place)
  );
}
/** Zepto's row is only its address line: the box around it that begins with our area's name. */
function zeptoBox(row: HTMLElement) {
  const { area } = chosenPlace();
  let box = row;
  // A split name begins the address line itself.
  if (wholeBlock(partsBare(row))[0] === area) return box;
  while (box.parentElement && !words(box.textContent ?? "").startsWith(area))
    box = box.parentElement;
  return box;
}
/** The row's place, up to its city, stood there before we typed, whatever label, distance or PIN was beside it. */
function placeStood(row: HTMLElement, stood: Set<string>) {
  const parts = partsBare(row);
  const place = parts
    .slice(0, parts.map(cityName).indexOf(cityName(chosenPlace().city)) + 1)
    .join("")
    .replaceAll(" ", "");
  const before = new RegExp(
    `^(?:home|work|office|others?|\\d+k?m)*${place}`,
    "u",
  );
  return [...stood].some((text) => before.test(text.replaceAll(" ", "")));
}
/** All words of the page in one line with the commas inside a text, without PINs and with a city under one name. It stays in the page. */
const pageLine = (skip: Node[] = []) =>
  ` ${sameCity(
    texts(document.body, skip)
      .map((text) =>
        text
          .split(",")
          .map((part) =>
            words(part)
              .replace(/\b\d{6}\b/g, "")
              .trim(),
          )
          .filter(Boolean)
          .join(" , "),
      )
      .filter(Boolean)
      .join(" "),
  )} `;
/**
 * Zepto: our area and then the row's address, up to its city, stood in the page's line before we typed. What stood
 * before them or, up to 40 characters, between them says nothing: a label of the user's own or how far away it is.
 * Only behind a comma our area isn't a row's name: "Flat 3, DLF Phase 1, ..." is another address than the result.
 */
function zeptoStood(row: HTMLElement, line: string) {
  const { area, city } = chosenPlace();
  const parts = partsBare(row).map(cityName);
  const place = parts.slice(0, parts.indexOf(cityName(city)) + 1);
  const name = (wholeBlock(place)[0] === area && place[0]) || area;
  if (place[0] === name) place.shift();
  const address = sameCity(place.join(" (?:, )?"));
  return new RegExp(
    `(?:^|[^,]) ${sameCity(name)} (?:.{0,40} )?${address} `,
    "u",
  ).test(line);
}
/** The row stands in one box with a heading over addresses of the user's own, and after it. */
function zeptoOwnHeading(row: HTMLElement) {
  const all = [...document.querySelectorAll(`${zeptoPicker} *`)];
  return all
    .slice(0, all.indexOf(row))
    .some(
      (el) =>
        !el.childElementCount &&
        !!el.parentElement?.contains(row) &&
        /^(?:saved|(?:your|my|saved|recent|recently used) (?:saved )?(?:address(?:es)?|places?))$/.test(
          words(el.textContent ?? ""),
        ),
    );
}
/** Six digits in a row anywhere in it: hidden, drawn, in a label, or with some of them marked. A style's colours aren't. */
function hasPin(node: Node) {
  const shown = (at: Node): string =>
    at.nodeType === 3
      ? (at.textContent ?? "")
      : (at as Element).matches?.("style,script")
        ? ""
        : [...at.childNodes].map(shown).join("");
  return [shown(node), ...texts(node)].some((text) =>
    /\d{6}/.test(text.replace(/\s/g, "")),
  );
}
/**
 * A PIN in the row's own entry of the list, or beside it. Every box around the row is looked at, up to the one with
 * the search field. Another suggestion's PIN is its own, but only where one without a PIN shows that this is the list.
 */
function pinAround(whole: HTMLElement, rows: HTMLElement[]) {
  if (hasPin(whole)) return true;
  const heading = savedHeading();
  const others = rows.filter((row) => !whole.contains(row));
  for (
    let el = whole, up = el.parentElement;
    up;
    el = up, up = up.parentElement
  ) {
    const box = up;
    if (el !== whole && (box === document.body || box.querySelector("input")))
      return false;
    // The whole part, as a PIN can stand beside the line with the state.
    const list = [...box.childNodes].some(
      (part) =>
        part !== el &&
        others.some((row) => part.contains(row)) &&
        !hasPin(part),
    );
    if (
      [...box.childNodes].some(
        (part) =>
          part !== el &&
          !(list && others.some((row) => part.contains(row))) &&
          !(heading && heading.compareDocumentPosition(part) & 12) &&
          hasPin(part),
      )
    )
      return true;
  }
  return false;
}
/** What only an address of the user's own has: a PIN, or its label on an icon or in a line beside the row. */
function ownMark(whole: HTMLElement, rows: HTMLElement[]) {
  const own = /^(?:home|work|office|others?)$/;
  return (
    pinAround(whole, rows) ||
    [whole.previousElementSibling, whole.nextElementSibling].some((el) =>
      own.test(words(el?.textContent ?? "")),
    ) ||
    [whole, ...whole.querySelectorAll("*")].some((el) =>
      [
        ...["aria-label", "alt", "title"].map((name) => el.getAttribute(name)),
        el.localName === "title" ? el.textContent : "",
      ].some((text) => own.test(words(text ?? ""))),
    )
  );
}
/** Blinkit: a heading over places of the user's own stands before the row, in the nearest box that holds more than the heading. */
function blinkitOwnHeading(row: HTMLElement) {
  return [...document.querySelectorAll("body *")].some((el) => {
    const text = words(el.textContent ?? "");
    if (
      el.childElementCount ||
      !(el.compareDocumentPosition(row) & 4) ||
      !/^(?:saved|recent|previously used|address book|(?:(?:your|my) )?(?:saved|recent|recently used) (?:address(?:es)?|locations?|places?|searches)|(?:your|my) (?:address(?:es)?|places?))(?: \d+)?$/.test(
        text,
      )
    )
      return false;
    let box = el.parentElement;
    while (box && words(box.textContent ?? "") === text)
      box = box.parentElement;
    return !!box?.contains(row);
  });
}
/** Our area and city with nothing but a sector or a street between them, and no other word around it. */
function minutesRowClear(row: HTMLElement, rows: HTMLElement[]) {
  const place = blinkitParts(minutesPlace(row));
  const whole = wholeRow(row, rows);
  return (
    !!place &&
    // Every suggestion ends so. One without it is an address of the user's own.
    place.at(-1) === "india" &&
    provesChosen(row, place) &&
    !ownMark(whole, rows) &&
    !binds(whole) &&
    // A name, a label or a phone number beside it, but how far away it is says nothing.
    /^(?:\d+(?: \d+)? k?m)?$/.test(
      otherWords(whole, [otherWords(row, []), ...windowWords]),
    )
  );
}
/** After "Confirm" the header has to name both. Our PIN beside the area alone isn't enough. */
const namesBoth = (el: HTMLElement) =>
  provesChosen(el, minutesParts(el)) && hasOurCity(partsBare(el));
/** The store's place control. Minutes' bar can be plain divs: such a one counts only while it names both. */
function onlyChip(chips: HTMLElement[]) {
  if (chips.length || target.provider !== "flipkart-minutes")
    return chips.length === 1 ? chips[0] : undefined;
  const bar = otherBar();
  return bar && namesBoth(bar) ? bar : undefined;
}

/** Minutes' header, if it says exactly what the confirmed card said: that is the place, whatever its title is called. */
function cardBar() {
  if (!target.card || minutesWindow()) return;
  const [bar, other] = innermost(
    visible("body *").filter((el) => words(label(el)) === target.card),
  );
  if (!bar || other || !leads(bar)) return;
  // The store's own delivery control beside it may still say another place.
  const against = deliveryChips(headerOf(target.provider)).some(
    (chip) =>
      shownPins(chip).some((pin) => pin !== target.pin) ||
      (!chip.contains(bar) && !bar.contains(chip) && namesElsewhere(chip)),
  );
  return against ? undefined : bar;
}

const noDelivery =
  /(?:\bnot|n['’]t|\bcannot|\bunable to) (?:\w+ ){0,2}deliver|\bun ?serviceable|\bnot (?:yet )?serviceable/i;
/** Minutes shows no place to ask about: a list of addresses, the map before "Confirm", or that it doesn't deliver. */
const minutesAsksNothing = () =>
  minutesWindow() ||
  minutesMapPage(location.href) ||
  // biome-ignore lint/performance/useDomNodeTextContent: only what the page shows.
  noDelivery.test(document.body.innerText ?? "");
/** Minutes' header as a real page had it: tabs on top, and the time beside the place. Good for a question, no proof. */
const besideTime = (bar: HTMLElement) => {
  const { top, bottom, right } = bar.getBoundingClientRect();
  return visible("body *").some((el) => {
    const box = el.getBoundingClientRect();
    const middle = (box.top + box.bottom) / 2;
    return (
      middle > top &&
      middle < bottom &&
      box.left >= right &&
      minutesTime.test(words(label(el)))
    );
  });
};
const minutesTimed = (el: HTMLElement) => leads(el) || besideTime(el);
/** Minutes' header without a mark of its own, as plain text with its time. */
function minutesLine() {
  const bar = otherBar(12);
  // Two words with a comma can be goods as well: a place has our city, a state or a PIN.
  return bar &&
    (hasOurCity(partsBare(bar)) || addressLine(bar) || shownPins(bar).length) &&
    minutesTimed(bar)
    ? bar
    : undefined;
}
/** The one line that the user is asked about at Minutes, and that each later look compares. Never a hint. */
function minutesHeader() {
  if (minutesAsksNothing()) return;
  const chip = onlyChip(deliveryChips(headerOf(target.provider)));
  return [chip && minutesTimed(chip) ? chip : undefined, minutesLine()].find(
    (el) =>
      el &&
      placeOf(target.provider, parseHeader(wholeHeader(el)), target).says !==
        "nothing",
  );
}

/** "Your order comes here" is no order, but a card that agrees, orders or costs is the user's to confirm. */
const costs =
  /\b(?:pay|payment|agree|agreeing|accept|accepting|acceptance|consent|consenting|acknowledge|terms|conditions|t cs|t c apply|policy|policies|privacy|buy|purchase|checkout|check out|(?:place|confirm|complete) (?:(?:the|your|this|my) )?order|(?:to|and) order|order now)\b/i;
/** On the card that is confirmed these are the user's, too. "Your order will be delivered here" is no order. */
const cardAsks =
  /\b(?:log ?in|sign ?in|sign ?up|otp|subscri\w+|charges?|fees?|order(?! (?:comes|will be delivered)))\b/i;
/** A map's own small print, as Google's link "Terms", asks the user nothing. */
const mapBox = ".gm-style,.mapboxgl-map";
const boxSays = (box: Element) => saying(box, target.locality, mapBox);
// biome-ignore lint/performance/useDomNodeTextContent: only what the button shows.
const seenText = (el: HTMLElement) => words(el.innerText ?? "");
/** Our PIN in the page's header or in a row of the list isn't on the card. Nor, at JioMart, is one that is faded out. */
function pinOnCard(panel: HTMLElement, button: HTMLElement) {
  const away = `header,nav,footer,${headers[target.provider]},[role=listbox],[role=option],[data-testid="location-suggestion"],[data-testid="address-suggestion"],.pac-item,.AddressListModal__search-results`;
  return [panel, ...panel.querySelectorAll<HTMLElement>("*")].some((el) => {
    const own = [...el.childNodes]
      .map((node) => (node.nodeType === 3 ? node.textContent : " "))
      .join("");
    const box = el.closest(away);
    return (
      own.includes(target.pin) &&
      (!box || box.contains(button)) &&
      !(target.provider === "jiomart" && faded(el))
    );
  });
}
/** A label of the user's own over an address, as "Home, Flat 3". "Near Post Office" is a place's name. */
const ownLabel = (box: Element) => {
  // JioMart's old list, faded out and no longer to be touched, labels nothing. The PIN has to be seen.
  const shown = visible(jiomartList, box);
  const gone = [...box.querySelectorAll<HTMLElement>(jiomartList)].filter(
    (el) => faded(el) && !shown.includes(el),
  );
  return texts(box, [...box.querySelectorAll(mapBox), ...gone]).some((text) =>
    text
      .split(/[\n,⌄|•·:()]/)
      .map(apart)
      .some(
        (part, at) =>
          part !== chosenPlace().area &&
          (at
            ? /^(?:home|work|office|others?)$/
            : /^(?:deliver(?:y|ing)? (?:to|at) )?(?:home|work|office|others?)(?:\b|\d)/
          ).test(part),
      ),
  );
};
/**
 * Whether the card a button belongs to shows our place: the nearest box around it that says more than the
 * button does. Our area elsewhere in the sheet isn't it.
 */
function onOurCard(button: HTMLElement, pinOnly = false) {
  let panel = button.parentElement;
  while (panel && seenText(panel) === seenText(button))
    panel = panel.parentElement;
  return (
    !!panel &&
    !panel.matches("body,main,html") &&
    label(panel).length < 450 &&
    !costs.test(boxSays(panel)) &&
    !(target.provider === "jiomart" && ownLabel(panel)) &&
    matches(panel, pinOnly) &&
    (!pinOnly ||
      (!cardAsks.test(boxSays(panel)) &&
        !label(panel).includes("₹") &&
        !panel.querySelector(boxes) &&
        pinOnCard(panel, button)))
  );
}
/** The map page's own search field, exactly as it was seen: it stands outside the map. None that is for the user's own data. */
const mapSearch = (el: Element) =>
  el.matches("input:not([type]):not([role])") &&
  !(el as HTMLInputElement).value &&
  !/tel|phone|mobile|name|address|flat|house|postal|email/i.test(
    `${el.getAttribute("name")} ${el.getAttribute("autocomplete")}`,
  ) &&
  words(el.getAttribute("placeholder") ?? "") === "search by area name street";
/** What may stand beside our area in the card's long line. Any other name may be a second area. */
const streetOrShop =
  /\b(?:road|rd|marg|street|lane|main|cross|fruits?|vegetables?|stores?|shops?|supermarket|bakery|pharmacy|restaurant)$/;
/** Another stage in any spelling, "Stage2" and "2nd Stg" too. A word that only sounds like one leaves "Confirm" to the user. */
const anyUnit =
  /stage|stg|sector|phase|block|blk|pocket|\bward|\dward|\b(?:sec|ph)\b/;
/** One that is all of its part, "Sector 26": where that may stand is judged with the other parts. */
const plainUnit =
  /^(?:sector|block|phase|pocket|ward|stage) \S+(?: [a-z])?$|^\S+ (?:sector|block|phase|stage)$/;
/** How far away the place is, in these words only: its exact words were never read. */
const distanceLine =
  /^(?:(?:you|your|are|is|this|the|it|current|selected|delivery|location|address|pin|map|away|far|distance|from|to|of|at|here|about|approximately|around|\d+|k?ms?|met(?:er|re)s?|kilomet(?:er|re)s?)(?: |$))+$/;
/** Words as they stand around the card on the real page. None of them names a place. */
const besideCard = new Set([
  "confirm",
  "deliver to",
  "place pin on the exact location",
  "use my current location",
  "set delivery location",
]);
/** What is left of the first list, each entry of the second taken out once. */
function without(all: string[], taken: string[]) {
  const left = [...taken];
  return all.filter((part) => {
    const at = left.indexOf(part);
    if (at >= 0) left.splice(at, 1);
    return at < 0;
  });
}
/**
 * The card's address in one line, for a stage of an area: "5th Main Road, Indira Nagar 1st Stage, Indiranagar,
 * Stage 1, Some Fruits, Bengaluru, Karnataka, 560038". Gives our area and what follows from the city on, if the line
 * names our area with our stage. Beside it only one name, as the title, which proves nothing, and the distance.
 */
function stageLine(card: HTMLElement) {
  const { area, city } = chosenPlace();
  const { around, number } = stageIn(area);
  const [line, second] = innermost(
    [card, ...card.querySelectorAll<HTMLElement>("*")].filter((el) =>
      label(el).includes(target.pin),
    ),
  );
  if (!around || !line || second) return;
  const joined = around.replaceAll(" ", "");
  const ours = (part = "") => part.replaceAll(" ", "") === joined;
  const ourStage = (part: string) => {
    const its = stageIn(part);
    return its.number === number && (!its.around || ours(its.around));
  };
  const parts = partsBare(line);
  const at = parts.findIndex((part) => cityName(part) === cityName(city));
  const before = parts.slice(0, Math.max(at, 0));
  const shown = partsBare(card);
  const [title = "", another] = without(shown, parts).filter(
    (part) => !mapCardWords.has(part) && !distanceLine.test(part),
  );
  return before.some(
    (part, i) =>
      ourStage(part) &&
      (stageIn(part).around || ours(before[i - 1]) || ours(before[i + 1])),
  ) &&
    before.every(
      (part) => ourStage(part) || ours(part) || streetOrShop.test(part),
    ) &&
    shown.every((part) => !anyUnit.test(part) || ourStage(part)) &&
    !another &&
    !stateName(title)
    ? [area, ...parts.slice(at)]
    : undefined;
}
/**
 * "Confirm" on Minutes' map page, if it is the only one, its card shows our area, city and PIN and no other place,
 * and nothing on the whole page asks for more or can't be read.
 */
function minutesConfirm() {
  const says = standing("body *").filter((el) => seenText(el) === "confirm");
  const [button, second] = innermost(says);
  if (!button || second || !says[0] || otherWords(says[0], ["confirm"])) return;
  if (button.closest("[disabled],[aria-disabled=true]")) return;
  const page = boxSays(document.body);
  const [field, more] = standing(
    `input:not([type=hidden]),textarea,select,form,iframe,[contenteditable]:not([contenteditable=false]),[role=textbox],[role=combobox],${boxes}`,
  ).filter((el) => !el.closest(mapBox));
  if (
    mapAsks.test(page) ||
    label(document.body).includes("₹") ||
    page.match(/\d{6,}/g)?.some((number) => number !== target.pin) ||
    more ||
    (field && !mapSearch(field))
  )
    return;
  // On the page the map, the field, the card and "Confirm" stand side by side in one box. The card is the smallest box
  // with the heading and the address, and it belongs to "Confirm" only if nothing else in theirs may name a place.
  const headed = (el: HTMLElement) =>
    label(el).match(/\bdeliver to\b/gi)?.length ?? 0;
  let box = button.parentElement;
  while (box && !headed(box)) box = box.parentElement;
  if (!box || box.matches("body,html") || headed(box) > 1) return;
  const [card, other] = innermost(
    [...box.querySelectorAll<HTMLElement>("*")].filter(
      (el) => headed(el) && label(el).includes(target.pin),
    ),
  );
  if (
    !card ||
    other ||
    card.contains(button) ||
    card.querySelector(`input,${mapBox}`) ||
    without(shownPlace(box), [
      ...shownPlace(card),
      ...[...box.querySelectorAll(mapBox)].flatMap(shownPlace),
    ]).some((part) => !besideCard.has(part)) ||
    /\b(?:home|work|office)\b/.test(boxSays(card))
  )
    return;
  // A title and a line below it may both name the area.
  const place = [
    ...new Set(
      shownPlace(card)
        .map((part) => part.replace(/^deliver(?:ing)? to /, ""))
        .filter(
          (part) =>
            !mapCardWords.has(part) &&
            !(distanceLine.test(part) && /\d k?ms?\b/.test(part)),
        ),
    ),
  ];
  // A sector or a street may stand between, as in "DLF Phase 1, Sector 26, Gurugram": the PIN is ours, too.
  const bare = partsBare(card, place);
  const whole = wholeStage(bare);
  const long = stageLine(card);
  const parts = long ?? blinkitParts(whole);
  const { area, within } = chosenPlace();
  // "HAL Stage2 Main Road" is no plain street.
  const hidden = place.some(
    (part) =>
      anyUnit.test(part) &&
      part !== area &&
      !within.includes(part) &&
      !plainUnit.test(part),
  );
  if (!long && hidden) return;
  return (long || place[0] === area || whole !== bare) &&
    parts &&
    shownPins(card).length === 1 &&
    provesChosen(card, parts)
    ? {
        button,
        card,
        says: partsBare(card)
          .filter((part) => !mapCardWords.has(part) && !distanceLine.test(part))
          .join(" "),
      }
    : undefined;
}
/**
 * The sheet around a card: marked as one, or the outermost box that is fixed over the page. Stores fix the page
 * itself, too, while a sheet is open: its footer's "Terms" ask nothing.
 */
function sheetAround(button: HTMLElement) {
  let sheet = button.closest<HTMLElement>(sheets);
  if (!sheet && typeof getComputedStyle === "function")
    for (
      let up = button.parentElement;
      up && !up.matches("body") && !up.querySelector(headers[target.provider]);
      up = up.parentElement
    )
      if (getComputedStyle(up).position === "fixed") sheet = up;
  return sheet;
}

/** JioMart's list of results or addresses: no button beside one is pressed. */
const jiomartList =
  '[role=option],[role=listbox],[role=radio],[data-testid="location-suggestion"],[data-testid="address-suggestion"],[data-testid*="saved-address" i],[class*="AddressListModal__search-result"]';
/** Faded out, itself or with a box around it. */
function faded(el: Element) {
  if (typeof getComputedStyle !== "function") return false;
  for (let up: Element | null = el; up; up = up.parentElement)
    if (Number(getComputedStyle(up).opacity || 1) < 0.1) return true;
  return false;
}
/**
 * JioMart's own map step after our row, told by what the page shows: a map, or the words on its pin, and neither a
 * list nor the search we typed. A button elsewhere, or with other words, may stand on an address of the user's own.
 */
function jiomartMapStep(button: HTMLElement, query: string) {
  if (seenText(button) !== "confirm location") return false;
  const sheet = sheetAround(button);
  const box = sheet ?? document.body;
  // What the map hides says nothing, but in the button's own window it does: a list that still has rows. A faded or
  // empty one, or a field that can't be seen, is only left over.
  const there = (selector: string) => [
    ...visible(selector),
    ...standing(selector).filter(
      (el) =>
        box.contains(el) &&
        !el.matches("input") &&
        !!seenText(el) &&
        !faded(el),
    ),
  ];
  return (
    (standing('[data-testid*="map" i],.gm-style,.mapboxgl-map').length > 0 ||
      visible("body *").some((el) =>
        /\bplace pin in exact location\b/.test(seenText(el)),
      )) &&
    !there(jiomartList).length &&
    !there("input").some((el) => (el as HTMLInputElement).value === query) &&
    !there("body *").some(
      (el) =>
        !el.childElementCount &&
        /^(?:(?:your|my) )?(?:saved|recent) (?:address(?:es)?|places?|locations?)$/.test(
          seenText(el),
        ),
    ) &&
    !(sheet && ownLabel(sheet))
  );
}

/** A PIN that isn't ours; the word after it may stand right beside its last digit. */
const showsOtherPin = (el: HTMLElement) =>
  !!label(el)
    .match(/(?:^|\D)\d{6}(?!\d)/g)
    ?.some((pin) => pin.slice(-6) !== target.pin);
const zeptoConfirms = () =>
  innermost(
    visible("body *").filter(
      (el) =>
        seenText(el) === "confirm action" ||
        words(el.getAttribute("aria-label") ?? "") === "confirm action",
    ),
  );
const zeptoSentence = "order will be delivered here";
/** Zepto's "Confirm Action", or "theirs" where its window asks for more or speaks of an address, a cart or money. */
function zeptoConfirm() {
  const buttons = zeptoConfirms();
  const [button] = buttons;
  if (!button) return;
  const box = sheetAround(button) ?? document.body;
  // Its own line about the order is no order. It has to stand there alone, as the page draws it.
  const lines = innermost(
    visible("*", box).filter((el) => seenText(el) === zeptoSentence),
  );
  // biome-ignore lint/performance/useDomNodeTextContent: only innerText keeps the lines apart.
  const alone = (box.innerText ?? "")
    .split("\n")
    .filter((line) => words(line) === zeptoSentence);
  // A word can be split over elements: then only the drawn text has it whole.
  const drawn = [...box.querySelectorAll<HTMLElement>(mapBox)]
    .reduce((text, map) => text.replace(seenText(map), " "), seenText(box))
    .replaceAll(chosenPlace().area, " ");
  const all = boxSays(box);
  const said =
    all.split(zeptoSentence).length === lines.length + 1 &&
    alone.length === lines.length
      ? `${all} ${drawn}`.replaceAll(zeptoSentence, " ")
      : all;
  return buttons.length === 1 &&
    !button.closest("a") &&
    // What asks for more can stand beside the window's own box.
    !visible("body *").some(
      (el) =>
        !box.contains(el) &&
        !el.contains(box) &&
        (el.matches(boxes) || refuses.test(saying(el, target.locality))),
    ) &&
    !refuses.test(said) &&
    !cardAsks.test(said) &&
    !/\b(?:sav(?:e|ed|ing)|edit|delete|remove|update|add new|cart|basket|default|conditions|t c|rs|receiver|recipient|landmark|(?:phone|mobile) number|complete address|address details|(?:house|flat|floor|door|plot|building|block) (?:no|number|details))\b/.test(
      said,
    ) &&
    !label(box).includes("₹") &&
    !showsOtherPin(box) &&
    !box.querySelector(
      `form,input:not([type=hidden]),textarea,select,[contenteditable],${boxes}`,
    )
    ? { button, address: zeptoAddress(box) }
    : "theirs";
}
/** The parts of the one address in Zepto's window, if it holds our area and city and nothing speaks against them. */
function zeptoAddress(box: HTMLElement) {
  const { area, city } = chosenPlace();
  const [address, second] = innermost(
    visible("*", box).filter((el) => {
      const parts = wholeBlock(partsBare(el));
      return parts.includes(area) && hasOurCity(parts);
    }),
  );
  if (!address || second) return;
  // As in its list: from our area on only a sector or a street, our city, a state and the country.
  const parts = wholeBlock(partsBare(address));
  const at = parts.indexOf(area);
  const place = blinkitParts(parts.slice(at));
  if (
    !place ||
    !provesChosen(address, place) ||
    !onlyStreets(parts.slice(0, at), city)
  )
    return;
  // Its header names one of them. The city, the state or "Home" would fit other places, too.
  return parts.filter(
    (part) =>
      part !== "india" &&
      !stateName(part) &&
      !hasOurCity([part]) &&
      !notPlace.test(part),
  );
}
/**
 * The whole row an address belongs to: a list may mark only the address line. The outermost box around it
 * that holds no other address, no field and no heading of the list.
 */
function wholeRow(row: HTMLElement, rows: readonly HTMLElement[]) {
  let box = row;
  for (let up = row.parentElement; up; up = up.parentElement) {
    const around = up;
    if (
      around.matches(
        `body,main,html,form,ul,ol,[role=list],[role=listbox],[role=radiogroup],${sheets}`,
      ) ||
      around.querySelector(
        "header,nav,input:not([type=radio],[type=checkbox])",
      ) ||
      rows.some(
        (other) =>
          around.contains(other) &&
          !row.contains(other) &&
          !other.contains(row),
      ) ||
      showsOtherPin(around) ||
      [...around.querySelectorAll<HTMLElement>("*")].some(seenHeading)
    )
      break;
    box = around;
  }
  return box;
}

/** Instamart's address has no marker of its own; it sits on the account icon's line. */
function instamartAddress(icon: Element | null | undefined) {
  const line = icon?.getBoundingClientRect();
  let inner = icon;
  for (let i = 0; line && inner && i < 4; i++) {
    const row: Element | null = inner.parentElement;
    if (!row || row.matches("body,main")) break;
    const beside = Array.from(row.children).filter((el): el is HTMLElement => {
      const box = el.getBoundingClientRect();
      return (
        el !== inner &&
        /\p{L}/u.test(label(el as HTMLElement)) &&
        box.top < line.top + line.height &&
        box.top + box.height > line.top
      );
    });
    if (beside.length) {
      // A cart, sign-in or app button there is not an address, and must not be pressed.
      const address = beside.filter(
        (el) =>
          !el.matches("button,a,input,[role=button]") &&
          !el.querySelector("button,a,input,[role=button]"),
      );
      return address.length === 1 &&
        label(address[0] as HTMLElement).length < 200
        ? address[0]
        : undefined;
    }
    inner = row;
  }
}
/** Read from the page itself, because the sheet covers the header. */
function headerLines() {
  const lines = (node: Node): string[] =>
    node.nodeType === 3
      ? (node.textContent ?? "").split("\n")
      : Array.from(node.childNodes).flatMap(lines);
  const address = instamartAddress(
    document.querySelector('[data-testid="user-account-icon"]'),
  );
  return address ? lines(address) : [];
}
/** One fingerprint per address line, so the text never leaves the page; none until the header settles. */
function headerParts() {
  const lines = headerLines();
  if (unsettled.test(lines.join(" "))) return [];
  const { city } = chosenPlace();
  return lines
    .filter((line) => {
      const part = sameCity(words(line));
      return (
        part !== sameCity(city) &&
        !region.test(part) &&
        (!stateName(part) || alsoCity.test(part))
      );
    })
    .map((line) =>
      // A delivery time changes without the address changing.
      line
        .toLowerCase()
        .replace(/\d+/g, " ")
        .replace(/\bmin(?:s|utes?)?\b|\s+/g, ""),
    )
    .filter((line) => /\p{L}/u.test(line))
    .slice(0, 12)
    .map(fingerprint);
}
function shareButtons() {
  const share = visible(
    'button,[role=button],[data-testid="set-gps-button"]',
  ).filter(
    (el) =>
      /^(?:share(?: your)?|use (?:my )?current) location$/i.test(label(el)) &&
      !el.closest("a,form"),
  );
  return share.filter(
    (el) => !share.some((child) => child !== el && el.contains(child)),
  );
}
function fingerprint(text: string) {
  let hash = 0;
  for (const char of text) hash = (hash * 31 + (char.codePointAt(0) ?? 0)) | 0;
  return `${hash}`;
}
/** The header's fingerprints when "Share location" was first pressed; the app hands it back after a reload. */
const page = window as Window & {
  __thrifttoShared?: string;
  /** JioMart's advert was closed on this page. A page loaded again has its own. */
  __thrifttoAdvert?: boolean;
};
function sharedHeader() {
  return page.__thrifttoShared ?? target.shared;
}
/** The store took the shared point but calls the place something else: usable, not confirmed. */
// "0" means no settled address at the press: nothing to compare, so only a name match finishes.
function movedAfterShare() {
  const from = sharedHeader();
  const now = headerParts();
  return (
    from !== undefined &&
    from !== "0" &&
    now.length > 0 &&
    !from.split(".").some((part) => now.includes(part)) &&
    !/\b(?:location|deliver here|near you|sorry|oops|not there yet)\b/i.test(
      headerLines().join(" "),
    )
  );
}

/** Controls known only by their words, each with the element that has them. Around it may be anything. */
const guessed = new WeakMap<HTMLElement, HTMLElement>();

function deliveryChips(selector: string) {
  let chips = visible(selector);
  if (target.provider === "zepto") {
    const addresses = chips.filter((el) =>
      el.matches('[data-testid="user-address"]'),
    );
    if (addresses.length) return addresses;
  }
  if (target.provider === "instamart" && !chips.length) {
    const address = instamartAddress(
      visible('[data-testid="user-account-icon"]')[0],
    );
    return address ? [address] : [];
  }
  if (
    !["amazon-now", "flipkart-minutes", "bigbasket", "zepto"].includes(
      target.provider,
    )
  )
    return chips;
  const guess = !chips.length;
  if (guess) {
    const candidates = Array.from(
      document.querySelectorAll<HTMLElement>(
        "header,[role=banner],button,[role=button],[aria-label],span,p,div,a:not([href])",
      ),
    ).slice(0, 350);
    chips = candidates.filter((el) => {
      if (
        el.closest(
          "form,footer,article,[role=dialog],[hidden],[aria-hidden=true],[inert],[disabled]",
        )
      )
        return false;
      // The header of a part of the page, such as a product's, is not the page's.
      if (el.closest("header,[role=banner]")?.closest("main,section,article"))
        return false;
      // On a page the store moved on to, only its header speaks of where it delivers.
      if (target.moved && !el.closest("header,[role=banner]")) return false;
      const box = el.getBoundingClientRect();
      if (
        !box.width ||
        !box.height ||
        box.top < 0 ||
        box.top > 230 ||
        box.height > 150
      )
        return false;
      const text = label(el);
      if (
        text.length > 150 ||
        !(
          /^(?:deliver(?:y|ing)? to\b|delivery in\b|select (?:a |your )?(?:location|address)\b|change location\b)/i.test(
            text,
          ) ||
          (target.provider === "flipkart-minutes" &&
            // A number alone is a place only in the page's own header: a product code looks the same.
            ((!target.moved &&
              /^(?:pin\s*code\s*:?\s*)?\d{6}$/i.test(text) &&
              el.closest("header,[role=banner]")) ||
              (el.matches("a:not([href])") &&
                el.querySelector("svg") &&
                (/\b\d{1,3}\s*min(?:s|utes)?\b/i.test(text)
                  ? mentionsArea(el) || (otherPlace(el) && addressLine(el))
                  : el.onclick && mentionsArea(el)))))
        )
      )
        return false;
      return el.contains(
        document.elementFromPoint(
          box.left + box.width / 2,
          box.top + box.height / 2,
        ),
      );
    });
  }
  const withPin = chips.filter((el) => /\b\d{6}\b/.test(label(el)));
  // One without a PIN that names another place stays beside it: then neither proves ours.
  if (withPin.length)
    chips = chips.filter(
      (el) =>
        withPin.includes(el) ||
        (namesElsewhere(el) &&
          !withPin.some((other) => other.contains(el) || el.contains(other))),
    );
  const leaf = chips.filter(
    (el) => !chips.some((other) => other !== el && el.contains(other)),
  );
  return [
    ...new Set(
      leaf.map((el) => {
        const parent = el.parentElement;
        if (
          parent &&
          !parent.matches("body,main,form,article") &&
          !/\b\d{6}\b/.test(label(el)) &&
          /^(delivery in|deliver(?:y|ing)? to)/i.test(label(el)) &&
          label(parent).length < 150 &&
          parent.getBoundingClientRect().height < 150
        ) {
          if (guess) guessed.set(parent, el);
          return parent;
        }
        // Minutes' bar is one link with all of it inside.
        if (guess && !el.matches("a")) guessed.set(el, el);
        return el;
      }),
    ),
  ];
}

const signInRoute = /\/(?:log-?in|sign-?in|sign-?up|register|auth)(?:\/|$)/i;
const guestCue = /log ?in to (?:see|view) (?:your )?saved address/i;
const headerOf = (provider: Provider) =>
  `${headers[provider]},[data-testid="location-selector"],header [aria-label="Delivery location"]`;

/** The other place that the header surely shows, by the set-up's own rule, or "" where it shows the user's PIN, or the area with no other place beside it. It never leaves the page. */
function headerPlace() {
  // Pages opened for no area have none to compare with.
  if (typeof target === "undefined") return;
  let chips = deliveryChips(headerOf(target.provider));
  if (target.provider === "flipkart-minutes" && chips.length !== 1) {
    // The line that the user's yes was asked about. Here it only takes prices back.
    const line = minutesLine();
    if (line) chips = [line];
  }
  const [chip, second] =
    !chips.length && target.provider === "blinkit" && bodyMarked()
      ? // Under its open window the header still says where the prices behind it are for.
        [...document.querySelectorAll<HTMLElement>(headers.blinkit)].filter(
          (el) => !el.closest("[hidden]") && el.getBoundingClientRect().width,
        )
      : chips;
  if (!chip || second) return;
  const place = placeOf(
    target.provider,
    parseHeader(wholeHeader(chip)),
    target,
  );
  const shown = shownPlace(chip);
  const has = (text: string) =>
    !!text &&
    shown
      .join("")
      .replaceAll(" ", "")
      .includes(words(text).replaceAll(" ", ""));
  if (place.says === "other" && place.sure)
    return !has(place.shown)
      ? undefined
      : place.shown === target.yes
        ? ""
        : place.shown;
  if (has(target.pin)) return "";
  const { area, city } = chosenPlace();
  // Typed without a city, any city of the PIN's state raises a doubt, and only that.
  const doubt = place.says === "other" && (!!city || /\d/.test(place.shown));
  return !doubt && shown.includes(area) && !anotherUnit(shown) ? "" : undefined;
}
setUp.knowsHeader = () => {
  try {
    return headerPlace() !== undefined;
  } catch {
    // As in lookAway(): an unreadable header proves nothing.
    return false;
  }
};
/** A store may draw its default place before the user's, so one look decides nothing. */
export const SURE_MS = 2_000;
let look = { place: "", since: 0, seen: 0 };
/** For how long the looks have found the same other place. Once found, only the user's own PIN or area in the header ends it: the city alone doesn't. */
export function lookAway() {
  let place: string | undefined;
  try {
    place = headerPlace();
  } catch {
    // An unreadable header proves nothing, and must not cost the page's answer.
  }
  const now = Date.now();
  if (place !== undefined)
    look =
      place === look.place
        ? { ...look, seen: now }
        : { place, since: now, seen: now };
  return look.place ? look.seen - look.since : undefined;
}

/** Nor does a suggestion or saved row say these: they lead elsewhere. */
const leadsOff =
  /\b(?:log ?in|sign ?in|sign ?up|cart|account|profile|search|allow|join|continue|offers?|pass)\b/i;
/** A box that signs in, orders or agrees to something: nothing in it is pressed, however plain it looks. */
const binds = (box: Element) =>
  !!box.querySelector("input,form,select,textarea") ||
  /\b(?:agree|agreeing|accept|accepting|consent|terms|policy|order|check ?out|purchase|buy|pay|payment|log ?in|sign ?in|sign ?up|mobile number|phone number|otp)\b/i.test(
    saying(box, target.locality),
  );
/**
 * A window that puts terms to the user, or may: in doubt it does. In an address row "T C" can be a street, so
 * only a window is asked for these words.
 */
const asksTerms = (box: Element) =>
  binds(box) ||
  /\b(?:agreed|agreements?|acceptance|acknowledg\w*|policies|privacy|signing up|conditions?|t ?(?:and |n ?)?c ?s?|by (?:proceeding|continuing|clicking|tapping|using))\b/.test(
    saying(box, target.locality),
  );
/**
 * The window around a control: the outermost box that is marked as one or fixed over the page. Without such a box
 * it is all around the control that holds no part of the page itself.
 */
function windowAround(control: HTMLElement) {
  let sheet: HTMLElement | undefined;
  let box = control;
  let page = false;
  for (
    let up = control.parentElement;
    up && !up.matches("body") && !up.querySelector(headers[target.provider]);
    up = up.parentElement
  ) {
    if (
      up.matches(sheets) ||
      (typeof getComputedStyle === "function" &&
        getComputedStyle(up).position === "fixed")
    )
      sheet = up;
    const parts = "header,footer,nav,main";
    page ||= up.matches(parts) || !!up.querySelector(parts);
    if (!page) box = up;
  }
  return sheet ?? box;
}

/** What stands on JioMart's advert for its app beside its cross (seen 23 Dec 2026). */
const advertSays =
  /^(?:continue on web|get the app|download (?:the )?app(?: now)?)$/i;
/** Its last line. Whether it is a link isn't known; it is never pressed. */
const advertLine = /^sign in for saved addresses and faster checkout$/i;
/** What a control shows and what it is called, each on its own. */
const saysEach = (el: HTMLElement) =>
  [
    // biome-ignore lint/performance/useDomNodeTextContent: only what it shows.
    el.innerText?.trim() ?? "",
    el.getAttribute("aria-label")?.trim() ?? "",
  ].filter(Boolean);
/** The cross itself, not something around it that holds more, nor a part of another control. */
const onlyCross = (cross: HTMLElement) =>
  !cross.parentElement?.closest(
    "form,a,label,button,[role=button],[role=link]",
  ) &&
  !cross.querySelector("a,button,input,[role=button],[role=link]") &&
  saysEach(cross).every((words) => /^(?:close|[x×✕✖])$/i.test(words));
/** For the development log: whether that line is a link, a button or only text. */
function lineKind(advert: Element) {
  const line = standing("*").filter(
    (el) =>
      advert.contains(el) &&
      saysEach(el).some((words) => advertLine.test(words)),
  );
  if (!line.length) return "";
  const is = (selector: string) => line.some((el) => el.closest(selector));
  return ` line-${is("a,[role=link]") ? "link" : is("button,[role=button]") ? "button" : "text"}`;
}
const placeQuestion =
  /^(?:select manually|(?:use|share|confirm|enable|select|choose|change) (?:my |your )?(?:current |delivery )?location)$/i;
/** What else stands on it, by kind and number, or "" for the advert as we know it. */
function besideAdvert(cross: HTMLElement, advert: Element) {
  // Also what is scrolled out of sight.
  const inside = (selector: string) =>
    standing(selector).filter((el) => advert.contains(el));
  const ticks =
    "input[type=checkbox],input[type=radio],[role=checkbox],[role=radio],[role=switch]";
  const others = (selector: string) =>
    inside(selector).filter((el) => {
      const says = saysEach(el);
      return (
        el !== cross &&
        !(
          says.length &&
          says.every(
            (words) => advertSays.test(words) || advertLine.test(words),
          )
        )
      );
    }).length;
  return Object.entries({
    button:
      others("button,[role=button],input[type=submit],input[type=button]") +
      inside("div,span,p").filter(
        (el) =>
          !el.closest("button,[role=button]") && placeQuestion.test(label(el)),
      ).length,
    link: others("a,[role=link]"),
    box: others(ticks),
    field: inside(
      "input,select,textarea,iframe,[contenteditable],[role=textbox]",
    ).filter((el) => !el.matches(`${ticks},[type=submit],[type=button]`))
      .length,
  })
    .filter(([, count]) => count)
    .map(([kind, count]) => ` ${kind}${Math.min(9, count)}`)
    .join("");
}
let advertLooks = 0;
/**
 * Closes that advert by its own cross, once on each page. Tells what became of it, and whether to look again soon: it
 * needs a moment to come and to go, five looks for each. An advert that is left is the user's.
 */
export function closeAdvert(press: (cross: HTMLElement) => unknown): {
  became?: string;
  again?: boolean;
} {
  if (typeof target === "undefined" || target.provider !== "jiomart") return {};
  const cross = visible("button.AppDownloadSheet__closeBtn")[0];
  if (page.__thrifttoAdvert) {
    if ((cross || covered()) && advertLooks++ < 5) return { again: true };
    return cross ? { became: "advert-left" } : {};
  }
  if (!cross) return {};
  // The cross stands above the sheet, so it may lie outside its box.
  const advert = [windowAround(cross), ...standing(sheets)].find((box) =>
    /\bget the jiomart app\b/.test(saying(box)),
  );
  if (!advert) return {};
  const beside = besideAdvert(cross, advert);
  if (beside || !onlyCross(cross)) return { became: `advert-left${beside}` };
  if (!pressable(cross, advert)) return { again: advertLooks++ < 5 };
  page.__thrifttoAdvert = true;
  advertLooks = 0;
  const became = `advert-closed${lineKind(advert)}`;
  press(cross);
  return { became, again: true };
}

/**
 * The user's yes: thriftto may answer these two location questions itself. One switch for each store.
 */
const permissionPress: Partial<Record<Provider, boolean>> = {
  bigbasket: true,
  instamart: true,
};
/** Whether the chosen point stands in for the phone's position on this page. */
const ownPoint = () =>
  typeof navigator !== "undefined" &&
  (
    navigator.geolocation?.getCurrentPosition as
      | { thrifttoPoint?: boolean }
      | undefined
  )?.thrifttoPoint === true;
/** Only right after the user set a place, once, and never on "Done" or a look. */
const permitted = () =>
  (target.permit ?? !!permissionPress[target.provider]) &&
  !!target.placed &&
  !target.check &&
  !!target.hasPoint &&
  sharedHeader() === undefined &&
  // Without our stand-in a store would get the phone's own position.
  ownPoint();

/** A tick box, a choice or a switch. */
const boxes =
  "input[type=checkbox],input[type=radio],[role=checkbox],[role=radio],[role=switch]";

/** Instamart says it to a guest only. */
const guestLine = "login to see your saved addresses";
/** All that each store's location window says, its buttons included. Anything more, and the user taps. */
const placeQuestions: Partial<Record<Provider, string[]>> = {
  bigbasket: [
    "allow bigbasket to detect the current location of this device",
    "for quick browsing and checkout experience",
    "block",
    "allow",
    "close",
  ],
  instamart: [
    "share location to find the closest instamart store",
    "search for an area or address",
    guestLine,
    "share location",
    "or",
    "close",
  ],
};
/** The window around a store's question: the outermost one, as words around the question belong to it. */
function placeWindow(control: Element) {
  const dialogs = "[role=alertdialog],[role=dialog],[aria-modal=true]";
  let box = control.closest(dialogs);
  for (
    let outer = box;
    outer;
    outer = outer.parentElement?.closest(dialogs) ?? null
  )
    box = outer;
  return box;
}
/** What an element says, its hidden words included, without the elements in `skip`. */
function texts(node: Node, skip: Node[] = []): string[] {
  if (skip.includes(node)) return [];
  if (node.nodeType === 3) return [node.textContent ?? ""];
  const el = node as Element;
  if (el.matches?.("[hidden],svg,style,script")) return [];
  return [
    // Words a window shows or reads out without a text of their own count as well.
    ...["aria-label", "alt", "title", "placeholder", "value"].map(
      (name) => el.getAttribute?.(name) ?? "",
    ),
    ...Array.from(el.childNodes).flatMap((child) => texts(child, skip)),
  ];
}
/** As the eye reads it: no accents, no letters in another width, nothing without a width. */
const clean = (text: string) =>
  text
    .normalize("NFKD")
    .replace(/[\p{M}\p{Cf}]/gu, "")
    .trim();
/** Its words, joined ones apart: "TermsOfUse" is three. */
const apart = (text: string) =>
  words(clean(text).replace(/(\p{Ll})(\p{Lu})/gu, "$1 $2"));
/** Signs no address has, and letters this script can't judge. */
const oddSigns = /[₹%!?]|(?!\p{Script=Latin})\p{L}/u;
/**
 * Words that ask, offer, bind or speak to the user, most by how they begin. A street that begins like one only
 * leaves the tap to the user. Known limit: a line shaped fully like an address with a word nobody listed here
 * still counts as an address.
 */
const notAnAddress =
  /\b(?:term(?!inal)|t and cs?\b|tncs?\b|tcs\b|condition|polic(?:y|ies)|privacy|agree|accept|consent|notif|alert|updat|subscri|offer|allow|log ?in\b|sign ?in\b|sign ?up\b|order|reorder|preorder|place ?order|pay|prepay|autopay|paid|prepaid|upi\b|gpay|phone ?pe\b|net ?banking|cash|cod\b|emi\b|credit|debit|cards?\b|wallet|fees?\b|charg|costs?\b|prices?\b|amount|bill(?:s|ed|ing)?\b|refund|rs\d*\b|rupee|inr\d*\b|dues?\b|buy|purchas|check ?out|carts?\b|whatsapp|messag|sms\b|otp\b|confirm|verif|continu|proceed|click|tap(?:s|ped|ping)?\b|add(?:s|ed|ing)?\b|edit|delet|remov|shar(?:e[sd]?|ing)\b|your?\b|we\b|our\b)/;
/**
 * An entry of the user's own address list, or several: each has a number, a PIN or a state, and three parts or
 * more between commas. It is read here only: nothing of it is kept, sent or named in a log.
 */
function savedEntry(node: Node): boolean {
  const said = texts(node).map(clean).filter(Boolean);
  if (
    said.some((text) => {
      const plain = text.replaceAll("&", " and ");
      return (
        oddSigns.test(text) ||
        [words(plain), apart(plain)].some((words) => notAnAddress.test(words))
      );
    })
  )
    return false;
  const parts = Array.from(node.childNodes).filter((child) =>
    texts(child).some(clean),
  );
  // Every part counts, so nothing hides beside an address.
  if (parts.length > 1 || (parts[0] && said.length > 1)) {
    const entries = parts.filter(savedEntry);
    return (
      entries.length > 0 &&
      parts.every(
        (part) =>
          entries.includes(part) ||
          /^(?:home|work|office|other)$/.test(words(texts(part).join(" "))),
      ) &&
      // Words of the entry itself that are only read out stop it, too.
      said.length === parts.flatMap((part) => texts(part)).filter(clean).length
    );
  }
  if (parts[0]?.nodeType === 1) return savedEntry(parts[0]);
  const text = said[0] ?? "";
  return (
    said.length === 1 &&
    /\d/.test(text) &&
    text.length < 200 &&
    text.split(",").length > 2 &&
    (/\b[1-9]\d{5}\b/.test(text) ||
      text.split(",").some((part) => !!stateName(words(part))))
  );
}
/** At Instamart "Saved addresses" and all that follows it in its block, if that is only addresses. None is ever pressed. */
function savedList(box: Element): Element[] {
  if (target.provider !== "instamart") return [];
  const heads = [...box.querySelectorAll("*")].filter(
    (el) =>
      !el.childElementCount &&
      words(el.textContent ?? "") === "saved addresses",
  );
  let head: Element | null = heads[0] ?? null;
  if (heads.length !== 1 || !head) return [];
  while (head && head !== box && !head.nextElementSibling)
    head = head.parentElement;
  if (
    !head ||
    head === box ||
    words(texts(head).join(" ")) !== "saved addresses"
  )
    return [];
  const list: Element[] = [head];
  for (let el = head.nextElementSibling; el; el = el.nextElementSibling)
    list.push(el);
  // A bare line or gap is no entry, and nothing to stop for. A drawing, a button or a field could say something.
  const gap = (el: Element) =>
    el.matches("hr,div:empty") &&
    [...el.attributes].every(({ name }) => /^(?:class|style)$/.test(name));
  const entries = list.slice(1).filter((el) => !gap(el));
  return entries.length && entries.every(savedEntry) ? list : [];
}
/** What a window says besides the `known` words and the user's own address list. */
function otherWords(box: Element, known: string[]) {
  let rest = ` ${texts(box, savedList(box)).map(words).filter(Boolean).join(" ")} `;
  for (const part of known)
    while (rest.includes(` ${part} `)) rest = rest.replace(` ${part} `, " ");
  return rest.trim();
}
/** A row, a link, another button or a click handler around this one gets its click, too. Real links and labels are refused elsewhere. */
function wrapped(control: Element, box: Element) {
  const around =
    "[onclick],button,li,tr,[role=button],[role=link],[role=listitem],[role=option],[role=row],[role=menuitem]";
  const button = control.closest("button,[role=button]");
  const own = words(control.textContent ?? "");
  // The words of a button may have a mark of their own in it: that is one button.
  const whole =
    button &&
    texts(button).every((text) => !words(text) || words(text) === own);
  const outer = (whole ? button : control).parentElement?.closest(around);
  return !!outer && outer !== box && box.contains(outer);
}
/** Instamart's window as a guest sees it: there is no address of the user's own to touch. */
function guestWindow(control: Element) {
  const box = placeWindow(control);
  return (
    !!box &&
    !savedList(box).length &&
    texts(box).some((text) => words(text) === guestLine)
  );
}
/** Instamart's step for the point just shared: a window without a label or a row of an address list, and no such list on the page. */
function sharedStep(button: HTMLElement) {
  const box = placeWindow(button) ?? sheetAround(button);
  const says = (root: Element) =>
    ` ${texts(root).map(apart).filter(Boolean).join(" ")} `;
  return (
    !!box &&
    !wrapped(button, box) &&
    !/ (?:home|work|office|others?) /.test(says(box)) &&
    !/ saved address/.test(
      says(document.body).replaceAll(` ${guestLine} `, " "),
    )
  );
}
/** The texts of an element, each whole: an area is not the longer address that ends with it. */
const wholeTexts = (el: Element) =>
  `|${texts(el).map(words).filter(Boolean).join("|")}|`;
/** Other words for the user's own list. For JioMart only: a heading of Zepto's stands over results, too. */
const jiomartOwnHeading =
  /^(?:your|my|saved|recent|recently used|delivery) (?:saved )?(?:address(?:es)?|places?)$|^recently used$/;
/** The same with the parts between commas, without PINs, distances and what a list says of a row, as "Selected". */
const placeTexts = (el: Element, skip: Node[] = []) =>
  `|${texts(el, skip)
    .map((text) =>
      text
        .replace(
          /\b(?:\d{6}|\d+(?:\.\d+)?\s*(?:k?ms?|(?:kilo)?met(?:er|re)s?|mins?|minutes?)(?:\s+away)?|selected|default|last used|deliver to)\b/gi,
          "",
        )
        .split(/[\n,⌄|•·]/)
        .map((part) => cityName(words(part)))
        // A number and its unit may stand in two elements.
        .filter(
          (part) =>
            part &&
            !/^(?:[\d ]+|k?ms?|(?:kilo)?met(?:er|re)s?|away)$/.test(part),
        )
        .join(),
    )
    .filter(Boolean)
    .join("|")}|`;
/** More than our area, its sector and its city: a street or a flat before the city. */
function namesStreet(parts: string[]) {
  const { area, within, city } = chosenPlace();
  return (
    parts
      .filter((part) => part && part !== area && !within.includes(part))
      .indexOf(cityName(city)) > 0
  );
}
/**
 * The row's place, from the text with our area up to our city, stood there `before`, whatever stands around it now.
 * Words that weren't there before are no part of it, and an address with a street is known without the name over it.
 * Behind a comma our area is no row's name: "Flat 3, Sector 5, ..." is another address than the result.
 */
function stoodThere(row: HTMLElement, before: string) {
  const { area, city } = chosenPlace();
  const parts = placeTexts(row).split(/(?=\|)/);
  const named = parts.findIndex((text) =>
    text.slice(1).split(",").includes(area),
  );
  const line = parts.slice(Math.max(named, 0)).join("");
  const place =
    (city &&
      new RegExp(
        `^(?:.*?[|,]${area}(?=[|,]))?.*?[|,]${cityName(city)}(?=[|,])`,
        "u",
      ).exec(line)?.[0]) ||
    line.slice(0, -1);
  const all = place.slice(1).split(/[|,]/);
  const known = before
    .split(/[|,]/)
    .filter(Boolean)
    .sort((a, b) => b.length - a.length);
  // Of each part only what stood there: "nearest 12 fifth main" is "12 fifth main", and "nearest" alone is nothing.
  // Our own area, sector and city are never such a word: "DLF Phase 1, Sector 26" is not the "DLF Phase 1" that stood there.
  const ours = [area, ...chosenPlace().within, cityName(city)];
  const kept = all.flatMap((part) =>
    ours.includes(part)
      ? part
      : (known.find((old) => ` ${part} `.includes(` ${old} `)) ?? []),
  );
  const address = kept[0] === area ? kept.slice(1) : kept;
  return [
    all,
    ...(kept[0] === all[0] ? [kept] : []),
    ...(namesStreet(address) ? [address] : []),
  ].some((list) =>
    // One line may be drawn as two, and two as one.
    new RegExp(`\\|${list.join("[|,]")}[|,]`, "u").test(before),
  );
}
/**
 * A row of the user's own, not a search result: it has an address label, comes after a "Saved addresses" heading
 * or stood there before anything was typed (`before`). A result that looks like one is the user's to tap.
 */
function ownRow(
  row: HTMLElement,
  rows: readonly HTMLElement[],
  before: string,
) {
  const all = [...document.querySelectorAll("*")];
  const heading = all.findIndex(
    (el) =>
      !el.matches("script,style") &&
      [...el.childNodes].some((node) => {
        const text = node.nodeType === 3 ? words(node.textContent ?? "") : "";
        return (
          (/\bsaved address/.test(text) && text !== guestLine) ||
          (target.provider === "jiomart" && jiomartOwnHeading.test(text))
        );
      }),
  );
  // JioMart's own list of results is none of the user's, wherever the heading stands around it.
  const results = row.closest(".AddressListModal__search-results");
  return (
    (heading >= 0 &&
      all.indexOf(row) >= heading &&
      (!results || results.contains(all[heading] ?? null))) ||
    before.includes(wholeTexts(row)) ||
    texts(wholeRow(row, rows)).some((text) =>
      text
        .split(/[\n,⌄|•·:]/)
        .some((part, at) =>
          (at
            ? /^(?:home|work|office|others?)$/
            : /^(?:home|work|office|others?)\b/
          ).test(apart(part)),
        ),
    )
  );
}
/**
 * A marked row at Instamart or Zepto that can be our result: it begins with our area's name, how far away it is aside,
 * and not with a name the user gave it. No heading over places of their own stands before it.
 */
function resultRow(row: HTMLElement, rows: readonly HTMLElement[]) {
  const whole = wholeRow(row, rows);
  const box = placeWindow(row) ?? row.closest(zeptoPicker) ?? document.body;
  const all = [...box.querySelectorAll("*")];
  return (
    // As its elements hold it or as it is drawn: the typed letters may be marked in the name.
    [shownPlace(whole), drawnPlace(whole)].some(
      (parts) =>
        partsBare(whole, parts).find(
          (part) => !/^\d+(?: \d+)? k?m$/.test(part),
        ) === chosenPlace().area,
    ) &&
    !all
      .slice(0, all.indexOf(row))
      .some((el) =>
        [el, ...el.childNodes].some(
          (node) =>
            (node === el || node.nodeType === 3) &&
            /^(?:saved|recently used|address book|(?:all )?(?:(?:your|my|saved|recent|recently used|delivery) )*addresses|(?:your|my|saved|recent|recently used) (?:saved )?(?:address|places?))(?: \d+)?$/.test(
              words(node.textContent ?? ""),
            ),
        ),
      )
  );
}
/**
 * BigBasket's results begin with the typed PIN and end in "India", as all that were seen. Anything else in its window,
 * and what `stood` there before we typed, may be an address of the user's own.
 */
function basketResult(
  row: HTMLElement,
  rows: readonly HTMLElement[],
  stood: Set<string>,
) {
  const parts = shownPlace(row);
  return (
    parts[0]?.split(" ")[0] === target.pin &&
    parts.at(-1) === "india" &&
    !stood.has(words(row.textContent ?? "")) &&
    !ownRow(row, rows, "")
  );
}
/** The heading of the address list stands there, and nothing under it yet. */
function listLoading(control: Element) {
  const box = placeWindow(control);
  return (
    !!box &&
    /^saved addresses(?: loading| please wait)?$/.test(
      otherWords(box, placeQuestions.instamart ?? []),
    )
  );
}
function onlyAsksForPlace(control: Element, known: string[]) {
  const box = placeWindow(control);
  // What a frame says can't be read.
  return (
    !!box &&
    !box.querySelector(`${boxes},iframe`) &&
    !(target.provider === "instamart" && wrapped(control, box)) &&
    !otherWords(box, known)
  );
}

/** For the development log only: the rule that left "Share location" to the user, never the window's words. */
function whyNoShare(): ShareRule | undefined {
  const [share, second] = shareButtons();
  if (!share) return;
  if (stopSign()) return "check or refusal";
  if (sharedHeader() !== undefined) return "pressed before";
  if (target.check) return "done or look";
  if (!target.hasPoint) return "no point";
  if (!target.placed) return "not just set";
  if (!ownPoint()) return "phone position";
  if (second) return "several buttons";
  if (words(label(share)) !== "share location") return "other button";
  const box = placeWindow(share);
  if (!box) return "no window";
  if (box.querySelector(boxes)) return "tick box";
  if (box.querySelector("iframe")) return "frame";
  if (wrapped(share, box)) return "in a row or link";
  const rest = otherWords(box, placeQuestions.instamart ?? []);
  if (/\b(?:terms|policy|agree|accept|consent)/.test(rest)) return "terms";
  if (/\bnotif/.test(rest)) return "notifications";
  if (/\b(?:order|pay|payment|buy|purchase|check ?out|cart)\b/.test(rest))
    return "order or pay";
  if (/\b(?:saved|home|work|office|(?:add|new) address)\b/.test(rest))
    return "saved addresses";
  if (rest) return "other text";
  return interruption() ? "covered" : "other rule";
}

/** A part of the place control that belongs to the place, not one with another purpose. */
function isPlacePart(control: HTMLElement, el: HTMLElement) {
  const part = (selector: string) => {
    const found = el.closest<HTMLElement>(selector);
    return found !== control && control.contains(found) ? found : null;
  };
  const button = part("button,[role=button]");
  return (
    !part("a[href],[role=link],input,select,textarea,form") &&
    ![refuses, leadsOff].some((words) =>
      words.test(`${label(button ?? el)} ${el.getAttribute("alt") ?? ""}`),
    ) &&
    (!button ||
      /\b\d{6}\b|^(?:deliver(?:y|ing)? (?:to|in)|(?:select|choose|set|change|enter|add|update|switch|edit) (?:your )?(?:delivery )?(?:location|address|pin ?code))\b/i.test(
        label(button),
      ) ||
      mentionsArea(button) ||
      shownPlace(button).some((part) => !!stateName(cityName(part))))
  );
}
/** The last line of the place control's text. */
function placeLine(control: HTMLElement) {
  return visible("*", control)
    .filter(
      (el) => !el.children.length && label(el) && isPlacePart(control, el),
    )
    .at(-1);
}
/**
 * What a finger touches on the store's place control: a click there reaches everything around it, but a
 * click on the control never reaches what lies inside. First its middle, then the `line` it had before.
 * Nothing if something covers it, and the control itself if a part with another purpose lies there.
 */
function underFinger(control: HTMLElement, line?: HTMLElement) {
  const box = control.getBoundingClientRect();
  const middle = document.elementFromPoint(
    box.left + box.width / 2,
    box.top + box.height / 2,
  );
  if (!middle || !control.contains(middle)) return;
  // The reader takes only words that nothing covers.
  const named = guessed.get(control);
  if (named) return named;
  // A drawing can't be clicked by a script, only what holds it.
  const el = (line ??
    middle.closest("svg")?.parentElement ??
    middle) as HTMLElement;
  return isPlacePart(control, el) ? el : control;
}

/** The innermost part at the middle of a row, never a drawing. */
function underMiddle(row: HTMLElement) {
  const box = row.getBoundingClientRect();
  const el = document.elementFromPoint(
    box.left + box.width / 2,
    box.top + box.height / 2,
  );
  const part = el?.closest("svg")?.parentElement ?? el;
  return part && row.contains(part) ? (part as HTMLElement) : undefined;
}

/** A check or a refusal on the page. It is read before anything is asked of the page or its sign-in. */
function stopSign() {
  // biome-ignore lint/performance/useDomNodeTextContent: only what the page shows.
  const priced = !!document.body?.innerText?.includes("\u20B9");
  if (
    // The badge of an unseen check, and what it holds, is none.
    [
      ...document.querySelectorAll(
        'iframe[src*="captcha" i],iframe[src*="challenge" i],[id*="captcha" i],form[action*="captcha" i]',
      ),
    ].some((el) => !el.closest(".grecaptcha-badge")) ||
    // A check drawn on the page wins over anything else there, even under a sheet.
    standing(
      '[class*="captcha" i]:not(html):not(body),[class*="turnstile" i]:not(html):not(body)',
    ).some(
      (el) =>
        !el.closest(".grecaptcha-badge") &&
        el.getBoundingClientRect().width > 0 &&
        el.getBoundingClientRect().height > 0,
    ) ||
    // A page marked so as a whole is a check where it shows nothing to buy.
    (!priced &&
      [document.documentElement, document.body].some((el) =>
        /captcha|turnstile/i.test(el?.getAttribute?.("class") ?? ""),
      ))
  )
    return "captcha";
  // A refusal on a sheet over the page is one, with prices behind it, too.
  const over = [...standing(sheets).filter(covers), ...pageLayers()].map((el) =>
    // biome-ignore lint/performance/useDomNodeTextContent: only what the sheet shows.
    ourWords(el.innerText ?? el.textContent ?? ""),
  );
  if (
    over.some(
      (text) =>
        CHECK_WORDS.test(text) ||
        HOLD_WORDS.test(text) ||
        (!priced && CHALLENGE_WORDS.test(text)),
    )
  )
    return "captcha";
  if (over.some((text) => REFUSAL_WORDS.test(text))) return "blocked";
  // A store's home page shows prices beside its place, where "denied" may be a product.
  const stop = stopWords(priced);
  if (stop) return stop;
  if (target.provider === "amazon-now") {
    // Amazon's own words, also beside prices: after a miss the app would go on to amazon.in.
    const page = label(document.body);
    if (
      /(?:enter|type) the characters (?:you see|shown|below)|not a robot|press (?:&|and) hold/i.test(
        page,
      )
    )
      return "captcha";
    if (/too many requests/i.test(page)) return "blocked";
    // In a sheet such a word is no product's, whatever prices stand behind it.
    const refused = visible(
      "[role=dialog],[role=alertdialog],[aria-modal=true],dialog[open]",
    ).some((el) => {
      const words = label(el);
      return (
        /access denied|forbidden|\bblocked\b/i.test(words) &&
        !/location/i.test(words)
      );
    });
    if (refused) return "blocked";
  }
  // biome-ignore lint/performance/useDomNodeTextContent: only what the page shows.
  const asked = priced ? "" : (document.body?.innerText ?? "");
  if (SIGN_IN_WORDS.test(asked)) return "login";
  if (TERMS_WORDS.test(asked)) return "manual";
}

/** A sheet over the page, a harmless one too: what lies under it proves no place. */
const covered = () =>
  pageLayers().some((layer) => !ownPage(layer)) ||
  standing(sheets).some(covers);

/** Stores whose header has to show the PIN, or the area and its city. */
const needsPin = () =>
  target.provider === "amazon-now" ||
  target.provider === "flipkart-minutes" ||
  target.provider === "jiomart" ||
  (target.provider === "bigbasket" && !!target.hasPoint);

/** Amazon Now's own page shows the address of an account, or may: only a guest's place is proven by its PIN. */
const accountMayBeSet = () =>
  amazonPlacePage(location.href) === "home" &&
  target.provider === "amazon-now" &&
  observeSession(document, target.provider, false, true) !== "guest";

/**
 * After the user's Done, or where only the user sets the place: the store's own header, whatever PIN or area it
 * names and whatever lies over the page. It proves nothing here, as the user is asked about it. Another place
 * anywhere in it comes first.
 */
function readable() {
  if (target.provider === "flipkart-minutes") return minutesHeader();
  const known = headerOf(target.provider);
  const over = `[hidden],[role=dialog],[aria-modal=true],dialog,${zeptoPicker}`;
  // An open sheet may mark the page behind it as hidden. The user still sees the header there, and the sheet's own
  // places are none.
  const seen = [
    ...document.querySelectorAll<HTMLElement>(known),
    ...deliveryChips(known),
  ].flatMap((el) =>
    el.closest(over) || !el.getBoundingClientRect().width
      ? []
      : [
          {
            el,
            says: placeOf(target.provider, parseHeader(wholeHeader(el)), target)
              .says,
          },
        ],
  );
  const own = seen.filter(({ el }) =>
    el.matches('[data-testid="user-address"]'),
  );
  const all = [...own, ...seen];
  return (
    all.find(({ says }) => says === "other") ??
    all.find(({ says }) => says === "place")
  )?.el;
}

/**
 * After the user's own pick: a slow look at the header while the store's page is open. It reads that and nothing
 * else: no press, no typing, no load. A header that proves the place for two looks running is told once.
 */
export function watch() {
  const page = window as Window & {
    __thrifttoWatch?: string;
    ReactNativeWebView?: { postMessage: (value: string) => void };
  };
  // A newer look ends this one.
  page.__thrifttoWatch = target.token;
  const post = (state: string) =>
    page.ReactNativeWebView?.postMessage(
      `thriftto-location:${target.token}:${state}`,
    );
  // Minutes' card counts as it stood at the last touch before the page changed: that was on "Confirm".
  if (target.provider === "flipkart-minutes")
    document.addEventListener(
      "pointerdown",
      () => {
        if (
          page.__thrifttoWatch !== target.token ||
          !minutesMapPage(location.href)
        )
          return;
        target.card = minutesConfirm()?.says ?? "";
        post(`card:${target.card}`);
      },
      true,
    );
  let proven = "";
  function look() {
    if (page.__thrifttoWatch !== target.token) return;
    let now = "";
    let bar: HTMLElement | undefined;
    if (
      location.origin === target.origin &&
      target.paths?.includes(location.pathname)
    ) {
      const stop = stopSign();
      if (stop) return post(stop);
      // A page of signing in, or anything over the page, proves nothing.
      const chips = signInRoute.test(location.pathname)
        ? []
        : deliveryChips(headerOf(target.provider));
      const chip = onlyChip(chips);
      // With a list or a sheet still open the place isn't chosen yet.
      const clear =
        !visible(`[role=dialog],[aria-modal=true],dialog[open],${zeptoPicker}`)
          .length &&
        !interruption() &&
        !covered();
      if (
        chip &&
        clear &&
        !accountMayBeSet() &&
        matches(chip, needsPin(), true) &&
        leads(chip) &&
        !namesElsewhere(chip)
      )
        now = label(chip);
      else if (clear) {
        bar = cardBar();
        now = bar ? label(bar) : "";
      }
    }
    if (now && now === proven) {
      if (!bar) return post("synced");
      post(`place:${wholeHeader(bar)}`);
      return post("mapped");
    }
    proven = now;
    setTimeout(look, 1000);
  }
  setTimeout(look, 1000);
}
/** For the development log: dialogs, and anything else that lies fixed over the page. */
const layers = () =>
  visible("body *").filter(
    (el) =>
      el.matches("dialog,[role=dialog],[aria-modal=true]") ||
      (typeof getComputedStyle === "function" &&
        getComputedStyle(el).position === "fixed"),
  );

export function sync() {
  const guestPin =
    target.provider === "amazon-now" && amazonPlacePage(target.url) === "front";
  const saved =
    target.provider === "amazon-now" || target.provider === "flipkart-minutes";
  const minutes = target.provider === "flipkart-minutes";
  /** Minutes' window of a signed-in user, where the place is searched. */
  let searches = false;
  /** Minutes: for how many looks running the header has said what the confirmed card said. */
  let fits = 0;
  /** What the page said before we typed. */
  let stood = new Set<string>();
  const header = headerOf(target.provider);
  let opened = false;
  /** JioMart's question for a place was answered. Our own press on the header can open it, too. */
  let answered = false;
  let before: HTMLElement[] | undefined;
  let pressedInner = false;
  let dismissed = false;
  let retried = false;
  let typed = false;
  let query = "";
  let applied = false;
  let pinShown = false;
  let selected = false;
  let confirmed = false;
  // One press per sync: after a reload the sheet is not opened or answered again.
  let detected =
    target.provider === "instamart" &&
    !target.check &&
    sharedHeader() !== undefined;
  let allowed = false;
  let headerWaits = 0;
  let signIns = 0;
  /** The header, as last seen, names another place. */
  let elsewhere = false;
  /** What the place control showed when it was first pressed, and whether that had changed at the second try. */
  let shownAtPress = "";
  let lineAtPress: HTMLElement | undefined;
  let changed = false;
  /** Zepto: what its header showed in the look before, in how many looks since it hasn't changed, and how many the first press has waited. */
  let shownBefore = "";
  let still = 0;
  let heldBack = 0;
  /** The look in which Blinkit's own question was answered with "Select manually". */
  let asked = 0;
  /** In how many looks in a row the header has shown our place. */
  let held = 0;
  /** BigBasket: in how many it has shown our PIN with another block or sector. */
  let apart = 0;
  /** Zepto: the parts of our address in the window whose button was pressed. */
  let mapped: string[] | undefined;
  /** Instamart: what stood around the search field before thriftto typed. Zepto and Blinkit: what stood on the page. */
  let beforeTyping = "";
  let placesBefore = "";
  /** Blinkit: its list held places before thriftto typed: a signed-in user's own have loaded. */
  let ownListed = false;
  /** A placeholder of a list that still loads has no words. */
  const namesPlace = (row: HTMLElement) => shownPlace(row).length > 1;
  /** Blinkit: for how many looks that list was waited for. */
  let ownWaits = 0;
  /** Blinkit shows an account control, and it doesn't say "Login". It may be only an icon, for a guest too. */
  const maybeSignedIn = () =>
    target.provider === "blinkit" &&
    !!document.querySelector('[class*="ProfileButton__"]') &&
    observeSession(
      document,
      "blinkit",
      false,
      true,
      blinkitWindow()?.parentElement?.closest("[aria-hidden=true]"),
    ) !== "guest";
  /** Blinkit's own mark for the user's saved places. They are only looked at, never pressed. */
  const ownPlaces = '[class*="AddressListItem__"]';
  const listsOwn = () =>
    target.provider === "blinkit" && visible(ownPlaces).some(namesPlace);
  /** Instamart: "Share location" was pressed on this page for a guest. */
  let guestShare = false;
  /** Instamart: something of the page stands there, so what it lacks is judged. */
  let drawn = false;
  let blankWaits = 0;
  let stable: HTMLElement | undefined;
  /** Minutes: how many looks in a row have found the same "Confirm" again. */
  let agreed = 0;
  let shown: HTMLElement | undefined;
  /** Minutes: a line named our place that may not be the header. */
  let doubted = false;
  let interrupted = false;
  // amazon.in after Now's home had no place control: nothing is touched before it says who is there.
  let unread = !!target.askAccount;
  /** A signed-in user may have set the place there themselves, so it is only read. */
  let theirs = false;
  /** What the header said in the look before. */
  let saidBefore = "";
  const nowHome = amazonPlacePage(target.url) === "home";
  document.addEventListener(
    "pointerdown",
    () => {
      interrupted = true;
      // The page may move on before our next look.
      if (minutes) post("yours");
    },
    { once: true, capture: true },
  );
  let ticks = 0;
  let toldHeader = "";
  let previous = "";
  function post(state: string) {
    if (target.say) return target.say(state);
    (
      window as Window & {
        ReactNativeWebView?: { postMessage: (value: string) => void };
      }
    ).ReactNativeWebView?.postMessage(
      `thriftto-location:${target.token}:${state}`,
    );
  }
  let trace = (step: string, _chosen?: number) => {
    if (__DEV__) post(`trace:${traceLine(placeShape, { step })}`);
  };
  /** Only the store's account page has "Log out" as a plain word of its own. */
  const accountPage =
    target.accountOnly &&
    target.url.split("#")[0] === accountPages[target.provider];
  let reported: ReturnType<typeof observeSession> | null = null;
  let seen: ReturnType<typeof observeSession> | undefined;
  function reportSession() {
    const session = observeSession(
      document,
      target.provider,
      accountPage,
      target.provider === "amazon-now" && !target.accountOnly,
    );
    // A page that changes its address while it loads may still draw what was there: two looks in a row must agree. That only shortens the risk.
    if (
      target.accountOnly &&
      target.url !== accountPages[target.provider] &&
      session !== seen
    ) {
      seen = session;
      return;
    }
    // The account page is read many times: the app hears only what is new.
    if (target.accountOnly && session === reported) return session;
    reported = session;
    if (__DEV__) post(`account:${sessionTrace(document)}`);
    if (session) post(`session:${session}`);
    return session;
  }
  if (target.accountOnly) {
    function checkAccount() {
      if (window !== top || location.href !== target.url) return;
      const stop = accountPage && stopSign();
      if (stop) return post(stop);
      if (
        document.querySelector(
          'input[type="password"],input[type="tel"],input[autocomplete="one-time-code"]',
        )
      )
        return;
      // A slow store draws its account long after the load: 90 s, as long as the app waits at most.
      if (/^(?:signed-in|guest)$/.test(reportSession() ?? "")) return;
      if (++ticks < 75) setTimeout(checkAccount, 1200);
      // Else a "guest" kept from before would be asked to sign in at every checkout.
      else if (target.provider === "amazon-now" && !reported)
        post("session:unclear");
    }
    checkAccount();
    return;
  }
  /** At these stores a card may be a saved address without a label: it is the user's, unless the page shows a guest, who has none. */
  const cardIsOurs = (button: HTMLElement) =>
    !["bigbasket", "instamart"].includes(target.provider) ||
    (observeSession(document, target.provider, false, true) === "guest" &&
      seenText(button) !== "deliver here" &&
      !ownRow(button, [button], ""));
  /** The app is told first: after a reload it doesn't choose again. */
  const choosing = () => post("choosing");
  function noteShare() {
    if (sharedHeader() !== undefined) return;
    page.__thrifttoShared = headerParts().join(".") || "0";
    post(`shared:${page.__thrifttoShared}`);
  }
  if (target.provider === "instamart" && target.hasPoint)
    document.addEventListener(
      "click",
      ({ target: el }) => {
        const tapped = (el as Element).closest(
          'button,[role=button],[data-testid="set-gps-button"]',
        );
        if (
          shareButtons().some(
            (share) => share.contains(tapped) || tapped?.contains(share),
          )
        )
          noteShare();
      },
      true,
    );
  function finish(state: string) {
    // A tap on Instamart's own "Share location" must still get the chosen point.
    if (
      target.provider === "instamart" &&
      target.hasPoint &&
      state === "manual" &&
      shareButtons().length
    )
      state = "tap-share";
    if (__DEV__ && target.provider === "instamart" && state !== "synced") {
      const rule = whyNoShare();
      if (rule) trace(`no share, ${rule}`);
    }
    // Our steps may end where they found no control of the store's: its header is told all the same.
    if (minutes && !shown && /^(?:manual|unknown)$/.test(state))
      shown = minutesHeader();
    if (theirs && /^(?:manual|unknown)$/.test(state)) {
      state = "signed-in";
      // Now can show another place than amazon.in.
      shown = undefined;
    } else if (state === "synced" && accountMayBeSet()) state = "unknown";
    // The user said Done: no reason of ours keeps the question back.
    else if (
      target.asks &&
      /^(?:manual|unknown)$/.test(state) &&
      (target.provider !== "amazon-now" || accountMayBeSet())
    ) {
      shown = readable();
      if (shown) state = "unknown";
      else if (!minutes || !minutesAsksNothing())
        // Where nothing lies over Minutes' page a second Done would read no more: it closes, and nothing counts.
        state = covered() ? "covered" : minutes ? "unknown" : "unread";
    }
    if (__DEV__) trace(state);
    reportSession();
    const place = shown && state !== "synced" ? wholeHeader(shown) : "";
    if (place) post(`place:${place}`);
    post(state);
    // A page may first draw the place it had before. Nor does a Done count under something, or once the user touches the page.
    if (target.stands && state === "unknown")
      setTimeout(() => {
        const over = interruption();
        const still =
          !interrupted &&
          !covered() &&
          (!over || over === "captcha") &&
          samePlacePage(location.href, target.url) &&
          readable();
        post(`still:${still ? wholeHeader(still) : ""}`);
      }, STANDS_MS);
  }
  /** At Amazon only what carries its known marks is pressed. */
  const known = (control: HTMLElement) =>
    target.provider !== "amazon-now" || amazonKnows(control, target.url);
  /** Amazon's own button that applies the typed PIN: the one submit that is pressed. */
  const amazonApply =
    "#GLUXZipUpdate input[type=submit],#GLUXZipUpdate input[type=button],div.GLUX_Full_Width_Mobile_Zip input[type=submit]";
  /** A tick box, a choice or a switch, or what sends a form: the user's to press. */
  function answersOrSends(control: HTMLElement) {
    if (
      control.closest(`label,${boxes}`) ||
      control.querySelector(boxes) ||
      (control.matches("[type=submit],[type=reset]") &&
        !control.matches(amazonApply))
    )
      return true;
    const button = control.closest("button");
    // A button of a form sends it unless it says otherwise.
    return (
      !!button?.matches("form *,[form]") &&
      button.getAttribute("type") !== "button"
    );
  }
  /** A link that leads off the store: another site, or an app. */
  function leaves(control: HTMLElement) {
    const href = control.closest("a[href]")?.getAttribute("href")?.trim() ?? "";
    if (
      !/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(href) ||
      /^javascript:/i.test(href)
    )
      return false;
    const store = /^https?:\/\/[^/?#]+/i.exec(target.url)?.[0] ?? "";
    const full = href.startsWith("//") ? `https:${href}` : href;
    return !(
      full === store ||
      (/^[/?#]/.test(full.slice(store.length)) && full.startsWith(store))
    );
  }
  /**
   * The one way this script presses anything, and everything is asked fresh. The caller has recognised the
   * control by its place on the page and its words; anything unclear about the page or it, and it stays.
   */
  function press(
    control: HTMLElement,
    kind: "opener" | "step" | "close" | "permission" | "confirm",
    before?: () => void,
    /** Stands beside the control and was read for it. */
    card?: HTMLElement,
  ) {
    if (target.byUser || accountMayBeSet()) return false;
    if (stopSign() || !known(control)) return false;
    // A check nobody sees is none: the stop sign judged what shows.
    const over = interruption();
    if (over && over !== "captcha") {
      if (kind === "opener") return false;
      // A store's own place sheet may offer a sign-in beside its PIN field; a field for it is another thing.
      if (
        over === "login" &&
        visible(
          'input[type=password],input[type=tel],input[autocomplete="one-time-code"]',
        ).length
      )
        return false;
      // A sheet that asks for something: only its own controls are pressed, nothing behind it.
      if (over === "covered" && kind !== "confirm" && !control.closest(sheets))
        return false;
    }
    // Minutes' card and Zepto's window can be such a sheet without a mark. Any other one stops the press.
    if (
      kind === "confirm" &&
      (over === "login" ||
        [
          ...pageLayers().filter((layer) => !ownPage(layer)),
          ...standing(sheets).filter(covers),
        ].some((layer) => !layer.contains(control) && layer !== card))
    )
      return false;
    if (kind === "opener" && covered()) return false;
    if (kind === "permission") {
      // Two buttons at two stores, by their exact words, in a window that asks nothing else.
      const question = placeQuestions[target.provider];
      const its = target.provider === "bigbasket" ? "allow" : "share location";
      if (
        !question ||
        !permitted() ||
        words(label(control)) !== its ||
        !onlyAsksForPlace(control, question)
      )
        return false;
    } else if (
      refuses.test(
        saying(
          control.closest<HTMLElement>("button,[role=button]") ?? control,
          target.locality,
        ),
      ) ||
      /^\s*(?:up ?to |flat )?\d+% off\b/i.test(control.textContent ?? "")
    )
      return false;
    if (answersOrSends(control) || leaves(control)) return false;
    if (!pressable(control, card)) return false;
    // Before a permission press the app hears both: where the store stood, and that a place is being set.
    if (kind === "permission") {
      noteShare();
      choosing();
    }
    before?.();
    // JioMart needs seconds after our row and again after its "Confirm Location": each gets a wait of its own.
    if (target.provider === "jiomart" && selected) ticks = 0;
    control.click();
    return true;
  }
  /**
   * Something the store didn't mark as a dialog lies over the page and has words of its own. A layer without
   * any, or that only says it loads, can be the store's loading screen.
   */
  function spoken() {
    if (!measurable()) return false;
    const speaks = (el: HTMLElement) => {
      // biome-ignore lint/performance/useDomNodeTextContent: only what the layer shows.
      const text = el.innerText ?? el.textContent ?? "";
      return /\p{L}/u.test(text.replace(/\b(?:loading|please wait)\b/gi, ""));
    };
    const middle = document.elementFromPoint(innerWidth / 2, innerHeight / 2);
    /** On a page without a word there is nothing a layer could be seen to lie on, so its box and place tell. */
    const raised = (el: HTMLElement) => {
      if (!el.contains(middle)) return false;
      const { position, zIndex } = getComputedStyle(el);
      const box = el.getBoundingClientRect();
      return (
        (position === "fixed" ||
          (position === "absolute" && Number(zIndex) > 0)) &&
        box.width >= innerWidth * 0.8 &&
        box.height >= innerHeight / 3
      );
    };
    return [
      ...pageLayers().flatMap((layer) =>
        speaks(layer) ? [layer] : sheetsOn(layer),
      ),
      ...standing("body *").filter(raised),
    ].some((el) => speaks(el) && !ownPage(el));
  }
  // What lies over the page hides whether the place is taken: never "synced" or "unknown" under it.
  function verdict(state: string) {
    const over = interruption();
    if (over === "login") return finish("login");
    // Instamart is read with its own picker open.
    if (over === "location" && target.provider === "instamart")
      return finish(state);
    // The stop sign judged what a check or a refusal shows: a "captcha" left here is one nobody sees.
    if (over && over !== "captcha") return finish("manual");
    return finish(covered() ? "manual" : state);
  }
  /** The header as it stands, once it says the same in two looks. The app asks the user about it. */
  function byUser() {
    shown = readable();
    const says = shown ? wholeHeader(shown) : "";
    const steady = !!says && says === saidBefore;
    saidBefore = says;
    // A page that has only just loaded may draw its header late.
    if (!steady && ticks < (target.waits ? 32 : 12))
      return setTimeout(step, 300);
    if (shown) return finish("unknown");
    if (visible("input[type=tel]").length) return finish("login");
    // At Minutes the end of the look tells what stands there instead of its header.
    finish(
      !target.done || minutes ? "manual" : covered() ? "covered" : "unread",
    );
  }
  /**
   * Minutes' map page: "Confirm", once. Where the store doesn't deliver it takes the button away after a second, so
   * it has to stand for longer. Everything else there is the user's.
   */
  function onMap() {
    const { button, card, says } =
      (target.picked && !target.check && !confirmed && minutesConfirm()) || {};
    agreed = button && button === stable ? agreed + 1 : 0;
    if (button && agreed >= 5 && pressable(button, card)) {
      confirmed = true;
      if (__DEV__) trace("confirm");
      const told = () => {
        post(`card:${says}`);
        post("confirming");
      };
      if (!press(button, "confirm", told, card)) return finish("manual");
    }
    stable = button;
    if (!target.picked || target.check || ticks > 32) return finish("manual");
    setTimeout(step, 300);
  }
  function step() {
    if (window !== top) return;
    if (!samePlacePage(location.href, target.url)) {
      if (!target.asks || target.provider === "amazon-now") return;
      // Zepto changes its address without a load. The app has checked that it is still the store's.
      target.url = location.href;
      target.moved = true;
    }
    shown = undefined;
    ticks++;
    if (
      target.asks &&
      (target.provider !== "amazon-now" || accountMayBeSet())
    ) {
      // Told now: the app may stop waiting before this look ends.
      const header = readable();
      const text = header ? wholeHeader(header) : "";
      if (text && text !== toldHeader) post(`place:${text}`);
      toldHeader = text;
    }
    const stop = stopSign();
    // The user said Done: a header that can be read is theirs to judge, whatever lies over the page. Only a check or
    // a refusal comes first: there the store wants something of them.
    if (
      target.done &&
      stop !== "captcha" &&
      stop !== "blocked" &&
      (target.byUser ||
        (accountMayBeSet() &&
          observeSession(document, target.provider, false, true) ===
            "signed-in")) &&
      readable()
    )
      return byUser();
    if (stop && !(target.byUser && stop === "manual")) return finish(stop);
    // A page of signing in proves no place, whatever its header says.
    if (signInRoute.test(location.pathname)) return finish("login");
    // Nothing is pressed after Done, so the user's own touch disturbs nothing.
    if (interrupted && !target.asks && !target.byUser) return finish("manual");
    // Nobody but a sign-in asks for these, whatever address stands beside them.
    if (
      visible("input[type=password],input[autocomplete=one-time-code]").length
    )
      return finish("login");
    if (minutes) {
      const hours = minutesBanner();
      if (hours) return finish(hours);
    }
    if (target.byUser) return byUser();
    if (minutes && minutesMapPage(location.href)) return onMap();
    if (minutes && target.confirmed) {
      const inWindow = location.pathname === "/hyperlocal-preview-page";
      if (__DEV__ && ticks === 1) trace(inWindow ? "on window" : "on store");
      // The window has no header to read. It gets about 3 s to move on by itself.
      if (inWindow && target.goHome && ticks > 10) return finish("away");
    }
    if (unread) {
      const who = observeSession(document, target.provider, false, true);
      // A control may come late. The PIN step then gets only what is left of the time.
      if (who !== "guest" && who !== "signed-in")
        return ticks > 32 ? finish("unclear") : setTimeout(step, 300);
      unread = false;
      // Told now: at the end a window may hide the account control.
      reportSession();
      if (who === "signed-in" && (target.done || target.own)) theirs = true;
    }
    // The place of an account is its owner's to set: at Amazon a signed-in user's page is only read.
    if (
      target.provider === "amazon-now" &&
      observeSession(document, target.provider, false, true) === "signed-in"
    )
      target.check = true;
    // To a guest the store only offers a sign-in: nothing is chosen for them, the user picks.
    // (Instamart says the same beside its own "Share location", which is not a choice of an address.)
    if (
      saved &&
      !guestPin &&
      // Now's home sends everyone on to amazon.in, where the PIN needs no account.
      !nowHome &&
      !target.check &&
      guestCue.test(document.body?.textContent ?? "") &&
      visible("div,span,p,a,button").some((el) => {
        const text = label(el);
        return text.length < 100 && guestCue.test(text);
      })
    )
      return finish("manual");
    if (
      guestPin &&
      !selected &&
      !target.check &&
      !visible("#GLUXZipUpdateInput").length
    ) {
      const links = visible("#GLUXMobilePostalCodeLink");
      const link = links[0]?.querySelector("a") ?? links[0];
      if (links.length === 1 && link && known(link) && pressable(link)) {
        selected = true;
        if (!press(link, "step")) return verdict("manual");
        return setTimeout(step, 600);
      }
    }
    if (target.provider === "jiomart" && (!target.check || target.waits)) {
      const dismiss = visible("button.AppDownloadSheet__closeBtn")[0];
      if (dismiss && !dismissed) {
        dismissed = true;
        if (!press(dismiss, "close")) return verdict("manual");
        return setTimeout(step, 300);
      }
      const manual =
        !target.check &&
        !answered &&
        !selected &&
        !typed &&
        /select manually/i.test(label(document.body)) &&
        visible("button,[role=button],span,div")
          .filter(
            (el) =>
              /^select manually$/i.test(label(el)) && !el.closest("form,a"),
          )
          .at(-1);
      if (manual && !asksTerms(windowAround(manual)) && pressable(manual)) {
        opened = answered = true;
        if (!press(manual, "step")) return verdict("manual");
        return setTimeout(step, 300);
      }
    }
    // On a first visit Blinkit offers its app and asks for a place before anything else can be reached.
    if (target.provider === "blinkit" && !target.check) {
      const says = (selector: string, text: RegExp) => {
        const found = visible(selector).filter(
          (el) =>
            !el.children.length &&
            text.test(label(el)) &&
            !el.closest("form,a[href]"),
        );
        return found.length === 1 && found[0] && pressable(found[0])
          ? found[0]
          : undefined;
      };
      const offer = !dismissed && says("body *", /^continue on web$/i);
      // Known by its box, which offers the app too and is no part of the page itself.
      let box = offer ? offer.parentElement : null;
      while (box && !/download the app now/i.test(label(box)))
        box = box.parentElement;
      const web =
        box &&
        box !== document.body &&
        !asksTerms(box) &&
        !box.querySelector('[class*="LocationBar__"]') &&
        offer;
      // "Use my location" stands beside it, and is never pressed.
      const answer =
        !asked && says('[class*="GetLocationModal__"] *', /^select manually$/i);
      // The whole box, not only the button's part of it.
      const question =
        answer &&
        [...document.querySelectorAll('[class*="GetLocationModal__"]')].find(
          (box) => box.contains(answer),
        );
      const manual = question && !asksTerms(question) && answer;
      if (web || manual) {
        if (web) dismissed = true;
        else asked = ticks;
        const done = web
          ? press(web, "close")
          : !!manual && press(manual, "step");
        return done ? setTimeout(step, 300) : verdict("manual");
      }
    }
    const chips = deliveryChips(header);
    pinShown ||= chips.some(
      (el) =>
        /\b\d{6}\b/.test(label(el)) &&
        // Our PIN proves nothing at Blinkit, and doesn't speak against us either: the user is asked.
        !(target.provider === "blinkit" && namesChosen(el)),
    );
    const chip = onlyChip(chips);
    // Without the header nothing there says where the store delivers.
    if (
      target.moved &&
      !chips.length &&
      !visible("input[type=tel]").length &&
      // Minutes' own home is where its header stands: what can't be read there is told, not loaded again.
      !(minutes && location.pathname === "/flipkart-minutes-store")
    )
      return ++headerWaits < 4 ? setTimeout(step, 300) : verdict("away");
    if (chip) elsewhere = otherPlace(chip) && !target.done && !target.waits;
    const dialogs = visible(
      '[role=dialog],[aria-modal=true],dialog[open],[data-testid="address-bottom-sheet"],[data-testid="location-picker"]',
    );
    // Instamart can show placeholders for a minute. Until its header, a sheet, a price or a word about a
    // place or a sign-in stands there, nothing is judged: 60 s, and the app hears of it after 3 s.
    if (
      target.provider === "instamart" &&
      !drawn &&
      (!target.check || target.waits)
    ) {
      // biome-ignore lint/performance/useDomNodeTextContent: only what the page shows.
      const text = document.body?.innerText ?? "";
      if (signInWall.test(text)) return finish("login");
      drawn =
        !!(chips.length || dialogs.length || shareButtons().length) ||
        text.includes("₹") ||
        addressPrompt.test(text) ||
        /\b(?:log|sign)[- ]?in\b/i.test(text);
      if (!drawn && !spoken()) {
        ticks = 0;
        if (blankWaits++ === 10) post("waiting");
        return blankWaits > 200 ? finish("no-header") : setTimeout(step, 300);
      }
    }
    if (target.provider === "zepto" && !dialogs.length)
      dialogs.push(...visible(zeptoPicker));
    const hint = (el: HTMLElement) =>
      ["placeholder", "aria-label", "data-testid", "autocomplete", "name"]
        .map((attr) => el.getAttribute(attr))
        .join(" ");
    const pinHint =
      /pin[\s_-]*code|postal[\s_-]*code|zip[\s_-]*code|\bdelivery pin\b/i;
    if (
      target.provider === "bigbasket" &&
      !dismissed &&
      (!target.check || target.waits)
    ) {
      const buttons = visible(".chakra-modal__content button").filter(
        (el) =>
          /^continue with web$/i.test(el.textContent?.trim() ?? "") &&
          !el.closest("a,form") &&
          !asksTerms(windowAround(el)),
      );
      if (buttons.length === 1 && buttons[0] && pressable(buttons[0])) {
        dismissed = true;
        if (!press(buttons[0], "close")) return verdict("manual");
        setTimeout(step, 300);
        return;
      }
    }
    if (target.provider === "bigbasket" && target.hasPoint && !target.check) {
      const prompts = visible("[role=alertdialog]").filter((el) =>
        /allow bigbasket to detect the current location of this device/i.test(
          label(el),
        ),
      );
      if (prompts.length) {
        if (allowed)
          return ticks > 32 ? finish("manual") : setTimeout(step, 300);
        const buttons = visible("button,[role=button]", prompts[0]).filter(
          (el) => /^allow$/i.test(label(el)) && !el.closest("a,form"),
        );
        // A window that is still sliding in gets a moment; anything unclear is the user's to tap.
        if (buttons[0] && !pressable(buttons[0]) && headerWaits++ < 6)
          return setTimeout(step, 300);
        if (
          prompts.length !== 1 ||
          buttons.length !== 1 ||
          !buttons[0] ||
          !press(buttons[0], "permission")
        )
          return finish("manual");
        allowed = detected = true;
        return setTimeout(step, 300);
      }
    }
    if (
      target.provider === "instamart" &&
      target.hasPoint &&
      !target.check &&
      !detected
    ) {
      const leaf = shareButtons();
      if (leaf.length === 1 && leaf[0] && pressable(leaf[0])) {
        // The header can render after the sheet: wait about 2 s to know the old address.
        if (!headerParts().length && headerWaits++ < 6)
          return setTimeout(step, 300);
        // So can the rows of the address list. Every check runs again before the press.
        if (permitted() && ticks < 30 && listLoading(leaf[0]))
          return setTimeout(step, 300);
        detected = true;
        guestShare = guestWindow(leaf[0]);
        if (__DEV__) trace("detect");
        // The user's own tap still gets the chosen point: see the listener above.
        if (!press(leaf[0], "permission")) return finish("manual");
        return setTimeout(step, 300);
      }
    }
    searches ||=
      minutes &&
      !target.check &&
      !target.byHand &&
      // The window has a page of its own, or lies over the store's.
      /^\/(?:hyperlocal-preview-page|flipkart-minutes-store)$/.test(
        location.pathname,
      ) &&
      !!chosenPlace().city &&
      visible("body *").some(seenHeading);
    const fields = visible(
      "input:not([type]),input[type=text],input[type=search],input[type=tel],input[type=number]",
    ).filter((el) => {
      if (guestPin) return el.id === "GLUXZipUpdateInput";
      return (
        !/password|one-time-code|security|otp|sign.in|login|mobile.number/i.test(
          hint(el),
        ) &&
        (searches ||
          pinHint.test(hint(el)) ||
          /\b(?:location|locality|area|address|landmark|neighbou?rhood|society|apartment)\b/i.test(
            hint(el),
          )) &&
        !el.closest(
          'form[action*="login"],[autocomplete="street-address"],[autocomplete="address-line1"]',
        )
      );
    });
    const field = fields[0] as HTMLInputElement | undefined;
    // Amazon Now lists the user's own addresses. They are never pressed.
    const savedShown =
      target.provider === "amazon-now" &&
      visible(
        '[data-testid="saved-address"],[data-testid="saved-address-option"],[role=dialog] [role=radio],#GLUXAddressList [data-address-id],[id^="GLUXAddressBlock-"],[data-testid="address-bottom-sheet"] [role=option],[data-testid="address-bottom-sheet"] [role=button]',
      ).length > 0;
    // A password or a one-time code has ended the step above. A phone field can stand beside an address: only a
    // page with nothing else to use asks for a sign-in with it.
    const phones = visible("input[type=tel]").length;
    // Amazon asks for one on a page of its own, so here it says nothing about a guest.
    if (target.provider !== "amazon-now" && !chips.length && !field && phones)
      return ++signIns < 3 ? setTimeout(step, 300) : finish("login");
    signIns = 0;
    const closed = !dialogs.length && !field && !savedShown;
    // Beside a phone field the page isn't clear, so its header isn't handed to the user to judge.
    // A yes to a line that may be a hint would confirm it. One that surely names another place still warns.
    if (closed && !phones)
      shown = chip && !leads(chip) && !headerPlace() ? undefined : chip;
    // A store that is only read again: the app knows by the whole line whether it is the one its map confirmed.
    if (
      minutes &&
      closed &&
      !phones &&
      target.check &&
      target.waits &&
      !target.confirmed
    )
      shown = minutesHeader();
    // Now's home couldn't set the place, and a saved address is the user's to press: the app goes on to amazon.in,
    // which takes a PIN. A connected store that is only read again stays, and so does what a user has just chosen.
    const give = (state: string) => {
      // Without the area and city in the store's own header "Confirm" proved nothing. The user's "Done" ends it, unconfirmed.
      if (target.confirmed && !target.done) return verdict("manual");
      if (
        !nowHome ||
        target.waits ||
        selected ||
        (target.done &&
          (savedShown ||
            observeSession(document, target.provider, false, true) ===
              "signed-in")) ||
        // With a place control the owner of an account chooses the address here.
        (chip &&
          observeSession(document, target.provider, false, true) ===
            "signed-in")
      )
        return verdict(state);
      // The header of a page the app leaves is not the user's to judge.
      shown = undefined;
      finish("no-control");
    };
    if (ticks > 36)
      return give(
        // BigBasket's other block may show only now, too late for all its looks below.
        (closed && !phones && chip && contradicts(chip)) ||
          (!pinShown &&
            !elsewhere &&
            !changed &&
            location.pathname !== "/hyperlocal-preview-page" &&
            // With Zepto's list still open the user can pick there.
            ((target.provider === "zepto" && closed) ||
              target.provider === "flipkart-minutes"))
          ? "unknown"
          : "manual",
      );
    const pinRequired = needsPin();
    const ours =
      !!chip &&
      matches(chip, pinRequired, true) &&
      (!target.confirmed || namesBoth(chip)) &&
      !(target.moved && namesElsewhere(chip));
    const matched = ours && leads(chip);
    const bar = !matched && closed && !phones && cardBar();
    fits = bar ? fits + 1 : 0;
    if (bar) {
      if (fits < 2) return setTimeout(step, 300);
      shown = bar;
      return verdict("mapped");
    }
    // A hint may name our place while the header doesn't: nothing is touched, and the user sets the place.
    doubted ||= closed && ours && !matched && !target.check;
    if (doubted && !matched) return setTimeout(step, 300);
    held = matched ? held + 1 : 0;
    // The user may write their place another way, so they are asked. Nothing is pressed, and no other place is chosen.
    apart = closed && !phones && chip && contradicts(chip) ? apart + 1 : 0;
    if (apart)
      // Our point or our row was just taken: the header may still say the place before.
      return apart < (detected || selected ? 20 : 8)
        ? setTimeout(step, 300)
        : verdict("unknown");
    const suggested = minutes && typed ? minutesRows(stood) : undefined;
    const rows = saved
      ? (suggested?.rows ?? [])
      : visible(
          '[role=listbox] [role=option],[role=dialog] [role=option],[data-testid="location-suggestion"],[data-testid="address-suggestion"],[class*="LocationSearchList__LocationListItem"],.pac-item,[aria-label*="location suggestion" i],[class*="AddressSearch"] li,[class*="LocationSearch"] li,[data-testid*="location-result" i],.AddressListModal__search-results .AddressListModal__search-result-item',
        );
    const blinkitRows =
      target.provider === "blinkit"
        ? visible('[class*="LocationSearchList__LocationDetailContainer"]')
        : [];
    if (blinkitRows.length) rows.splice(0, rows.length, ...blinkitRows);
    const unmarked = target.provider === "zepto" && !rows.length;
    if (unmarked) rows.push(...zeptoRows());
    const basketPicker =
      target.provider === "bigbasket" &&
      field?.closest(".chakra-modal__content");
    if (basketPicker && !rows.length) {
      rows.push(
        ...visible(
          ".chakra-modal__body div:has(> p.chakra-text + p.chakra-text)",
          basketPicker,
        ),
      );
    }
    if (__DEV__) {
      trace = (step, chosen) => {
        const key = [
          step,
          !!field,
          !!dialogs.length,
          rows.length,
          matched,
        ].join(":");
        if (previous === key) return;
        previous = key;
        // A bar that names another place was found, too.
        const read =
          chip ?? (minutes && target.confirmed ? otherBar() : undefined);
        const data = {
          step,
          picker: !closed,
          input: !!field,
          suggestions: rows.length,
          chosen,
          headerMatch: matched,
          ...(read && headerFacts(read)),
          layerOpened: !!before && layers().some((el) => !before?.includes(el)),
          pressedInner,
        };
        post(`trace:${traceLine(placeShape, data)}`);
      };
      if (!previous) trace("inspect");
    }
    if (
      target.hasPoint &&
      !target.check &&
      !detected &&
      ((target.provider === "bigbasket" && opened) ||
        (target.provider === "jiomart" && selected))
    ) {
      const detect = visible(
        "button,[role=button],[class*='current-location' i],[class*='currentLocation' i]",
      ).filter(
        (el) =>
          /^(?:detect (?:my )?(?:current )?location|use (?:my )?current location|current location)$/i.test(
            label(el),
          ) && !el.closest("form,a"),
      );
      const leaf = detect.filter(
        (node) =>
          !detect.some((child) => child !== node && node.contains(child)),
      );
      // "Use my location" is the user's to tap; the gate presses it at no store.
      if (leaf.length === 1 && leaf[0] && press(leaf[0], "permission")) {
        detected = true;
        if (__DEV__) trace("detect");
        setTimeout(step, 300);
        return;
      }
    }
    // Zepto ends the choice of our row in a window of its own, which has to name our place.
    if (target.provider === "zepto" && selected && !confirmed) {
      const last = zeptoConfirm();
      if (last === "theirs") return verdict("manual");
      const button = last?.address && last.button;
      if (button && pressable(button)) {
        confirmed = true;
        mapped = last.address;
        if (__DEV__) trace("confirm");
        if (!press(button, "confirm")) return verdict("manual");
        return setTimeout(step, 300);
      }
    }
    const map =
      visible('[data-testid*="map" i],.gm-style,.mapboxgl-map').length > 0;
    // A bubble on its middle hides the map from us: then the card has to show our PIN.
    const asksToConfirm =
      selected &&
      (target.provider === "jiomart" || target.provider === "bigbasket")
        ? visible("button,[role=button]").filter(
            (el) => seenText(el) === "confirm location",
          )
        : [];
    if (
      asksToConfirm.some((el) =>
        target.provider === "jiomart"
          ? jiomartMapStep(el, query)
          : map || onOurCard(el, true),
      )
    )
      detected = true;
    if (map && !detected) {
      // Our row was tapped: "Confirm location" may come after the map, with or without a point.
      if (
        selected &&
        ["jiomart", "bigbasket", "zepto"].includes(target.provider)
      )
        return setTimeout(step, 300);
      return finish("manual");
    }
    if (detected && !confirmed) {
      const found = visible("button,[role=button]").filter(
        (btn) =>
          /^(?:confirm location|confirm|use this location|deliver here)$/.test(
            seenText(btn),
          ) && !btn.closest("a,form"),
      );
      // A button inside a box marked as one, too, is one button.
      const confirm = found.filter(
        (btn) => !found.some((other) => other !== btn && btn.contains(other)),
      );
      const button = confirm[0];
      if (
        confirm.length === 1 &&
        button &&
        // A signed-in user's card, or one after a reload, may be a saved address without a label: the user's.
        (target.provider === "instamart"
          ? guestShare &&
            seenText(button) !== "deliver here" &&
            // The outermost box of the button comes first.
            sharedStep(found.find((box) => box.contains(button)) ?? button)
          : cardIsOurs(button)) &&
        // Asked again: the list may have come back.
        (target.provider !== "jiomart" || jiomartMapStep(button, query)) &&
        onOurCard(button, true) &&
        pressable(button)
      ) {
        // The sheet around the card speaks for its button, too.
        const sheet = sheetAround(button);
        if (
          sheet &&
          (costs.test(boxSays(sheet)) ||
            // A layer that isn't marked may still show the place before.
            (sheet.matches(sheets) && showsOtherPin(sheet)) ||
            sheet.querySelector(boxes))
        )
          return verdict("manual");
        confirmed = true;
        if (__DEV__) trace("confirm");
        if (!press(button, "step")) return verdict("manual");
      }
    }
    if (detected && (!closed || map)) {
      setTimeout(step, 300);
      return;
    }
    // Its card may still be loading, or close a moment after the press: the header alone proves nothing yet.
    if (closed && asksToConfirm.length) return setTimeout(step, 300);
    // Blinkit's header can show the row that was pressed before the store has taken it.
    if (
      closed &&
      matched &&
      target.provider === "blinkit" &&
      selected &&
      held < 2
    )
      return setTimeout(step, 300);
    // Whose address it is may be drawn late.
    if (
      closed &&
      matched &&
      ticks < 12 &&
      nowHome &&
      !observeSession(document, target.provider, false, true)
    )
      return setTimeout(step, 300);
    if (closed && matched) return verdict("synced");
    // Its header then shows no more than one part of the window's address.
    if (
      closed &&
      chip &&
      mapped?.includes(shownPart(label(chip))) &&
      !zeptoConfirms().length
    )
      return verdict("mapped");
    if (
      (target.provider === "bigbasket" ||
        guestPin ||
        nowHome ||
        // After another page load any store's header may come late.
        (!chip && ticks < 12)) &&
      target.check &&
      closed &&
      !pinShown &&
      ticks < 32
    )
      return setTimeout(step, 300);
    if (
      target.waits &&
      ticks < 32 &&
      (target.confirmed || !(closed && pinShown))
    )
      return setTimeout(step, 300);
    if (target.check || (closed && ticks > 32)) {
      const usable =
        target.provider === "instamart"
          ? // Also with a picker still open, unless Share is there to tap.
            (!!chip &&
              namesChosen(chip) &&
              (closed || !(target.hasPoint && shareButtons().length))) ||
            (closed && !pinShown && movedAfterShare())
          : closed &&
            // After "Confirm" our PIN alone proves nothing, but the user's "Done" ends it all the same.
            (!pinShown ||
              (!!target.confirmed &&
                !!target.done &&
                !!chip &&
                matches(chip, false, true))) &&
            !elsewhere &&
            !changed &&
            // Its question was open: there was no place.
            !asked;
      return give(usable ? "unknown" : "manual");
    }
    if (
      opened &&
      !retried &&
      !asked &&
      !typed &&
      !selected &&
      closed &&
      ticks >= 16
    ) {
      opened = answered = false;
      retried = true;
    }
    if (
      !opened &&
      closed &&
      // An account's address list is never opened.
      !accountMayBeSet() &&
      // "Select manually" may open the list by itself: about 3 s for that.
      (!asked || ticks - asked > 10) &&
      !selected &&
      !typed &&
      !(target.provider === "instamart" && detected) &&
      // The right name without its city: Minutes would only ask a guest to sign in there.
      !(minutes && (minutesWindow() || (chip && mentionsArea(chip))))
    ) {
      const bar = minutes && !chip ? otherBar() : undefined;
      const controls = bar
        ? [bar]
        : chip &&
            // Only Minutes' own bar is a link without an address.
            !chip.closest(
              `form,article,${target.provider === "flipkart-minutes" ? "a[href]" : "a"}:not(#nav-global-location-popover-link)`,
            ) &&
            !chip.matches("header,nav,[role=banner]")
          ? [chip]
          : visible(
              'button,[role="button"],header [aria-label],[aria-label*="location" i],[aria-label*="address" i]',
            ).filter(
              (el) =>
                /^(?:(?:select|choose|set|change|enter|add|update|switch) (?:your )?(?:delivery )?(?:location|address|pin ?code)|deliver to|delivery (?:location|address)|location selector)$/i.test(
                  (
                    el.getAttribute("aria-label") ||
                    el.textContent ||
                    ""
                  ).trim(),
                ) && !el.closest("a,form"),
            );
      const control = controls.length === 1 ? controls[0] : undefined;
      // Numbers aside: the delivery time changes by itself. Anything else may be a list with places to choose.
      const shows =
        control &&
        [control, ...visible("*", control)]
          .map(label)
          .join("|")
          .replace(/\d+/g, "");
      if (control && shows && !retried) {
        shownAtPress = shows;
        lineAtPress = placeLine(control);
      }
      changed ||=
        !!control &&
        retried &&
        (shows !== shownAtPress || placeLine(control) !== lineAtPress);
      // Zepto draws its header before its code hears a press, and fills it in later. So the first press waits for the
      // loaded page and 1.5 s of the same words there (a PIN counts, grey boxes don't). That takes no looks from the
      // window and the search, and 7 s at most: the app gives Zepto 20 s in all.
      if (target.provider === "zepto" && !retried) {
        const loaded = !/^(?:loading|interactive)$/.test(document.readyState);
        still =
          control && label(control) && loaded && shows === shownBefore
            ? still + 1
            : 0;
        shownBefore = (loaded && shows) || "";
        if (control && still < 5) {
          if (++heldBack > 24) return verdict("manual");
          ticks--;
          return setTimeout(step, 300);
        }
      }
      const spot =
        control &&
        !changed &&
        pressable(control) &&
        (target.provider === "amazon-now"
          ? // Amazon's marks are on the control, not on the words in it.
            (control.closest<HTMLElement>(
              "#glow-ingress-block,#nav-global-location-popover-link,[role=button],button",
            ) ?? control)
          : underFinger(control, retried ? lineAtPress : undefined));
      if (spot && known(spot) && pressable(spot)) {
        if (__DEV__) {
          pressedInner = spot !== control;
          trace("open");
          before = layers();
        }
        opened = true;
        if (
          !control.closest("form,[disabled],[aria-disabled=true]") &&
          !press(spot, "opener")
        )
          return verdict("manual");
      }
    } else if (
      !typed &&
      field &&
      !rows.some(namesPlace) &&
      !listsOwn() &&
      ownWaits < 7 &&
      maybeSignedIn()
    ) {
      // Two seconds for the user's own places to load, so that they are known. They cost the search no time.
      ownWaits++;
      ticks--;
    } else if (
      (!saved || guestPin || (searches && !field?.value)) &&
      !typed &&
      fields.length === 1 &&
      field &&
      !field.readOnly &&
      pressable(field)
    ) {
      typed = true;
      if (
        minutes ||
        ["zepto", "jiomart", "blinkit", "bigbasket"].includes(target.provider)
      )
        stood = pageTexts();
      if (target.provider === "zepto") beforeTyping = pageLine();
      // The header is no saved place: the old one may only be a neighbour with a longer name.
      if (target.provider === "blinkit")
        beforeTyping = pageLine([...document.querySelectorAll(header)]);
      ownListed = rows.some(namesPlace) || listsOwn();
      if (target.provider === "instamart" || target.provider === "zepto") {
        const box =
          placeWindow(field) ?? field.closest(zeptoPicker) ?? document.body;
        if (target.provider === "instamart") beforeTyping = wholeTexts(box);
        // The header's area and city are no address of a list. With a street or a flat it is the user's own.
        const shown = chip ? placeTexts(chip) : "";
        placesBefore =
          placeTexts(box, chip && !chip.contains(field) ? [chip] : []) +
          (namesStreet(shown.split(/[|,]/)) ? shown : "");
      }
      query =
        guestPin ||
        // JioMart's search finds an area by its name with the city. For a PIN it lists others.
        (target.provider === "jiomart"
          ? /^(?:tel|number)$/.test(field.type) || !chosenPlace().city
          : basketPicker || (!minutes && pinHint.test(hint(field))))
          ? target.pin
          : target.locality;
      if (__DEV__) trace("type");
      field.focus();
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      )?.set?.call(field, query);
      field.dispatchEvent(new Event("input", { bubbles: true }));
      field.dispatchEvent(new Event("change", { bubbles: true }));
    } else if (guestPin) {
      if (!applied && typed && field?.value === target.pin) {
        const apply = visible(amazonApply);
        if (
          apply.length === 1 &&
          apply[0] &&
          known(apply[0]) &&
          pressable(apply[0])
        ) {
          applied = true;
          if (__DEV__) trace("apply");
          if (!press(apply[0], "step", choosing)) return verdict("manual");
        }
      }
    } else if (!selected && typed && field?.value === query) {
      if (__DEV__ && !stable) trace("suggestions");
      const offered =
        target.provider === "bigbasket"
          ? rows.filter((row) => basketResult(row, rows, stood))
          : rows;
      const matchingPin = offered.filter((row) => matches(row, true));
      let choices = matchingPin.length
        ? matchingPin
        : offered.filter((row) => matches(row, query === target.pin));
      const byName = target.provider === "jiomart" && query !== target.pin;
      if (unmarked || byName) {
        choices = rows.filter(
          (row) =>
            (byName
              ? namedRow(row)
              : namesOurs(row, zeptoPicker) && rowClear(row)) &&
            // What stood there before we typed is the user's own.
            !stoodBefore(row, wholeRow(row, rows), stood) &&
            // One that comes late has a label beside it or stands under "Saved addresses".
            !placeStood(byName ? row : zeptoBox(row), stood) &&
            (byName ||
              !(zeptoStood(row, beforeTyping) || zeptoOwnHeading(row))) &&
            !ownRow(row, rows, ""),
        );
      }
      if (suggested)
        choices = suggested.ours.filter((row) => minutesRowClear(row, rows));
      if (basketPicker || target.provider === "jiomart") {
        const exact = choices.filter((row) => {
          const title = row.querySelector<HTMLElement>(
            basketPicker
              ? "p.chakra-text"
              : ".AddressListModal__search-result-title",
          );
          return title && words(label(title)) === target.pin;
        });
        if (exact.length) choices = exact;
        // BigBasket lists landmarks of other areas under the bare PIN, too: an entry with our area and city goes first.
        const { area, city } = chosenPlace();
        const named = basketPicker
          ? matchingPin.filter((row) => {
              const parts = shownPlace(row).map(cityName);
              const at = parts.indexOf(cityName(area));
              return (
                !!city && at >= 0 && parts.indexOf(cityName(city), at) > at
              );
            })
          : [];
        if (named.length) choices = named;
        if (
          target.provider === "jiomart" &&
          exact.length > 1 &&
          target.locality.includes(",")
        ) {
          const city = words(target.locality.split(",").at(-1) ?? "");
          if (city)
            choices = exact.filter((row) => {
              const detail = row.querySelector<HTMLElement>(
                ".AddressListModal__search-result-description",
              );
              return (
                detail && words(label(detail).split(",")[0] ?? "") === city
              );
            });
        }
      }
      if (target.provider === "blinkit")
        choices = rows.filter(
          (row) =>
            blinkitRow(row) &&
            !binds(
              row.closest("button,[role=button]") ??
                row.closest(blinkitList) ??
                row,
            ) &&
            // The user's own places look like results, and are never pressed.
            !stoodBefore(row, wholeRow(row, rows), stood) &&
            !zeptoStood(row, beforeTyping) &&
            !blinkitOwnHeading(row) &&
            !ownRow(row, rows, ""),
        );
      // No list of their own seen, or it still stands there: what comes now may be (more of) that list.
      // Only a proven guest has none.
      if (
        choices.length &&
        maybeSignedIn() &&
        (!ownListed ||
          // Also below the screen.
          !!document.querySelector(ownPlaces) ||
          rows.some(
            (row) =>
              namesPlace(row) && stoodBefore(row, wholeRow(row, rows), stood),
          ))
      )
        return finish("manual");
      // At JioMart this is the search for a PIN: by name it was asked above.
      if (target.provider === "instamart" || target.provider === "jiomart")
        choices = choices.filter(
          (row) =>
            !ownRow(row, rows, beforeTyping) &&
            !stoodBefore(row, wholeRow(row, rows), stood),
        );
      // A mark on Zepto's row makes it no search result.
      if (target.provider === "zepto" && !unmarked)
        choices = choices.filter(
          (row) =>
            !stoodBefore(row, wholeRow(row, rows), stood) &&
            !zeptoStood(row, beforeTyping) &&
            !zeptoOwnHeading(row) &&
            !ownRow(row, rows, ""),
        );
      // Only an address row is pressed: nothing that agrees to something.
      const found = choices.length;
      choices = choices.filter((row) => {
        // A word beside the address speaks for the row, too.
        const said = saying(wholeRow(row, rows), target.locality);
        return (
          !refuses.test(said) &&
          !leadsOff.test(said) &&
          !/\b(?:edit|delete|remove|add new)\b/i.test(said)
        );
      });
      // JioMart's row with our area's full name goes before one named by its stage.
      if (byName) {
        const full = choices.filter(
          (row) => partsBare(row)[0] === chosenPlace().area,
        );
        if (full.length) choices = full.slice(0, 1);
      }
      // Rows with exactly our area's name in our city are one place, whatever sector each shows: the first will do.
      // They go before one with our area in two parts. That one, or one named by its stage, has to be the only one.
      if (unmarked) {
        const full = choices.filter((row) => {
          const parts = partsBare(row);
          return wholeBlock(parts) === parts;
        });
        if (full.length) choices = full.slice(0, 1);
      } else if (
        suggested &&
        choices.every((row) => shownPlace(row)[0] === chosenPlace().area)
      )
        choices = choices.slice(0, 1);
      if (choices.length > 1 || (found && !choices.length))
        return finish("manual");
      const choice = unmarked
        ? visible(`${zeptoPicker} *`).find((el) => el === choices[0])
        : choices[0];
      if (
        !rows.length &&
        field &&
        query === target.pin &&
        !applied &&
        // No other store was seen with a button for the PIN: one that stands there may take a saved address.
        target.provider === "instamart"
      ) {
        const root = dialogs[0] ?? field.closest("form") ?? field.parentElement;
        if (root && !root.matches("body,html,main")) {
          const buttons = visible("button,[role=button]", root).filter(
            (el) =>
              /^(?:(?:apply|check|submit|confirm|search|go)(?: (?:pin ?code|location|address))?|(?:pin ?code|location|address|perform|submit|start) search)$/i.test(
                (el.getAttribute("aria-label") || el.textContent || "").trim(),
              ) && !el.closest("a"),
          );
          if (buttons.length === 1 && buttons[0] && pressable(buttons[0])) {
            // Such a button may stand on a saved address: it is the user's.
            if (
              /\bconfirm\b|\b(?:submit|apply|go) (?:location|address)\b/.test(
                words(label(buttons[0])),
              )
            )
              return verdict("manual");
            if (costs.test(saying(root, target.locality)))
              return verdict("manual");
            applied = true;
            if (__DEV__) trace("apply");
            if (!press(buttons[0], "step", choosing)) return verdict("manual");
          }
        }
      }
      if (choice && choice === stable && pressable(choice)) {
        if (
          choice.closest("a,form") ||
          choice.matches('[type="submit"],[type="reset"]') ||
          choice.querySelector("button,a,[role=button]") ||
          /\b(edit|delete|remove|add new)\b/i.test(choice.textContent ?? "") ||
          // Asked of the one row that is left, not of each: beside a row of the user's own it may be theirs, too.
          ((target.provider === "instamart" ||
            (target.provider === "zepto" && !unmarked)) &&
            (!resultRow(choice, rows) || stoodThere(choice, placesBefore)))
        )
          return finish("manual");
        selected = true;
        if (__DEV__) {
          // As the user counts them, from 0: the list here begins with ours.
          const top = (row: Element) => row.getBoundingClientRect().top;
          trace("choose", rows.filter((row) => top(row) < top(choice)).length);
        }
        elsewhere = false;
        // The press goes to the name in Blinkit's row: seen to work there.
        const name = visible(
          '[class*="LocationSearchList__LocationLabel"]',
          choice,
        )[0];
        // Nothing says which part of Minutes' row listens, so the press goes where a finger would.
        const part = minutes ? underMiddle(choice) : name;
        if (!press(part ?? choice, "step", choosing)) return verdict("manual");
      }
      stable = choice;
    } else if (
      selected &&
      !confirmed &&
      // Minutes and JioMart confirm on their map only. Blinkit takes a row at once: a button there is on a saved address.
      !minutes &&
      // Zepto asks for its own "Confirm Action" only: another button may take one of the user's own addresses.
      !["blinkit", "jiomart", "zepto"].includes(target.provider) &&
      dialogs.length === 1 &&
      dialogs[0]
    ) {
      const buttons = visible(
        "button[type=button],[role=button]",
        dialogs[0],
      ).filter(
        (el) =>
          /^(confirm location|use this location|deliver here)$/i.test(
            el.textContent?.trim() ?? "",
          ) && !el.closest("form,a"),
      );
      if (
        buttons.length === 1 &&
        buttons[0] &&
        // The store may still take our result by itself.
        cardIsOurs(buttons[0]) &&
        pressable(buttons[0])
      ) {
        // BigBasket shows the place it is about to take on the button's card.
        if (
          costs.test(saying(dialogs[0], target.locality)) ||
          showsOtherPin(dialogs[0]) ||
          (target.provider === "bigbasket" && !onOurCard(buttons[0]))
        )
          return verdict("manual");
        confirmed = true;
        if (__DEV__) trace("confirm");
        if (!press(buttons[0], "step")) return verdict("manual");
      }
    }
    setTimeout(step, 300);
  }
  if (
    target.provider !== "bigbasket" ||
    typeof MutationObserver === "undefined" ||
    target.check
  )
    return step();
  let started = false;
  const inspect = () => {
    if (started) return;
    started = true;
    observer.disconnect();
    step();
  };
  const observer = new MutationObserver(() => {
    if (
      deliveryChips(header).length ||
      visible('[role=dialog],input[placeholder*="pin" i]').length
    )
      inspect();
  });
  observer.observe(document.documentElement, {
    childList: true,
    subtree: true,
    characterData: true,
  });
  setTimeout(inspect, 3500);
}
