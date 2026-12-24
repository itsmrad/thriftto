import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";
import {
  bridge,
  canInspect,
  checkoutDecision,
  pageDocument,
  signInRedirect,
  visibleDecision,
} from "../bridge.ts";
import { searchUrl } from "../search.ts";

test("H2/H3: authenticated operation progress does not consume the final result", () => {
  const op = bridge("run", url, "sku");
  op.commit(url);
  const message = (status: string) =>
    JSON.stringify({
      operation: "run",
      href: url,
      product: "sku",
      data: JSON.stringify({ type: "thriftto-cart", status }),
    });
  assert.ok(op.accept(url, message("progress")));
  assert.ok(op.accept(url, message("added")));
  assert.equal(op.accept(url, message("added")), undefined);
});

const url = searchUrl("instamart", "milk");
const source = (name: string) =>
  readFileSync(new URL(`../${name}.tsx`, import.meta.url), "utf8");

test("Swiggy's own pages stay inside Instamart's visible pages only", () => {
  for (const path of [
    "/login",
    "/auth/login",
    "/account",
    "/my-account/profile",
    "/profile",
    "/sign-in?returnTo=%2Finstamart",
    // Its sign-in, its account and what comes after them, as Swiggy's own page names them.
    "/auth",
    "/my-account/orders",
    "/cart",
    "/restaurants",
    "/",
  ]) {
    for (const host of [
      "www.swiggy.com",
      "swiggy.com",
      "swiggy.in",
      "www.swiggy.in",
    ]) {
      const href = `https://${host}${path}`;
      assert.equal(visibleDecision(href, true, "instamart"), "load", href);
      assert.equal(visibleDecision(href, undefined, "instamart"), "load");
      assert.equal(visibleDecision(href, false, "instamart"), "load");
      // Buying and paying, too.
      assert.equal(visibleDecision(href, true, "instamart", true), "load");
      assert.equal(visibleDecision(href, true, "zepto", true), "external");
      assert.equal(visibleDecision(href, true, "bigbasket"), "external");
      assert.equal(visibleDecision(href, true), "external");
      assert.equal(canInspect(href), false);
      assert.equal(bridge("auth", href).commit(href), false);
    }
  }
  assert.equal(
    visibleDecision("https://www.swiggy.com/instamart", true, "instamart"),
    "load",
  );
  for (const href of [
    "https://www.swiggy.com.evil.example/login",
    "https://login.swiggy.com/login",
    "http://swiggy.com/login",
    "https://www.swiggy.com:444/auth",
    "https://user@swiggy.com/login",
    "https://notswiggy.com/auth",
    "https://payments.swiggy.com/",
    "https://api.razorpay.com/v1/checkout",
    "intent://www.swiggy.com/auth#Intent;end",
    "swiggy://auth",
    "javascript:alert(1)",
    "https://swiggy.in.evil.example/",
    "https://auth.swiggy.in/",
    "https://blinkit.com/",
    "http://swiggy.in/",
  ]) {
    assert.notEqual(visibleDecision(href, true, "instamart"), "load", href);
    // Buying and paying keep their rule for everybody else's address.
    assert.equal(
      visibleDecision(href, true, "instamart", true),
      visibleDecision(href, true),
      href,
    );
  }
  // In a frame only https loads there.
  for (const href of [
    "http://www.swiggy.com/auth",
    "http://example.org/",
    "tel:100",
    "mailto:a@example.org",
    "about:srcdoc",
    "intent://www.swiggy.com/auth#Intent;end",
    "swiggy://auth",
    "javascript:alert(1)",
    "https://user@www.google.com/recaptcha/",
  ])
    assert.equal(visibleDecision(href, false, "instamart"), "block", href);
  assert.equal(visibleDecision("about:blank", false, "instamart"), "load");
});

test("only BigBasket's own basket login redirect counts as BigBasket sign-in", () => {
  const basket = "https://www.bigbasket.com/basket/";
  assert.ok(
    signInRedirect(
      basket,
      "https://www.bigbasket.com/auth/login/?next=%2Fbasket%2F",
    ),
  );
  assert.equal(
    signInRedirect(basket, "https://other.example/auth/login/"),
    false,
  );
  assert.equal(
    signInRedirect(
      "https://www.zepto.com/",
      "https://www.zepto.com/auth/login/",
    ),
    false,
  );
});

