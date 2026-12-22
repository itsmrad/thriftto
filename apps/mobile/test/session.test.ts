import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { parseHTML } from "linkedom";
import { acceptCapture, PROVIDERS, type Provider } from "../capture.ts";
import { observeSession } from "../session.ts";
import { logSessionTrace, sessionRegion } from "../session-trace.ts";

const fixtures: Record<Provider, [string, string]> = {
  blinkit: [
    '<div class="ProfileButton__Text">Account</div>',
    '<div class="ProfileButton__Text">Login</div>',
  ],
  zepto: [
    '<span data-testid="account-btn">My account</span>',
    '<span data-testid="login-btn">login</span>',
  ],
  instamart: [
    '<button data-testid="profile">Profile</button>',
    '<button data-testid="login">Sign in</button>',
  ],
  "amazon-now": [
    '<span id="nav-greeting">Hello, REDACTED</span>',
    '<span id="nav-greeting">Hello, sign in</span>',
  ],
  "flipkart-minutes": [
    '<div>REDACTED</div><ul hidden><a href="/account/?ref=test">My Profile</a></ul>',
    '<a href="/account/login">Login</a>',
  ],
  bigbasket: [
    '<button data-testid="userMenu">My Account</button>',
    '<button data-testid="loginButton">Login/Sign Up</button>',
  ],
  jiomart: [
    '<span class="Header__user">My profile</span>',
    '<span class="Header__login">Sign In</span>',
  ],
};

for (const provider of PROVIDERS) {
  const [account, login] = fixtures[provider];
  function detect(html: string, accountPage = false) {
    const { document } = parseHTML(
      `<html><body><header>${html}</header><footer><a href="/profile">My Account</a></footer></body></html>`,
    );
    for (const node of document.querySelectorAll("*"))
      Object.assign(node, {
        getBoundingClientRect: () => ({ width: 20, height: 20 }),
      });
    return observeSession(document, provider, accountPage);
  }
  test(`${provider}: a profile icon is not a session, but the account menu can provide proof`, () => {
    assert.equal(
      detect('<a href="/account" aria-label="Profile"><svg></svg></a>'),
      undefined,
    );
    assert.equal(
      detect('<div class="user-account"><div>Log out</div></div>', true),
      "signed-in",
    );
    assert.equal(detect("<div><svg></svg>Logout</div>", true), "signed-in");
    assert.equal(detect("<div hidden>Log out</div>", true), undefined);
    assert.equal(
      detect("<div>Log out</div><button>Login</button>", true),
      "guest",
    );
    if (provider === "flipkart-minutes") {
      assert.equal(
        detect("<div>Edit Profile</div><a>Saved Addresses</a>", true),
        "signed-in",
      );
      assert.equal(detect("<a>Saved Addresses</a>", true), undefined);
    }
  });
  // Only these two have a marker a guest never sees.
  const marked = provider === "amazon-now" || provider === "flipkart-minutes";
  test(`${provider}: ${marked ? "a named account marker is signed in" : "an account button alone is not known"}`, () =>
    assert.equal(detect(account), marked ? "signed-in" : undefined));
  test(`${provider}: a log out control is signed in`, () =>
    assert.equal(detect("<button>Log out</button>"), "signed-in"));
  test(`${provider}: login control indicates guest even with prices`, () =>
    assert.equal(detect(`${login}<div>₹42</div>`), "guest"));
  test(`${provider}: a sign-in control wins; hidden or missing evidence is not a session`, () => {
    assert.equal(detect(account + login), "guest");
    assert.equal(
      detect(`<div hidden>${account}</div><div>₹42</div>`),
      undefined,
    );
  });
}
// Constructed except where said. No store account data.
function read(provider: Provider, body: string) {
  const { document } = parseHTML(`<html><body>${body}</body></html>`);
  for (const node of document.querySelectorAll("*"))
    Object.assign(node, {
      getBoundingClientRect: () => ({ width: 20, height: 20 }),
    });
  return observeSession(document, provider);
}
// The link is as captured from Amazon signed out; the avatar is as the walk saw it.
const signInLink =
  '<a id="nav-logobar-greeting" href="/ap/signin">Sign in ›</a>';
