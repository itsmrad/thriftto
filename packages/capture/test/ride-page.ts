/**
 * A made-up fare page with only the shape the reader needs, and every card that ever made an
 * earlier reader give a wrong fare. Every word and fare is made up,
 * but for the few marks the reader looks for.
 */
import { parseHTML } from "linkedom";

export const PICKUP =
  "Lime Street, 4th Cross, Old Quarter, Bengaluru, Karnataka 560001, India";
export const DROP = "Fern Park, Bengaluru, Karnataka 560038, India";

export type Shown = [from: number, to: number] | null;
/** The vehicle each case changes, and what its card says before that. */
export const TARGET = "Bike";
export const PRICE = "₹ 64 - ₹ 83";
export const OTHERS: [name: string, price: string, shown: Shown][] = [
  ["Big Cab", "₹ 1,310 - ₹ 1,385", [1310, 1385]],
  ["Auto", "₹ 143 - ₹ 169", [143, 169]],
];

export const header = (name: string, more = "") =>
  `<div class="card-header-wrap"><div class="service-icon-dimension"><img src="/x.svg" alt="" class="service-icon-dimension"></div><div class="card-content"> ${name} </div>${more}</div>`;
export const card = (name: string, rest: string) =>
  `<div class="card-wrap">${header(name)}${rest}</div><div class="tag"></div>`;

const inputs = (pickup: string, drop: string) =>
  `<input type="text" placeholder="A pickup" name="pickup" value="${pickup}"><input type="text" name="drop" placeholder="A drop" value="${drop}">`;

/** `cards` is everything after "Select service". */
export function farePage(cards: string, pickup = PICKUP, drop = DROP) {
  return `<!doctype html><html lang="en"><body><div class="menu"><div>Hello</div><div>+91</div><div>Menu</div><div>Logout</div></div><div class="unup-home">${inputs(pickup, drop)}<div class="eta-wrapper"><div class="rounded-wrapper fare-estimate-wrapper"><div class="select-service">Select service</div>${cards}</div><div class="booking-option-wrap"><div class="cash-payment"> Later </div><button class="next-button"> Continue Booking </button></div></div></div></body></html>`;
}

/** The whole page with `target` in place of the bike's card. */
export const pageWith = (target: string) =>
  farePage(
    card("Big Cab", "<div>₹ 1,310 - ₹ 1,385</div>") +
      target +
      card("Auto", "<div>₹ 143 - ₹ 169</div>"),
  );
export const FULL = pageWith(card(TARGET, `<div>${PRICE}</div>`));

/** The same page before its fares are drawn, and without service. */
export const WAITING = `<!doctype html><html lang="en"><body><div>Logout</div><div class="unup-home">${inputs(PICKUP, DROP)}</div></body></html>`;
export const NO_SERVICE_PAGE = WAITING.replace(
  "</body>",
  "<div><h4>Sorry</h4><p>Made up: no services are found for this route today.</p><button>Close</button></div></body>",
);

export const parse = (html: string) =>
  parseHTML(html).document as unknown as Document;

