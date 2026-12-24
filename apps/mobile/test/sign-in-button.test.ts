import assert from "node:assert/strict";
import test from "node:test";
import { runInNewContext } from "node:vm";
import * as bridge from "../bridge.ts";
import { coverScript } from "../capture.bundle.ts";
import { type Provider, STORES } from "../capture.ts";
import { layout } from "./layout.ts";

/** What the button's script presses on a page: the ids, innermost first. */
function pressed(provider: Provider, body: string, href?: string) {
  const page = layout(body);
  const ids: string[] = [];
  page.document.addEventListener(
    "click",
    (event) => ids.push((event.target as Element).id),
    true,
  );
  const window = {};
  const at = new URL(href ?? STORES[provider].start);
  const { href: full, origin, pathname, hash, search } = at;
  runInNewContext(bridge.openSignIn(provider, coverScript), {
    ...page,
    window,
    top: window,
    location: { href: full, origin, pathname, hash, search },
    URL,
  });
  return ids;
}
const box = 'box="340 10 40 40"';
const header = (inside: string) =>
  `<header box="0 0 400 60"><div box="10 10 250 40">Sample Area, Sample City</div>${inside}</header><main box="0 60 400 700"><p box="20 300 300 30">Milk ₹27</p></main>`;

/** The sign-in controls that session.ts knows by their marks, as they stood on wide pages. */
const known: [Provider, string][] = [
  ["blinkit", `<div class="ProfileButton__Text-a" id="in" ${box}>Login</div>`],
  ["zepto", `<span data-testid="login-btn" id="in" ${box}>login</span>`],
  ["instamart", `<button data-testid="login" id="in" ${box}>Sign in</button>`],
  [
    "bigbasket",
    `<button data-testid="loginButton" id="in" ${box}>Login/Sign Up</button>`,
  ],
  ["jiomart", `<span class="Header__login" id="in" ${box}>Sign In</span>`],
];
for (const [provider, control] of known) {
  test(`${provider}: the sign-in button opens the store's own sign-in, by its words`, () => {
    assert.deepEqual(pressed(provider, header(control)), ["in"]);
    // A query of the store's own doesn't make it another page.
    assert.deepEqual(
      pressed(provider, header(control), `${STORES[provider].start}?ref=x`),
      ["in"],
    );
    // A sheet that waits, hidden, is none.
    assert.deepEqual(
      pressed(
        provider,
        `${header(control)}<div role="dialog" hidden box="0 0 0 0"></div>`,
      ),
      ["in"],
    );
    // A second offer further down the page.
    assert.deepEqual(
      pressed(
        provider,
        `${header(control)}<button id="other" box="20 500 200 40">Login</button>`,
      ),
      ["in"],
    );
  });
  test(`${provider}: a person icon without words is known by its mark, label or address`, () => {
    for (const icon of [
      `<a href="/account" id="in" ${box}><svg></svg></a>`,
      `<a href="${new URL("/profile", STORES[provider].start)}" id="in" ${box}><svg></svg></a>`,
      `<button aria-label="Profile" id="in" ${box}><svg></svg></button>`,
      `<div aria-label="My account" id="in" ${box}><svg></svg></div>`,
    ])
      assert.deepEqual(pressed(provider, header(icon)), ["in"], icon);
  });
  test(`${provider}: the sign-in button presses nothing else`, () => {
    for (const other of [
      `<button id="x" ${box}><svg></svg></button>`,
      `<button aria-label="Cart" id="x" ${box}><svg></svg></button>`,
      `<a href="/account" id="x" ${box}>Log out</a>`,
      `<a href="/account" id="x" ${box}>Delete account</a>`,
      `<a href="/account/orders" id="x" ${box}><svg></svg></a>`,
      `<a href="https://example.com/login" id="x" ${box}>Login</a>`,
      `<form><button id="x" ${box}>Login</button></form>`,
      `<button disabled id="x" ${box}>Login</button>`,
      `<button id="x" ${box}>Login to pay</button>`,
      // Two that say the same: it isn't clear which.
      `<button id="x" ${box}>Login</button><button id="y" box="290 10 40 40">Login</button>`,
    ])
      assert.deepEqual(pressed(provider, header(other)), [], other);
    const login = `<button id="x" ${box}>Login</button>`;
    // Under a sheet, on another page, in a route of its own.
    assert.deepEqual(
      pressed(
        provider,
        `${header(login)}<div role="dialog" box="0 0 400 800" style="position:fixed;background-color:rgb(255, 255, 255)">Select your location</div>`,
      ),
      [],
    );
    // A lower sheet leaves the icon free, but it asks first.
    assert.deepEqual(
      pressed(
        provider,
        `${header(login)}<div role="dialog" box="0 600 400 200" style="position:fixed">Select your location</div>`,
      ),
      [],
    );
    const start = STORES[provider].start.replace(/\/$/, "");
    for (const href of [`${start}/checkout`, `${start}/#/cart`])
      assert.deepEqual(pressed(provider, header(login), href), [], href);
    assert.deepEqual(
      pressed(provider, `<footer box="0 700 400 90">${login}</footer>`),
      [],
    );
  });
}

test("Blinkit's icon is pressed where a finger would hit it", () => {
  assert.deepEqual(
    pressed(
      "blinkit",
      header(
        `<div class="ProfileButton__Container-a" ${box}><div id="in" ${box}><svg ${box}></svg></div></div>`,
      ),
    ),
    ["in"],
  );
});
