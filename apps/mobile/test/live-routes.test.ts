import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { parseHTML } from "linkedom";
import { bridge, canInspect, minutesLocationGate } from "../bridge.ts";
import { captureScript } from "../capture.bundle.ts";
import { amazonNowEntry, STORES } from "../capture.ts";
import { parseConnected, searchUrl, settleSearch } from "../search.ts";

const original = searchUrl("instamart", "milk");
const canonical =
  "https://www.swiggy.com/instamart/search?custom_back=true&query=milk";
const html = readFileSync(
  new URL(
    "../../../packages/capture/test/fixtures/live-instamart-search.html",
    import.meta.url,
  ),
  "utf8",
);

test("Instamart permits only the exact same search with custom_back=true", () => {
  assert.ok(canInspect(canonical));
  for (const bad of [
    canonical.replace("milk", "bread"),
    canonical.replace("www.swiggy.com", "www.swiggy.com.evil.example"),
    canonical.replace("www.swiggy.com", "swiggy.com"),
    canonical.replace("search", "checkout"),
    canonical.replace("search", "account"),
    canonical.replace("true", "false"),
    `${canonical}#cart`,
    `${canonical}&query=milk`,
    `${canonical}&custom_back=true`,
    `${canonical}&next=profile`,
  ])
    assert.equal(bridge("job", original).commit(bad), false, bad);
  assert.equal(bridge("cart", original, "item").commit(canonical), false);
  assert.equal(
    bridge("job", searchUrl("instamart", "milk & tea")).commit(
      "https://www.swiggy.com/instamart/search?query=milk+%26+tea&custom_back=true",
    ),
    true,
  );
});

test("the signed-in fixture settles after a canonical commit or a same-document URL update", () => {
  for (const first of [original, canonical]) {
    const channel = bridge("job", original);
    assert.ok(channel.commit(first));
    const location = { href: first, pathname: "/instamart/search" };
    const document = parseHTML(
      first === original ? "<html><body></body></html>" : html,
    ).document;
    const replies: string[] = [];
    const window = {
      ReactNativeWebView: {
        postMessage: (payload: string) => replies.push(payload),
      },
    };
    const timers: (() => void)[] = [];
    runInNewContext(
      channel.script(`window.__thrifttoSettle=8000;${captureScript}`),
      {
        document,
        location,
        window,
        top: window,
        URL,
        URLSearchParams,
        setTimeout: (f: () => void) => timers.push(f),
      },
    );
    if (first === original) {
      location.href = canonical;
      document.body.innerHTML = parseHTML(html).document.body.innerHTML;
      timers.shift()?.();
    }
    assert.equal(replies.length, 1);
    const payload = channel.accept(canonical, replies[0] ?? "");
    assert.ok(payload);
    const result = settleSearch(
      { id: "job", kind: "search", provider: "instamart", url: original },
      { type: "message", url: original, data: payload },
      new Date(),
    );
    assert.ok(result?.status === "found");
    assert.deepEqual(
      result.items.map((item) => item.priceInr),
      ["80", "37"],
    );
  }
});

test("a canonical replacement rejects stale replies and cannot be committed twice", () => {
  const channel = bridge("job", original);
  assert.ok(channel.commit(original));
  assert.ok(channel.commit(canonical));
  assert.equal(
    channel.accept(
      canonical,
      JSON.stringify({ operation: "job", href: original, data: "stale" }),
    ),
    undefined,
  );
  assert.equal(
    channel.accept(
      canonical,
      JSON.stringify({ operation: "job", href: canonical, data: "new" }),
    ),
    "new",
  );
  assert.equal(channel.commit(canonical), false);
});

test("Flipkart preview is a location gate, never an inspection target", () => {
  const url = searchUrl("flipkart-minutes", "milk");
  const preview =
    "https://www.flipkart.com/hyperlocal-preview-page?marketplace=HYPERLOCAL&originalUrl=" +
    encodeURIComponent(url);
  assert.ok(minutesLocationGate(preview));
  assert.equal(canInspect(preview), false);
  assert.equal(bridge("job", url).commit(preview), false);
  for (const bad of [
    preview.replace("HYPERLOCAL", "STANDARD"),
    preview.replace(".com/", ".com.evil/"),
    preview.replace("hyperlocal-preview-page", "checkout"),
  ])
    assert.equal(minutesLocationGate(bad), false);
  const result = settleSearch(
    { id: "job", kind: "search", provider: "flipkart-minutes", url },
    { type: "error", url, reason: "location" },
    new Date(),
  );
  assert.ok(result?.status === "attention");
  assert.equal(result.reason, "location");
  assert.equal(result.url, url);
});

test("Amazon Now uses the verified storefront and restricts configurable entries", () => {
  assert.equal(
    STORES["amazon-now"].start,
    "https://www.amazon.in/tez/browse?qcbrand=qqfsWw9RkO",
  );
  assert.equal(canInspect(STORES["amazon-now"].start), true);
  assert.deepEqual(parseConnected('["amazon-now","jiomart"]'), [
    "amazon-now",
    "jiomart",
  ]);
  const allowed = "https://www.amazon.in/tez/browse?qcbrand=Example";
  assert.equal(amazonNowEntry(allowed), allowed);
  for (const bad of [
    `${allowed}&other=x`,
    allowed.replace("www.amazon.in", "example.com"),
    allowed.replace("browse", "address"),
    `${allowed}#payment`,
  ]) {
    assert.equal(canInspect(bad), false);
    assert.equal(amazonNowEntry(bad), STORES["amazon-now"].start);
  }
});
