import assert from "node:assert/strict";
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
      "unclear",
    );
    if (provider === "flipkart-minutes") {
      assert.equal(
        detect("<div>Edit Profile</div><a>Saved Addresses</a>", true),
        "signed-in",
      );
      assert.equal(detect("<a>Saved Addresses</a>", true), undefined);
    }
  });
  test(`${provider}: visible account marker returns only session state`, () =>
    assert.equal(detect(account), "signed-in"));
  test(`${provider}: login control indicates guest even with prices`, () =>
    assert.equal(detect(`${login}<div>₹42</div>`), "guest"));
  test(`${provider}: ambiguous, hidden and missing evidence is not a session`, () => {
    assert.equal(detect(account + login), "unclear");
    assert.equal(
      detect(`<div hidden>${account}</div><div>₹42</div>`),
      undefined,
    );
  });
}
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
