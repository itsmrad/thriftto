// The cover's own answer to "is this the sign-in form?": the WHOLE page must be
// one of two known steps, and anything else on it is named, so we learn it. The
// tap stop does not use this file.
import { deep, ownText, shown } from "./login-dom.ts";

// Everything the number step shows. From the saved sign-in component
// (sso-login, its render function), inside the page (authentication) and the
// app's frame (app); path "/" from the router. Its header (sso-header), icons
// and helpers aren't saved, so a header is an unknown until somebody saves it.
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
  // The bot check's own badge. The saved page loads it (its last script).
  [
    "body > .grecaptcha-badge, .grecaptcha-badge > .grecaptcha-logo, .grecaptcha-badge > .grecaptcha-error",
    "",
  ],
  ['.grecaptcha-logo > iframe[src^="https://www.google.com/recaptcha/"]', ""],
];
const FIELD = ".sso__phone";
const NEXT = ".sso__cta";
// The only button text the saved files show for signing in.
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

// What to call an unknown element: its label, never what is typed in a field.
// Digits are masked: a label may repeat the number.
function label(el: Element) {
  const words =
    el.getAttribute("aria-label") ||
    (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)
      ? /^(submit|button)$/.test((el as HTMLInputElement).type)
        ? el.getAttribute("value")
        : `field ${(el as HTMLInputElement).type}`
      : el.textContent) ||
    "";
  const kind = `${el.tagName.toLowerCase()} ${el.getAttribute("class") ?? ""}`;
  return `${words.replace(/\s+/g, " ").trim().slice(0, 40) || "no text"} (${kind.trim().slice(0, 40)})`
    .replace(/\d/g, "•")
    .replace(/["\\]/g, "'");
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
  const one = [FIELD, NEXT, ".sso__title", ".sso__phone__code"].every(
    (what) => all.filter((el) => el.matches(what)).length === 1,
  );
  const ready =
    one &&
    [FIELD, NEXT].every((what) =>
      all.some((el) => el.matches(what) && onTop(el)),
    );
  return { ready, unknown };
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
  return { ready: fields.length > 0 && fields.every(onTop), unknown };
}

// The code step counts only after the number step, in the same document.
let sawNumberStep = false;

export function signInStep(): { form: boolean; unknown: string } {
  const all = deep().filter(visible);
  if (location.pathname !== "/")
    return { form: false, unknown: "another page" };
  const number = all.some(
    (el) => el.matches(FIELD) || el.id === "phone-number",
  );
  const { ready, unknown } =
    number || !sawNumberStep ? numberStep(all) : codeStep(all);
  const form = ready && !unknown.length;
  if (form && number) sawNumberStep = true;
  // Only the outermost of what is unknown, a few of them.
  const outer = unknown.filter(
    (el) => !unknown.some((other) => other !== el && other.contains(el)),
  );
  return { form, unknown: outer.slice(0, 5).map(label).join(" | ") };
}
