import assert from "node:assert/strict";
import test from "node:test";
import { parseHTML } from "linkedom";
import { acceptCapture, PROVIDERS, type Provider } from "../capture.ts";
import { observeSession } from "../session.ts";
import { logSessionTrace, sessionTrace } from "../session-trace.ts";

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
      "unclear",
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
  // Only Amazon greets by name in words a button never uses.
  const marked = provider === "amazon-now";
  test(`${provider}: ${marked ? "a greeting by name is signed in" : "an account button alone is unclear"}`, () =>
    assert.equal(detect(account), marked ? "signed-in" : "unclear"));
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
function read(provider: Provider, body: string, controlOnly = false) {
  const { document } = parseHTML(`<html><body>${body}</body></html>`);
  for (const node of document.querySelectorAll("*"))
    Object.assign(node, {
      getBoundingClientRect: () => ({ width: 20, height: 20 }),
    });
  return observeSession(document, provider, false, controlOnly);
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
  assert.equal(read("amazon-now", `<header>${avatar}</header>`), "unclear"));
test("Amazon Now: a hyphenated sign-in greeting is not a name", () =>
  assert.equal(
    read("amazon-now", '<span id="nav-greeting">Hello, Sign-in</span>'),
    "unclear",
  ));
test("Amazon Now: a greeting by name is signed in", () =>
  assert.equal(
    read(
      "amazon-now",
      `<a id="nav-logobar-greeting" href="/gp/css/homepage.html">Hello, Asha ›</a>${avatar}`,
    ),
    "signed-in",
  ));
test("Amazon Now: the name with an arrow, as its phone page shows it, is signed in", () => {
  const line = (text: string, href = "/gp/css/homepage.html?ref_=x") =>
    `<a id="nav-logobar-greeting" href="${href}">${text}</a>`;
  for (const text of ["Zorblax ›", "Zorblax Quibble  ›", "ज़ोरब्लैक्स ›"])
    assert.equal(read("amazon-now", line(text) + avatar), "signed-in", text);
  for (const [text, href] of [
    // Without the arrow, or with other words than a name, it may be any button.
    ["Zorblax"],
    ["Account & Lists ›"],
    ["Your Account ›"],
    ["Start here ›"],
    ["Hello ›"],
    ["Zorblax 42 ›"],
    // A sign-in in a language we don't read still leads to the sign-in page.
    ["साइन इन ›", "/ap/signin?openid=x"],
  ] as const)
    assert.equal(read("amazon-now", line(text, href)), "unclear", text);
  // Only on Amazon's own account controls, and only at Amazon.
  assert.notEqual(
    read("amazon-now", '<header><a href="/x">Zorblax ›</a></header>'),
    "signed-in",
  );
  assert.equal(
    read("jiomart", '<span class="Header__user">Zorblax ›</span>'),
    "unclear",
  );
  // Beside a sign-in neither is sure where only the account control is asked.
  assert.equal(read("amazon-now", line("Zorblax ›") + signInLink), "guest");
  assert.equal(
    read("amazon-now", line("Zorblax ›") + signInLink, true),
    "unclear",
  );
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
        "unclear",
        `${provider} ${label}`,
      );
});
test("Flipkart Minutes: no words on the account button are proof", () => {
  const labels = [
    "My Account",
    "My Orders",
    "User",
    "Welcome",
    "लॉग इन",
    "खाता",
  ];
  for (const label of labels)
    for (const html of [
      `<a href="/account/">${label}</a>`,
      `<div>${label}</div><ul hidden><a href="/account/?ref=test">x</a></ul>`,
    ])
      assert.equal(read("flipkart-minutes", html), "unclear", label);
});
test("jiomart: a greeting on the account button is not proof", () =>
  assert.equal(
    read("jiomart", '<span class="Header__user">Hi, Asha</span>'),
    "unclear",
  ));
test("session traces only count the controls, on both sides of the bridge", (t) => {
  const { document } = parseHTML(
    '<header><a href="/account/PRIVATE" role="PRIVATE" aria-label="Hello, PRIVATE">PRIVATE</a><button>Login</button></header>',
  );
  for (const node of document.querySelectorAll("*"))
    Object.assign(node, {
      getBoundingClientRect: () => ({ width: 30, height: 20, top: 10 }),
    });
  const line = sessionTrace(document);
  assert.deepEqual(JSON.parse(line), {
    controls: 3,
    signIn: 1,
    signOut: 0,
    account: 0,
    hello: 1,
    delivery: 0,
  });
  const log = t.mock.method(console, "log", () => {});
  const dev = globalThis as typeof globalThis & { __DEV__?: boolean };
  const previous = dev.__DEV__;
  try {
    dev.__DEV__ = false;
    logSessionTrace("blinkit", line);
    assert.equal(log.mock.callCount(), 0);
    dev.__DEV__ = true;
    logSessionTrace("blinkit", line);
    logSessionTrace("blinkit", line.replace("3", '"PRIVATE"'));
    assert.deepEqual(
      log.mock.calls.map((call) => call.arguments[0]),
      [
        `[thriftto-session] {"provider":"blinkit",${line.slice(1)}`,
        "[thriftto-session] blinkit: a line was held back",
      ],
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
