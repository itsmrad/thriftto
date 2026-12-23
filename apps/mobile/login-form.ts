// The cover's own answer to "is this the sign-in form?": the WHOLE page must be
// one of two known steps, and anything else on it is named, so we learn it. The
// tap stop does not use this file.
import { deep, ownText, shown } from "./login-dom.ts";

// Everything the number step shows. Names and texts here
// are what we recognise the form by. We don't know the real page's header or its
// code step, so a header is an unknown until somebody has seen it.
// [what, its own text, may take taps]
const NUMBER_STEP: [string, string | RegExp, boolean?][] = [
  ["html", ""],
  ["body", ""],
  ["body > .sso-app", ""],
  [".sso-app > .sso__wrapper", ""],
  [".sso__wrapper > .sso__wrapper", ""],
  [".sso__wrapper > .sso", ""],
  [".sso > .sso__content", ""],
  [".sso__content > .sso__title", "Enter your mobile number"],
  [
    ".sso__content > .sso__sub-title",
    "A 4-digit OTP will be sent on SMS",
    true,
  ],
  [".sso__content > .sso__phone__wrapper", ""],
  [".sso__phone__wrapper > .country-code__wrapper", ""],
  [".country-code__wrapper > .country-code", "", true],
  ['.country-code > img[alt="Country"]', ""],
  [".country-code > svg, .country-code > svg *", ""],
  [".sso__phone__wrapper > .sso__phone__code", /^\+\d{1,3}$/],
  [
    '.sso__phone__wrapper > input#phone-number.sso__phone[type="tel"]',
    "",
    true,
  ],
  [".sso__phone__wrapper > .sso__clear", "", true],
  [".sso__clear > .sso__clear-icon", ""],
  [".sso__clear-icon > svg, .sso__clear-icon > svg *", ""],
  [".sso > .sso__cta", "Next", true],
  // The bot check's own badge.
  [
    "body > .grecaptcha-badge, .grecaptcha-badge > .grecaptcha-logo, .grecaptcha-badge > .grecaptcha-error",
    "",
  ],
  ['.grecaptcha-logo > iframe[src^="https://www.google.com/recaptcha/"]', ""],
];
const FIELD = ".sso__phone";
const NEXT = ".sso__cta";
// The only button text we know for signing in.
const LABELS = ["Next"];

const TAPPED = /^(click|dblclick|auxclick|contextmenu|pointer|mouse|touch|key)/;
const tapped = new WeakSet<EventTarget>();
// Notes which elements the page listens on for taps. Called before its scripts.
export function noteListeners() {
  const add = EventTarget.prototype.addEventListener;
  EventTarget.prototype.addEventListener = function (
    this: EventTarget | undefined,
    ...args: Parameters<typeof add>
  ) {
    if (this && TAPPED.test(String(args[0]))) tapped.add(this);
    return add.apply(this ?? window, args);
  };
}

const NAMES =
  "[role],[aria-label],[aria-labelledby],[tabindex],[contenteditable],[href],[formaction]";
function listens(el: Element) {
  if (tapped.has(el)) return true;
  for (const type of ["click", "pointerdown", "pointerup", "mousedown"])
    if ((el as unknown as Record<string, unknown>)[`on${type}`]) return true;
  return ["mouseup", "touchstart", "touchend"].some(
    (type) => (el as unknown as Record<string, unknown>)[`on${type}`],
  );
}

const visible = (el: Element) => {
  const { width, height } = el.getBoundingClientRect();
  return width > 0 && height > 0 && shown(el);
};

function onTop(el: Element) {
  const { left, top, width, height } = el.getBoundingClientRect();
  const hit = document.elementFromPoint(left + width / 2, top + height / 2);
  return hit === el;
}

