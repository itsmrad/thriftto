import assert from "node:assert/strict";
import test from "node:test";
import { act } from "react-test-renderer";
import { launch } from "./journey.mjs";

const milk = {
  productUrl: "https://blinkit.com/prn/milk/prid/101",
  productId: "101",
  storeId: "web",
  label: "Amul Toned Milk",
  variant: "Amul Toned Milk",
  pack: "500 ml",
  priceInr: "29",
  available: true,
};
/** The phone has no network: every store page fails at once, as a web view says it, until none is left. */
async function noNetwork(ui) {
  for (let i = 0; i < 60; i++) {
    for (const web of ui.webs().filter((w) => w.source.uri)) {
      const event = { nativeEvent: { url: web.source.uri, code: -1009 } };
      await act(async () => {
        web.onLoadStart?.(event);
        web.onError?.(event);
      });
    }
    await ui.tick(1000);
  }
  assert.deepEqual(
    ui.webs().filter((w) => w.source.uri),
    [],
  );
}

test("no network at checkout: the page never came, so nothing was added and the line stays free", async (t) => {
  const ui = await launch(t, false, ["blinkit"]);
  await ui.search();
  await ui.capture("blinkit", [milk]);
  await ui.press(/^Add Amul/);
  await ui.press(/^Add 1 Amul/);
  await ui.press(/^View cart/);
  await ui.press("Checkout on Blinkit");
  await ui.press(/^Review on/);
  await noNetwork(ui);
  assert.match(ui.text(), /The store page didn’t load/);
  const [line] = JSON.parse(ui.saved.get("thriftto.cart"));
  assert.equal(line.uncertain, undefined, "locked as if it may be in the cart");
});