/** After the header: what the card holds, and the fare a person would see there, if one. */
const AFTER_HEADER: [html: string, shown: Shown][] = [
  // Round 1: half a range, and a fare looked for in the card's joined text.
  ["<div>₹ 64 - ₹ </div>", null],
  ["<div>₹ 64 - 83</div>", null],
  ['<div class="old">₹ 97 - ₹ 120</div> <div>₹ 64 - ₹ 83</div>', [64, 83]],
  ["<div>₹ 64 - ₹ 83</div><div>5 mins</div>", [64, 83]],
  ["<div>₹ 64</div><div>4 mins</div>", [64, 64]],
  ["<div>₹ 20 off</div>", null],
  ["<div>₹ 64.83</div>", null],
  ["<div><s>₹ 64 - ₹ 83</s></div>", null],
  ["<div>₹ 12/km</div>", null],
  // Round 2: a neighbour's digits joined to the fare.
  ["<div>₹ 64</div><div>4</div>", [64, 64]],
  ["<div>₹ 64 - ₹ 83</div><div>4</div>", [64, 83]],
  ["<div>₹ 64</div><div>83</div>", [64, 64]],
  ["<div>₹ 64<sup>83</sup></div>", null],
  ["<div>₹ 64 - ₹ 83<sup>50</sup></div>", null],
  ['<div>₹ 64 - ₹ 83</div><span aria-hidden="true">0</span>', [64, 83]],
  ['<div>₹ 64</div><img alt="" src="/x.svg">4', [64, 64]],
  ["<s>₹ 97 - </s>₹ 83", null],
  ["<div>₹ 20</div>- ₹ 64", null],
  ["<div>₹ 64 - <span>₹ 83</span></div>", [64, 83]],
  ["<div><span>₹ 64</span> - ₹ </div>", null],
  ["<div><span>₹ 64</span> - <span>83</span></div>", null],
  ["<div><span>₹ 64</span><span>.83</span></div>", null],
  ["<div><span>₹ 20</span> off</div>", null],
  ["<div>₹ 20</div><div>off</div>", null],
  ["<div>Save up to <span>₹ 50</span></div>", null],
  ["<div><b>₹ 30</b> cashback</div>", null],
  ["<div>Starting <span>₹ 30</span></div>", null],
  ["<div>₹ 64,83</div>", null],
  ["<div>₹ 6,4</div>", null],
  // Round 3: hidden or struck by a class, a style or a parent.
  ['<div class="price-prior-discount">₹ 97</div>', null],
  ['<div class="d-none">₹ 97 - ₹ 120</div>', null],
  ["<div hidden>₹ 64 - ₹ 83</div>", null],
  ['<div style="display:none">₹ 64 - ₹ 83</div>', null],
  ['<div style="opacity:0">₹ 64 - ₹ 83</div>', null],
  ['<div style="font-size:0">₹ 64 - ₹ 83</div>', null],
  ['<div aria-hidden="true">₹ 97</div>', [97, 97]],
  // Digits joined over a pickup time or header that was taken out.
  ['<div>₹ 64<b class="eta-indication">4 mins</b>2</div>', null],
  ['<div>₹ 64 - ₹ 83<span class="eta-indication">4 mins</span>2</div>', null],
  ['<div>₹ 1<span class="eta-indication">4 mins</span>2</div>', null],
  ['₹ 64<div class="eta-indication">4 mins</div>83', null],
  ['₹ 64 - ₹ 83<div class="eta-indication">4 mins</div>5', null],
  ['₹ 6<div class="card-header-wrap">x</div>4', null],
  // The last round: the fare in the pickup time, another amount in its place.
  ['<div class="eta-indication">₹ 64</div><div>₹ 20</div>', [64, 64]],
  ['<div>₹ 64<span class="eta-indication"> - ₹ 83</span></div>', [64, 83]],
  ['<div>₹ 64<span class="eta-indication">5</span></div>', null],
  // What a reader of text alone can't see.
  ["<div>₹ &#x202E;123</div>", null],
  ['<bdo dir="rtl">₹ 123</bdo>', null],
  ['<div dir="rtl">₹ 123</div>', null],
  ['<div>₹ 64<input value="5"></div>', null],
  ['<div>₹ 64<img src="/x.svg" alt="5"></div>', null],
  ["<details><div>₹ 64</div></details>", null],
  ["<div>₹ 64<!-- -->4</div>", [644, 644]],
  // Odd amounts, and two fares for one vehicle.
  ["<div>₹ 83 - ₹ 64</div>", null],
  ["<div>₹ 0 - ₹ 83</div>", null],
  ["<div>₹ 064</div>", null],
  ["<div>₹ -64</div>", null],
  ["<div>₹ 7</div>", null],
  ["<div>₹ 20,001</div>", null],
  ["<div>₹ ６４</div>", null],
  ["<div>₹ ६४</div>", null],
  ["<div>₹ 64⁹</div>", null],
  ["<div>From ₹ 64</div>", null],
  ["<div>+ ₹ 64</div>", null],
  ["<div>₹ 64*</div>", null],
  ["<div>₹ 64 - ₹ 83 - ₹ 99</div>", null],
  ["<div>₹ 64 - ₹ 83</div><div>₹ 64 - ₹ 83</div>", null],
  ["<div>Rs 64</div>", null],
  ["", null],
];

/** The whole card, where the header itself is part of the fault. */
const WHOLE_CARD: [html: string, shown: Shown][] = [
  [
    `<div class="card-wrap"><div class="card-header-wrap"><div class="card-content">${TARGET}</div><div>₹ 64</div></div><div>₹ 20</div></div>`,
    [64, 64],
  ],
  [
    `<div class="card-wrap"><div class="card-header-wrap"><div class="card-content">${TARGET}</div><div>₹ 64</div></div><div>₹ 83</div></div>`,
    [64, 64],
  ],
  [
    `<div class="card-wrap">${header(TARGET, '<div class="eta-indication">₹ 64</div>')}<div>₹ 20</div></div>`,
    [64, 64],
  ],
  [`<del>${card(TARGET, `<div>${PRICE}</div>`)}</del>`, null],
  [
    `<div style="display:none">${card(TARGET, `<div>${PRICE}</div>`)}</div>`,
    null,
  ],
  [
    `<div class="card-wrap d-none">${header(TARGET)}<div>${PRICE}</div></div>`,
    null,
  ],
  // The same vehicle twice, with two fares.
  [card(TARGET, "<div>₹ 64</div>") + card(TARGET, "<div>₹ 83</div>"), null],
  // An amount in the label under the card.
  [
    `<div class="card-wrap">${header(TARGET)}<div>₹ 97</div></div><div class="tag">Pay ₹ 64</div>`,
    [64, 64],
  ],
];

export const OLD_CASES: [html: string, shown: Shown][] = [
  ...AFTER_HEADER.map(([html, shown]): [string, Shown] => [
    card(TARGET, html),
    shown,
  ]),
  ...WHOLE_CARD,
];
