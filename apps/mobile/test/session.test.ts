import assert from "node:assert/strict";
import test from "node:test";
import { parseHTML } from "linkedom";
import { acceptCapture, PROVIDERS, type Provider } from "../capture.ts";
import { observeSession } from "../session.ts";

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
  function detect(html: string) {
    const { document } = parseHTML(
      `<html><body><header>${html}</header><footer><a href="/profile">My Account</a></footer></body></html>`,
    );
    for (const node of document.querySelectorAll("*"))
      Object.assign(node, {
        getBoundingClientRect: () => ({ width: 20, height: 20 }),
      });
    return observeSession(document, provider);
  }
  test(`${provider}: visible account marker returns only session state`, () =>
    assert.equal(detect(account), "signed-in"));
  test(`${provider}: login control indicates guest even with prices`, () =>
    assert.equal(detect(`${login}<div>₹42</div>`), "guest"));
  test(`${provider}: ambiguous, hidden and missing evidence is not a session`, () => {
    assert.equal(detect(account + login), undefined);
    assert.equal(
      detect(`<div hidden>${account}</div><div>₹42</div>`),
      undefined,
    );
  });
}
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