test("a same-store login redirect is positive sign-in evidence, not a generic failed search", () => {
  const start = "https://www.zepto.com/search?query=milk";
  assert.ok(signInRedirect(start, "https://www.zepto.com/login"));
  for (const other of [
    "https://www.zepto.com/search",
    "https://www.zepto.com/checkout",
    "https://other.example/login",
    "https://www.zepto.com/ax/claim",
  ])
    assert.equal(signInRedirect(start, other), false);
  assert.ok(
    signInRedirect(
      "https://www.amazon.in/",
      "https://www.amazon.in/ax/claim?policy=1",
    ),
  );
});

test("H3: only a matching live operation and document can settle once", () => {
  const op = bridge("first", url, "item");
  const next = bridge("second", url, "item");
  assert.equal(op.accept(url, "{}"), undefined);
  assert.equal(op.commit(url), true);
  assert.equal(next.commit(url), true);
  const data = JSON.stringify({
    operation: "first",
    href: url,
    product: "item",
    data: "report",
  });
  assert.equal(next.accept(url, data), undefined);
  assert.equal(op.accept(url, data.replace("item", "other")), undefined);
  assert.equal(op.accept(url, data.replace("milk", "bread")), undefined);
  assert.equal(
    op.accept("https://www.swiggy.com/restaurants", data),
    undefined,
  );
  assert.equal(op.accept(url, data), "report");
  assert.equal(op.accept(url, data), undefined);
  next.invalidate();
  assert.equal(next.accept(url, data.replace("first", "second")), undefined);
});
test("H4: Android origin-only and iOS full URL require a verified top-level commit", () => {
  for (const sender of [
    "https://www.swiggy.com",
    "https://www.swiggy.com/",
    url,
  ]) {
    const op = bridge("run", url);
    const data = JSON.stringify({ operation: "run", href: url, data: "ok" });
    assert.equal(op.accept(sender, data), undefined);
    assert.ok(op.commit(url));
    assert.equal(op.accept("https://swiggy.com", data), undefined);
    assert.equal(op.accept(sender, data), "ok");
  }
  assert.equal(bridge("x", url).commit("https://www.swiggy.com"), false);
});
test("Android: only the store's own origin can say which document a page is", () => {
  const says = (sender: string) => {
    let same: boolean | undefined;
    const page = pageDocument(() => "id");
    page.ask(null, url, undefined, (is) => {
      same = is;
    });
    assert.equal(page.heard(sender, "thriftto-document:id:id"), same === true);
    return same;
  };
  // An old Android System WebView names the full address, a newer one only the origin.
  for (const sender of ["https://www.swiggy.com", url])
    assert.equal(says(sender), true, sender);
  for (const sender of [
    "https://www.swiggy.com.other.example/instamart",
    "https://www.swiggy.community",
    "https://www.swiggy.com@other.example/instamart",
    "https://www.swiggy.com:x@other.example/instamart",
    "https://other.example/https://www.swiggy.com",
    "https://swiggy.com",
    "http://www.swiggy.com",
    "https://www.swiggy.com:8443",
    "www.swiggy.com",
    "https://",
    "about:blank",
    "null",
    "",
  ])
    assert.equal(says(sender), undefined, sender);
});
test("H3/H6: injection is main-frame only and bound to the committed URL", () => {
  const op = bridge("run", url);
  assert.ok(op.commit(url));
  const script = op.script('window.ReactNativeWebView.postMessage("ok");');
  const messages: string[] = [];
  const window = {
    ReactNativeWebView: { postMessage: (data: string) => messages.push(data) },
  };
  for (const [top, href] of [
    [{}, url],
    [window, `${url}#checkout`],
    [window, url],
  ]) {
    runInNewContext(script, { window, top, location: { href }, document: {} });
  }
  assert.equal(messages.length, 1);
  assert.equal(op.accept(url, messages[0] ?? ""), "ok");
});
test("M9: all schemes reach navigation policy; hidden and manual inspection is allowlisted", () => {
  for (const scheme of [
    "intent:store",
    "upi:pay",
    "custom://open",
    "javascript:void(0)",
  ]) {
    assert.equal(visibleDecision(scheme, true), "block");
    assert.equal(visibleDecision(scheme, false), "block");
  }
  assert.equal(visibleDecision("https://example.org", true), "external");
  for (const file of ["Stores", "Shop"])
    assert.match(source(file), /originWhitelist: \["\*"\]/);
  assert.ok(canInspect(url));
  for (const path of [
    "/",
    "/restaurants",
    "/instamart/account",
    "/instamart/cart.html",
    "/instamart/search#/checkout",
  ]) {
    assert.equal(canInspect(`https://www.swiggy.com${path}`), false);
  }
});