const avatar =
  '<a id="nav-button-avatar" href="/gp/css/homepage.html" aria-label="your account"></a>';

test("Amazon Now: a sign-in link beats the account avatar", () => {
  for (const header of [signInLink, `<header>${signInLink}</header>`])
    assert.equal(read("amazon-now", header + avatar), "guest");
});
test("Amazon Now: the account avatar alone is not proof", () =>
  assert.equal(read("amazon-now", `<header>${avatar}</header>`), undefined));
test("Amazon Now: a greeting by name is signed in", () =>
  assert.equal(
    read(
      "amazon-now",
      `<a id="nav-logobar-greeting" href="/gp/css/homepage.html">Hello, Asha ›</a>${avatar}`,
    ),
    "signed-in",
  ));
test("Amazon Now: Amazon's sign-in page is signed out", () => {
  const page = readFileSync(
    new URL(
      "../../../packages/capture/test/fixtures/shop-amazon-signin.html",
      import.meta.url,
    ),
    "utf8",
  );
  const body = page.slice(page.indexOf("<body>") + 6, page.indexOf("</body>"));
  assert.equal(read("amazon-now", body), "guest");
});
test("a page with no header is not known, for every store", () => {
  for (const provider of PROVIDERS)
    assert.equal(read(provider, "<div>₹42</div>"), undefined, provider);
});
test("a plain account link in the header is not proof, for any store", () => {
  for (const provider of PROVIDERS)
    for (const label of ["My Account", "My Orders", "My Profile"])
      assert.equal(
        read(provider, `<header><a href="/account">${label}</a></header>`),
        undefined,
        `${provider} ${label}`,
      );
});
test("Flipkart Minutes: an account chip without a name is not proof", () => {
  for (const label of ["My Account", "Profile", "My Orders"])
    assert.equal(
      read("flipkart-minutes", `<a href="/account/">${label}</a>`),
      undefined,
      label,
    );
});
test("jiomart: a greeting on the account button is not proof", () =>
  assert.equal(
    read("jiomart", '<span class="Header__user">Hi, Asha</span>'),
    undefined,
  ));
test("session traces mask untrusted labels, text, attributes and links on both sides of the bridge", (t) => {
  const { document } = parseHTML(
    '<header><a href="/account/PRIVATE" role="PRIVATE" aria-label="Hello, PRIVATE">PRIVATE</a><button>Login</button></header>',
  );
  for (const node of document.querySelectorAll("*"))
    Object.assign(node, {
      getBoundingClientRect: () => ({ width: 30, height: 20, top: 10 }),
    });
  const rows = sessionRegion(document);
  assert.doesNotMatch(JSON.stringify(rows), /PRIVATE/);
  assert.match(JSON.stringify(rows), /login/);
  const log = t.mock.method(console, "log", () => {});
  const dev = globalThis as typeof globalThis & { __DEV__?: boolean };
  const previous = dev.__DEV__;
  try {
    dev.__DEV__ = false;
    logSessionTrace("blinkit", JSON.stringify(rows));
    assert.equal(log.mock.callCount(), 0);
    dev.__DEV__ = true;
    logSessionTrace(
      "blinkit",
      JSON.stringify([...rows, Array(5).fill("PRIVATE")]),
    );
    assert.equal(log.mock.callCount(), 1);
    assert.doesNotMatch(
      JSON.stringify(log.mock.calls[0]?.arguments),
      /PRIVATE/,
    );
  } finally {
    if (previous === undefined) delete dev.__DEV__;
    else dev.__DEV__ = previous;
  }
});
test("capture rejects unexpected account details", () => {
  assert.ok(
    "error" in
      acceptCapture(
        { type: "thriftto-capture", candidates: [], session: "REDACTED" },
        "blinkit",
        new Date(),
      ),
  );
});
