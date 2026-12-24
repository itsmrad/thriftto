/**
 * A made-up booking page with only the shape the reader needs, written by hand: open shadow roots
 * inside each other, a list of rows, and a sheet over it. Every place, vehicle but the common
 * words, and amount is made up. The same text is a page for a browser.
 */
import { parseHTML } from "linkedom";

export const PICKUP = "Lime Street, Old Quarter, Bengaluru";
export const DROP = "Fern Park, North End, Bengaluru";

const part = (tag: string, inner: string, more = "") =>
  `<${tag}${more}><template shadowrootmode="open"><style>[hidden]{display:none !important}.available-false>.av-time,.available-true>.av-wait{display:none}</style>${inner}</template></${tag}>`;

const place = (type: string, name: string) =>
  part(
    "ola-location-input",
    `<div class="card"><div class="left text label">X</div><div class="right h-full text value"${name ? "" : " hidden"}>${name}</div><div class="right h-full text placeholder"${name ? " hidden" : ""}>Somewhere</div></div>`,
    ` type="${type}"`,
  );

/** The price slot as the page draws it: the amount, then a grey bar while it is asked for. */
export const slot = (price: string, asking = false) =>
  `<span class="text value price"><span${asking ? " hidden" : ""}>${price}</span><span class="shimmer"${asking ? "" : " hidden"}></span></span>`;

export const row = (name: string, price = slot(""), wait = "3 min") =>
  `<div class="row cab-row ptr"><div class="left cab-icon"><div class="pricing-icon-holder" hidden></div><img alt="${name}"><div class="cab-eta available-${wait !== ""}"><span class="av-time">${wait}</span><span class="av-wait"><img alt="..."></span></div></div><div class="middle"><div class="text value cab-name">
      ${name}
      ${price}</div><div class="desc">Made-up words, 4 seats, ₹50 off</div></div></div><div class="divider center"></div>`;

export const GREY = `<div class="row cab-row"><div class="left"><div class="icon-placeholder shimmer"></div></div><div class="middle holder"><div class="text-placeholder title shimmer"></div></div></div>`;
export const ROWS =
  row("Auto", slot("₹142")) +
  row("Bike", slot("₹64 - ₹83"), "1 min") +
  row("Prime Sedan", slot("₹1,310"), "");

type Page = {
  rows?: string;
  who?: "in" | "out" | "asking";
  pickup?: string;
  drop?: string;
  when?: string;
  error?: string;
  /** Beside the list, in the outermost part. */
  more?: string;
  /** On the box around all of it. */
  home?: string;
};

export function olaPage({
  rows = ROWS,
  who = "in",
  pickup = PICKUP,
  drop = DROP,
  when = "NOW",
  error = "",
  more = "",
  home = "",
}: Page = {}) {
  const cabs = part(
    "ola-cabs",
    `<div class="card when-${when}">${rows}</div><div${who === "in" ? " hidden" : ""} class="desc text-center">Please log in to check exact prices.</div>`,
  );
  const local = part(
    "ola-home-local",
    place("to", drop) + (error ? "" : `<div>${cabs}</div>`),
  );
  const sheet = part(
    "ola-bottom-sheet",
    `<div style="position:fixed;inset:0;z-index:9999"><button>Go to the app</button><button>Continue on web</button></div>`,
  );
  const inner = part(
    "ola-home",
    place("from", pickup) + local + error + sheet,
    home,
  );
  const header = { in: '<div id="loggedIn"></div>', asking: "" };
  return `<!doctype html><html><head></head><body>${part("ola-app", `<header>${who === "out" ? '<span id="login"> LOG IN </span>' : header[who]}</header>${inner}${more}`)}</body></html>`;
}

export const NO_SERVICE_BLOCK = `<div class="error-block"><div class="row no-service"><div class="title">MADE UP</div><div class="sub-title">Not here.</div></div></div>`;
export const dialog = (words: string, hidden = false) =>
  part(
    "ola-dialog",
    `<div class="dialog"${hidden ? " hidden" : ""}>${words}</div>`,
  );

/** The markup as a browser would open it: linkedom leaves such a template closed. */
export function parse(html: string) {
  const { document } = parseHTML(html);
  const open = (root: {
    querySelectorAll: typeof document.querySelectorAll;
  }) => {
    for (;;) {
      const [template] = root.querySelectorAll("template[shadowrootmode]");
      if (!template) return;
      const host = template.parentElement;
      const inner = template.innerHTML;
      template.remove();
      if (!host) return;
      const shadow = host.attachShadow({ mode: "open" });
      shadow.innerHTML = inner;
      open(shadow);
    }
  };
  open(document);
  return document as unknown as Document;
}