test("visible store sheets load third-party frames such as reCAPTCHA but not new top pages", () => {
  for (const href of [
    "https://www.google.com/recaptcha/enterprise/anchor?k=site",
    "https://www.recaptcha.net/recaptcha/api2/anchor",
    "https://www.gstatic.com/recaptcha/releases/x/recaptcha__en.js",
  ]) {
    assert.equal(visibleDecision(href, false), "load", href);
    assert.equal(visibleDecision(href, false, "bigbasket"), "load", href);
    assert.equal(visibleDecision(href, true, "bigbasket"), "external", href);
    assert.equal(visibleDecision(href, false, "instamart"), "load", href);
    // A frame that moves the whole page asks like any other move.
    assert.equal(visibleDecision(href, true, "instamart"), "external", href);
    assert.equal(canInspect(href), false);
  }
  assert.equal(
    visibleDecision("javascript:alert(1)", false, "bigbasket"),
    "block",
  );
  assert.match(
    source("Stores"),
    /if \(request\.isTopFrame === false\) return false;/,
  );
});

// On iPhone the copying wrote the app's own, older list over the browser's: a renewed sign-in fell back, an ended one returned.
test("no page copies the app's cookie list into the browser's", () => {
  const app = new URL("../", import.meta.url);
  const files = ["", "shell/", "shop/"].flatMap((folder) =>
    readdirSync(new URL(folder, app))
      .filter((name) => /\.tsx?$/.test(name))
      .map((name) => folder + name),
  );
  for (const name of [
    "Stores.tsx",
    "Shop.tsx",
    "shell/Tabs.tsx",
    "shop/ShopVisit.tsx",
  ])
    assert.ok(files.includes(name), name);
  for (const name of files)
    assert.doesNotMatch(
      readFileSync(new URL(name, app), "utf8"),
      /sharedCookiesEnabled(?!\?: boolean;|: false\b)/,
      name,
    );
});

test("at checkout any https page loads and a payment app's link opens only that app", () => {
  for (const top of [true, false, undefined]) {
    for (const href of [
      "https://gateway.example/pay",
      "https://acs.bank.example:8443/3ds?id=1",
      "https://blinkit.com/",
    ])
      assert.equal(checkoutDecision(href, top, "blinkit"), "load", href);
    for (const [href, app, url = href] of [
      ["upi://pay?pa=a@b&am=1", "your UPI app"],
      ["UPI://pay?am=1", "your UPI app", "upi://pay?am=1"],
      ["tez://upi/pay?am=1", "Google Pay"],
      ["gpay://upi/pay?am=1", "Google Pay"],
      ["phonepe://pay?am=1", "PhonePe"],
      ["paytmmp://pay?am=1", "Paytm"],
      ["bhim://pay?am=1", "BHIM"],
      ["credpay://upi/pay?am=1", "CRED"],
      [
        "intent://pay?am=1#Intent;scheme=upi;package=com.example.any;S.browser_fallback_url=https%3A%2F%2Fexample.org;end",
        "your UPI app",
        "upi://pay?am=1",
      ],
      [
        "intent://pay?am=1#Intent;package=com.example.any;scheme=phonepe;end",
        "PhonePe",
        "phonepe://pay?am=1",
      ],
    ])
      assert.deepEqual(checkoutDecision(href ?? "", top, "blinkit"), {
        app,
        url,
      });
    for (const href of [
      "custom://open",
      "javascript:void(0)",
      "file:///etc/hosts",
      "intent://open#Intent;package=com.example.any;end",
      "intent://open#Intent;scheme=custom;package=com.example.any;end",
      "intent://example.org/#Intent;scheme=https;package=com.example.any;end",
      "intent:#Intent;component=com.example.any/.Main;end",
      "intent://upi:pay",
    ])
      assert.equal(checkoutDecision(href, top, "blinkit"), "block", href);
    for (const href of [
      "https://user:pass@gateway.example/",
      "http://gateway.example/",
      "tel:100",
      "about:blank",
    ])
      assert.equal(
        checkoutDecision(href, top, "blinkit"),
        visibleDecision(href, top, "blinkit", true),
        href,
      );
  }
  // Everywhere else nothing of this holds.
  for (const paying of [true, false]) {
    for (const href of ["upi://pay?am=1", "phonepe://pay", "tez://upi/pay"])
      for (const top of [true, false])
        assert.equal(visibleDecision(href, top, "blinkit", paying), "block");
    assert.equal(
      visibleDecision("https://gateway.example/", true, "blinkit", paying),
      "external",
    );
  }
});