// Digits are masked, and anything like an e-mail address: a text may repeat what
// was typed.
export const mask = (words: string) =>
  words
    .replace(/\s+/g, " ")
    .replace(/\S*@\S*/g, "•")
    .replace(/\d/g, "•")
    .replace(/["\\]/g, "'")
    .trim();

const FIELDS = "input,textarea,select,output,[contenteditable]";
// What to call an unknown element: its kind and its label, never what is in a
// field, nor the text of something that has a field in it. "named": what is
// inside it has a name of its own in the line.
function label(el: Element, named: boolean) {
  const type = (el as HTMLInputElement).type;
  const button = /^(submit|button|reset)$/.test(type);
  const field = !!el.closest(FIELDS) && !button;
  const given =
    el.getAttribute("aria-label") || el.getAttribute("placeholder") || "";
  const inside =
    named || el.querySelector(FIELDS) ? "" : (el.textContent ?? "");
  const words = field
    ? `field ${type ?? "text"} ${given}`
    : given ||
      (el.tagName === "INPUT" ? el.getAttribute("value") : "") ||
      ownText(el) ||
      inside;
  const kind = `${el.tagName.toLowerCase()} ${el.getAttribute("class") ?? ""}`;
  return `${mask(words ?? "").slice(0, 40) || "no text"} (${mask(kind).slice(0, 40)})`;
}

// All of them, so that one look tells us everything. Of a picture only the
// picture, and the same name only once.
function names(unknown: Element[]) {
  const all = unknown
    .filter((el) => !el.parentElement?.closest("svg"))
    .map((el) =>
      label(
        el,
        unknown.some((other) => other !== el && el.contains(other)),
      ),
    );
  const once = [...new Set(all)];
  return once.map((name) => {
    const times = all.filter((other) => other === name).length;
    return times > 1 ? `${name} ${"×".repeat(Math.min(times, 9))}` : name;
  });
}

function numberStep(all: Element[]) {
  const unknown = all.filter((el) => {
    const known = NUMBER_STEP.find(([what]) => el.matches(what));
    if (!known) return true;
    const [, words, taps] = known;
    if (/^(HTML|BODY)$/.test(el.tagName)) return false;
    const own = ownText(el);
    return (
      (typeof words === "string" ? own !== words : !words.test(own)) ||
      (!taps && listens(el)) ||
      el.matches(NAMES)
    );
  });
  const wrong = [FIELD, NEXT, ".sso__title", ".sso__phone__code"]
    .map((what) => [what, all.filter((el) => el.matches(what)).length] as const)
    .filter(([, count]) => count !== 1)
    .map(
      ([what, count]) => `${count ? "more than one" : "not there"}: ${what}`,
    );
  if (!wrong.length)
    for (const what of [FIELD, NEXT])
      if (!all.some((el) => el.matches(what) && onTop(el)))
        wrong.push(`something lies on ${what}`);
  return { wrong, unknown };
}

const CONTROL =
  "button,a,area,input,select,textarea,summary,label,option,iframe,frame,object,embed,video,audio,dialog";
function codeStep(all: Element[]) {
  const pointer = (el: Element | null) =>
    !!el && getComputedStyle(el).cursor === "pointer";
  const controls = all.filter(
    (el) =>
      !/^(HTML|BODY)$/.test(el.tagName) &&
      !el.matches(".grecaptcha-badge, .grecaptcha-badge *") &&
      (el.matches(`${CONTROL},${NAMES}`) ||
        listens(el) ||
        (pointer(el) && !pointer(el.parentElement))),
  );
  const isField = (el: Element) =>
    el.matches(".sso__wrapper input") &&
    /^(tel|number|text|password)$/.test((el as HTMLInputElement).type);
  const fields = controls.filter(isField) as HTMLInputElement[];
  const digits =
    fields.length >= 4 &&
    fields.length <= 6 &&
    fields.every((el) => el.maxLength === 1);
  const unknown = controls.filter((el) => {
    if (isField(el)) return !(fields.length === 1 || digits);
    if (!el.closest(".sso__wrapper") || el.childElementCount) return true;
    if (el.matches("[role],[href],[formaction]")) return true;
    const names = [
      ownText(el),
      el.getAttribute("aria-label"),
      el.getAttribute("title"),
      el.getAttribute("value"),
    ].filter(Boolean) as string[];
    return !names.length || !names.every((name) => LABELS.includes(name));
  });
  const wrong = !fields.length
    ? ["not there: a code field"]
    : fields.every(onTop)
      ? []
      : ["something lies on the code field"];
  return { wrong, unknown };
}

// The code step counts only after the number step, in the same document.
let sawNumberStep = false;

export function signInStep(): { form: boolean; unknown: string } {
  const all = deep().filter(visible);
  if (location.pathname !== "/")
    return {
      form: false,
      unknown: `another page: ${location.pathname.replace(/[^/a-z-]+/gi, "•").slice(0, 40)}`,
    };
  const number = all.some(
    (el) => el.matches(FIELD) || el.id === "phone-number",
  );
  const { wrong, unknown } =
    number || !sawNumberStep ? numberStep(all) : codeStep(all);
  const form = !wrong.length && !unknown.length;
  if (form && number) sawNumberStep = true;
  return { form, unknown: [...wrong, ...names(unknown)].join(" | ") };
}
