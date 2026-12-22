import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { parseHTML } from "linkedom";
import { locationDebugScript, locationScript } from "../capture.bundle.ts";
import { PROVIDERS, type Provider } from "../capture.ts";
import { restoreArea } from "../location.ts";
import { redact } from "../location-trace.ts";
import { initialConnection, restoreConnections, setupPage } from "../search.ts";
import { accountPages } from "../session.ts";

const headers: Record<Provider, string> = {
  blinkit: 'class="LocationBar__Container-sc-x8ezho-6"',
  zepto: 'class="VqOIQW_location-eta"',
  instamart: 'data-testid="address-bar"',
  bigbasket: 'data-testid="addressDropdown"',
  jiomart: 'class="DeliverySection__addressCntAndDropdown"',
  "amazon-now": 'data-testid="delivery-address"',
  "flipkart-minutes": 'data-testid="delivery-pincode"',
};
const area = { locality: "Sample Area", pin: "400001" };

function run(provider: Provider, mode = "match") {
  const saved = initialConnection(provider) === "login";
  const { document, window: dom } = parseHTML(
    `<html><body><div ${headers[provider]}>Set location</div></body></html>`,
  );
  const chip = document.querySelector("div");
  assert.ok(chip);
  const actions: string[] = [];
  if (mode === "signed-in") {
    chip.textContent = area.pin;
    document.body.insertAdjacentHTML(
      "beforeend",
      '<header><div>REDACTED</div><ul hidden><a href="/account/?ref=test">My Profile</a></ul></header>',
    );
    const profile = document.querySelector("header div");
    assert.ok(profile);
    Object.assign(profile, {
      checkVisibility: () => true,
    });
  }
  if (mode === "jiomart-prompt") {
    document.body.insertAdjacentHTML(
      "beforeend",
      `<aside role="dialog"><button class="AppDownloadSheet__closeBtn"></button></aside><button id="manual">Select manually</button>`,
    );
    document.querySelector("aside button")?.addEventListener("click", () => {
      actions.push("dismiss");
      document.querySelector("aside")?.remove();
    });
    document.querySelector("#manual")?.addEventListener("click", () => {
      actions.push("manual");
      document.querySelector("#manual")?.remove();
      chip.click();
    });
  }
  if (mode === "locality") chip.textContent = `Deliver to ${area.locality}`;
  if (mode.startsWith("minutes-chip")) {
    const title = mode.endsWith("mismatch")
      ? "Other Area"
      : mode.endsWith("block")
        ? `B Block Road, ${area.locality}`
        : area.locality;
    const link = mode.endsWith("product") ? 'href="/product"' : "";
    const eta = mode.endsWith("clickable") ? "" : "In 8 mins";
    const parent = chip.parentElement;
    chip.outerHTML = `<a ${link}><svg></svg><span>${eta}</span><div>Home · ${title}</div></a>`;
    const anchor = parent?.querySelector("a");
    if (!eta && anchor) anchor.onclick = () => {};
  }
  if (mode.startsWith("zepto-header")) {
    const address = mode === "zepto-header-conflict" ? "560001" : area.locality;
    chip.innerHTML = `<h2 data-testid="delivery-time">8 mins</h2><button><h3 data-testid="user-address">Home · ${address}</h3></button>`;
    if (mode === "zepto-header-missing") chip.querySelector("h3")?.remove();
  }
  if (mode === "confirm-location") {
    chip.removeAttribute("class");
    chip.setAttribute("role", "button");
  }
  const listing = (ids: string[]) =>
    ids.map((id) => `<a href="/sample/p/itm?pid=${id}">Sample</a>`).join("");
  if (mode.startsWith("listing"))
    document.body.insertAdjacentHTML(
      "beforeend",
      `<main>${listing(["PRODUCTA", "PRODUCTB"])}</main>`,
    );
  if (mode === "closed")
    document.body.insertAdjacentHTML(
      "beforeend",
      "<p>Closed for the day! We’ll be back at 6 AM.</p>",
    );
  if (mode.startsWith("allow")) {
    document.body.insertAdjacentHTML(
      "beforeend",
      `<section role="alertdialog" aria-modal="true">Allow bigbasket to detect the current location of this device for quick browsing and checkout experience.<button>Block</button><button>Allow</button></section>`,
    );
    const prompt = document.querySelector("section");
    assert.ok(prompt);
    prompt
      .querySelector("button")
      ?.addEventListener("click", () => assert.fail("blocked"));
    prompt.querySelector("button:last-child")?.addEventListener("click", () => {
      actions.push("allow");
      prompt.innerHTML = `<p>${area.pin}</p><button>Confirm Location</button>`;
      prompt.querySelector("button")?.addEventListener("click", () => {
        actions.push("confirm");
        prompt.remove();
        chip.textContent = area.pin;
      });
    });
  }
  if (mode === "disappear") chip.textContent = "Deliver to 560001";
  if (mode === "mobile") {
    chip.removeAttribute("data-testid");
    chip.removeAttribute("class");
    chip.innerHTML =
      provider === "zepto"
        ? `<span>Delivery in 8 mins</span><span>${area.locality}</span>`
        : `<span>Deliver to</span><span>${area.pin}</span>`;
  }
  if (mode === "glow") {
    chip.removeAttribute("data-testid");
    chip.id = "glow-ingress-line2";
    chip.textContent = "560001";
  }
  if (mode === "hydrate") {
    chip.removeAttribute("data-testid");
    chip.textContent = "";
  }
  if (mode === "delivery-pin") {
    chip.outerHTML = `<div><div><i class="icon-map_pin_outline"></i>Deliver to Selected Location</div><p>Another Area 560001</p></div>`;
  }
  if (mode === "app-banner") {
    chip.remove();
    document.body.insertAdjacentHTML(
      "beforeend",
      '<div role="dialog" class="chakra-modal__content"><button>Download App now</button><button>Continue with web</button></div>',
    );
    document
      .querySelector("button")
      ?.addEventListener("click", () => assert.fail("opened app"));
    document
      .querySelector("button:last-child")
      ?.addEventListener("click", () => {
        actions.push("web");
        document.querySelector("[role=dialog]")?.remove();
      });
  }
  if (mode === "deliver")
    chip.outerHTML = `<header>Deliver to … ${area.pin}</header>`;
  if (mode === "debug")
    chip.insertAdjacentHTML(
      "beforeend",
      `<span aria-label="Location Confidential 42 ${area.pin}"></span>`,
    );
  if (mode === "unknown") chip.remove();
  const row = saved
    ? `<div data-testid="saved-address">${area.pin}</div>`
    : mode === "basket-picker"
      ? `<div class="chakra-modal__body"><div><div><p class="chakra-text">${area.pin}</p><p class="chakra-text">Sample City</p></div><div><p class="chakra-text">${area.pin}, Wrong Street</p><p class="chakra-text">Other City</p></div></div></div>`
      : mode === "jiomart"
        ? `<div class="AddressListModal__search-results">
          <button class="AddressListModal__search-result-item"><span class="AddressListModal__search-result-title">${area.pin}</span> <span class="AddressListModal__search-result-description">Sample City, Sample State</span></button>
          <button class="AddressListModal__search-result-item"><span class="AddressListModal__search-result-title">${area.pin}</span> <span class="AddressListModal__search-result-description">Other Area, Sample City</span></button>
        </div>`
        : `<div role="option">${area.locality}, ${area.pin}</div>`;
  const accountOnly = mode.startsWith("account-");
  const url = accountOnly
    ? accountPages[provider]
    : mode.startsWith("guest-pin")
      ? "https://www.amazon.in/"
      : setupPage(provider, "address").uri;
  assert.ok(url);
  if (mode === "account-login")
    chip.innerHTML = '<input type="tel"><span>Log out</span>';
  const location = {
    href: url,
    pathname: mode.startsWith("preview") ? "/hyperlocal-preview-page" : "/",
  };
  if (mode.startsWith("preview")) {
    const guest = mode === "preview-guest";
    document.body.insertAdjacentHTML(
      "beforeend",
      `<section><input placeholder="Search by area, street name, pin code"><p>Saved addresses</p><div>${guest ? "Login to see saved addresses" : `Sample City ${area.pin}`}</div></section>`,
    );
    const section = document.querySelector("section");
    if (mode === "preview-ambiguous")
      section?.insertAdjacentHTML(
        "beforeend",
        `<div>Another Area ${area.pin}</div>`,
      );
    section?.querySelector("div")?.addEventListener("click", () => {
      actions.push("select");
      section.remove();
      chip.textContent = area.pin;
    });
  }
  chip.addEventListener("click", () => {
    actions.push("open");
    if (mode === "disappear") {
      chip.remove();
      return;
    }
    if (mode === "navigate") location.href = "https://example.org/";
    document.body.insertAdjacentHTML(
      "beforeend",
      `<section role="dialog">${saved ? "" : '<input placeholder="Search for area">'}<div role="listbox">${row.repeat(mode === "ambiguous" ? 2 : 1)}</div><button>Delete</button></section>`,
    );
    const section = document.querySelector("section");
    assert.ok(section);
    if (mode.startsWith("guest-pin")) {
      section.innerHTML =
        '<div id="GLUXMobilePostalCodeLink"><a>Enter PIN</a></div><button>Sign in</button>';
      const showInput = () => {
        section.innerHTML =
          '<input id="GLUXZipUpdateInput"><div class="GLUX_Full_Width_Mobile_Zip"><input type="submit"></div>';
        section
          .querySelector("[type=submit]")
          ?.addEventListener("click", () => {
            actions.push(section.querySelector("input")?.value ?? "", "apply");
            chip.textContent = area.pin;
            section.remove();
          });
      };
      if (mode === "guest-pin-open") {
        showInput();
        section.insertAdjacentHTML(
          "beforeend",
          '<a id="GLUXMobilePostalCodeLink">PIN</a>',
        );
        section
          .querySelector("a")
          ?.addEventListener("click", () =>
            assert.fail("already editing the PIN"),
          );
      } else
        section.querySelector("a")?.addEventListener("click", () => {
          actions.push("postal");
          showInput();
        });
    }
    if (mode === "basket-picker") section.className = "chakra-modal__content";
    if (mode === "apply") {
      section.innerHTML =
        '<input type="tel" placeholder="Enter pincode"><button>Clear search</button><button aria-label="Pincode search">Apply</button>';
      section.querySelector("[aria-label]")?.addEventListener("click", () => {
        actions.push("apply");
        chip.textContent = area.pin;
        section.remove();
      });
    }
    section
      .querySelector("input")
      ?.addEventListener("input", () =>
        actions.push(section.querySelector("input")?.value ?? ""),
      );
    section
      .querySelector("section > button")
      ?.addEventListener("click", () => assert.fail("unrelated control"));
    section
      .querySelector(
        "[role=option],[data-testid=saved-address],.AddressListModal__search-result-item,.chakra-modal__body > div > div",
      )
      ?.addEventListener("click", () => {
        actions.push("pick");
        if (mode === "confirm-location") {
          section.innerHTML =
            '<button type="button">Use this location</button>';
          section.querySelector("button")?.addEventListener("click", () => {
            actions.push("confirm");
            chip.setAttribute("data-testid", "user-address");
            chip.textContent = area.pin;
            section.remove();
          });
          return;
        }
        if (mode === "point-map") {
          section.innerHTML = `<div class="gm-style"></div><button type="button">Current location</button><p>${area.pin}</p><button type="button">Confirm Location</button>`;
          section
            .querySelector("button")
            ?.addEventListener("click", () => actions.push("detect"));
          section
            .querySelector("button:last-child")
            ?.addEventListener("click", () => {
              actions.push("confirm");
              section.remove();
              chip.textContent = area.pin;
            });
          return;
        }
        if (mode === "map") {
          section.insertAdjacentHTML(
            "beforeend",
            '<div class="gm-style"></div>',
          );
          return;
        }
        section.remove();
        if (mode.startsWith("listing")) {
          chip.textContent =
            mode === "listing-conflict" ? "560001" : "Delivery";
          const main = document.querySelector("main");
          assert.ok(main);
          main.innerHTML = listing(
            mode === "listing-order"
              ? ["PRODUCTB", "PRODUCTA"]
              : ["PRODUCTA", "PRODUCTC"],
          );
          return;
        }
        chip.textContent =
          mode === "mismatch"
            ? `${area.locality} 560001`
            : mode === "hydrate"
              ? `Deliver to ${area.pin}`
              : provider === "instamart"
                ? `${area.locality}, ${area.pin}`
                : area.pin;
      });
  });
  let front: Element;
  Object.assign(dom.HTMLElement.prototype, {
    getBoundingClientRect(this: Element) {
      front = this;
      return { width: 30, height: 30, left: 0, top: 0 };
    },
  });
  Object.assign(document, { elementFromPoint: () => front });
  const window = {
    ReactNativeWebView: { postMessage: (text: string) => actions.push(text) },
  };
  runInNewContext(mode === "debug" ? locationDebugScript : locationScript, {
    window,
    top: window,
    document,
    location,
    target: {
      ...area,
      hasPoint: mode === "point-map" || mode === "allow",
      ...((mode === "jiomart" || mode === "locality") && {
        locality: "Sample Area, Sample City",
      }),
      ...(mode.endsWith("block") && {
        locality: `${area.locality} ${mode.includes("other") ? "A" : "B"} Block`,
      }),
      provider,
      url,
      token: "test",
      accountOnly,
      check:
        mode === "unknown" ||
        mode.startsWith("zepto-header-") ||
        mode.startsWith("minutes-chip"),
    },
    Event: dom.Event,
    ...(mode === "hydrate" && {
      MutationObserver: class {
        callback: () => void;
        constructor(callback: () => void) {
          this.callback = callback;
        }
        observe() {
          actions.push("hydrate");
          chip.textContent = "Select Location";
          this.callback();
        }
        disconnect() {}
      },
    }),
    HTMLInputElement: dom.HTMLInputElement,
    setTimeout: (fn: () => void) => {
      if (mode === "account-delayed")
        chip.innerHTML = "<div><svg></svg>Log out</div>";
      if (mode === "interrupted")
        document.dispatchEvent(new dom.Event("pointerdown"));
      fn();
    },
  });
  return actions;
}

test("Minutes sync posts session state before completion without profile text", () => {
  assert.deepEqual(run("flipkart-minutes", "signed-in"), [
    "thriftto-location:test:session:signed-in",
    "thriftto-location:test:synced",
  ]);
});

test("Minutes hours take precedence over a location picker", () => {
  assert.deepEqual(run("flipkart-minutes", "closed"), [
    "thriftto-location:test:closed:6 AM",
  ]);
});

test("Minutes preview distinguishes guest login from an exact saved address", () => {
  assert.deepEqual(run("flipkart-minutes", "preview-ambiguous"), [
    "thriftto-location:test:manual",
  ]);
  assert.deepEqual(run("flipkart-minutes", "preview-guest"), [
    "thriftto-location:test:login",
  ]);
  assert.deepEqual(run("flipkart-minutes", "preview-saved"), [
    "select",
    "thriftto-location:test:synced",
  ]);
});

test("BigBasket only accepts the store's location prompt with a chosen point", () => {
  assert.deepEqual(run("bigbasket", "allow"), [
    "allow",
    "confirm",
    "thriftto-location:test:synced",
  ]);
  assert.deepEqual(run("bigbasket", "allow-no-point"), [
    "thriftto-location:test:manual",
  ]);
});

test("mobile delivery text, late location controls, PIN submit and saved-address changes", () => {
  assert.deepEqual(run("amazon-now", "guest-pin"), [
    "open",
    "postal",
    area.pin,
    "apply",
    "thriftto-location:test:synced",
  ]);
  assert.deepEqual(run("amazon-now", "guest-pin-open"), [
    "open",
    area.pin,
    area.pin,
    "apply",
    "thriftto-location:test:synced",
  ]);
  assert.deepEqual(run("amazon-now", "disappear"), [
    "open",
    "thriftto-location:test:manual",
  ]);
  for (const provider of ["zepto", "flipkart-minutes"] as const)
    assert.deepEqual(run(provider, "mobile"), [
      "thriftto-location:test:synced",
    ]);
  assert.deepEqual(run("jiomart", "apply"), [
    "open",
    area.pin,
    "apply",
    "thriftto-location:test:synced",
  ]);
  assert.deepEqual(run("amazon-now", "glow"), [
    "open",
    "pick",
    "thriftto-location:test:synced",
  ]);
  assert.deepEqual(run("bigbasket", "hydrate"), [
    "hydrate",
    "open",
    area.locality,
    "pick",
    "thriftto-location:test:synced",
  ]);
});

test("debug diagnostics preserve selectors and UI wording but not stored tokens", () => {
  for (const text of [
    "Enter pincode",
    "Select location",
    "Detect my location",
    "Change",
    "Apply",
    "Deliver to",
  ])
    assert.equal(redact(text, area.pin, area.locality), text);
  assert.equal(
    redact("LocationBar__Container-sc-23", area.pin, area.locality, true),
    "LocationBar__Container-sc-##",
  );
  assert.equal(redact("Sample Area 32", area.pin, area.locality), "… … ##");
  assert.equal(
    redact("Deliver to Private 400001", area.pin, area.locality),
    "Deliver to … 400001",
  );
  assert.equal(
    redact("Delivery in 16 minutes", area.pin, area.locality),
    "Delivery in ## minutes",
  );
});

test("BigBasket continues on web; JioMart recognizes its mobile result buttons", () => {
  assert.deepEqual(run("jiomart", "jiomart-prompt"), [
    "dismiss",
    "manual",
    "open",
    area.pin,
    "pick",
    "thriftto-location:test:synced",
  ]);
  assert.deepEqual(run("bigbasket", "basket-picker"), [
    "open",
    area.pin,
    "pick",
    "thriftto-location:test:synced",
  ]);
  assert.deepEqual(run("jiomart", "point-map"), [
    "open",
    area.pin,
    "pick",
    "detect",
    "confirm",
    "thriftto-location:test:synced",
  ]);
  assert.deepEqual(run("bigbasket", "delivery-pin"), [
    "thriftto-location:test:manual",
  ]);
  assert.deepEqual(run("bigbasket", "app-banner"), [
    "web",
    "thriftto-location:test:unknown",
  ]);
  assert.deepEqual(run("jiomart", "jiomart"), [
    "open",
    area.pin,
    "pick",
    "thriftto-location:test:synced",
  ]);
});

test("Minutes recognizes a matching ETA address control, not a product link or another area", () => {
  assert.deepEqual(run("flipkart-minutes", "minutes-chip"), [
    "thriftto-location:test:synced",
  ]);
  assert.deepEqual(run("flipkart-minutes", "minutes-chip-block"), [
    "thriftto-location:test:synced",
  ]);
  assert.deepEqual(run("flipkart-minutes", "minutes-chip-clickable"), [
    "thriftto-location:test:synced",
  ]);
  for (const mode of [
    "minutes-chip-product",
    "minutes-chip-mismatch",
    "minutes-chip-other-block",
  ])
    assert.deepEqual(run("flipkart-minutes", mode), [
      "thriftto-location:test:unknown",
    ]);
});

test("Zepto checks the user address rather than the adjacent delivery time", () => {
  assert.deepEqual(run("zepto", "zepto-header"), [
    "thriftto-location:test:synced",
  ]);
  assert.deepEqual(run("zepto", "zepto-header-conflict"), [
    "thriftto-location:test:manual",
  ]);
  assert.deepEqual(run("zepto", "zepto-header-missing"), [
    "thriftto-location:test:unknown",
  ]);
});

test("Zepto falls back to a location control and verifies the chip after confirmation", () => {
  assert.deepEqual(run("zepto", "confirm-location"), [
    "open",
    area.locality,
    "pick",
    "confirm",
    "thriftto-location:test:synced",
  ]);
});

test("a user interaction stops the picker before it selects a location", () => {
  assert.deepEqual(run("zepto", "interrupted"), [
    "open",
    "thriftto-location:test:manual",
  ]);
});

test("account checks wait for visible session evidence but ignore phone login pages", () => {
  assert.deepEqual(run("jiomart", "account-delayed"), [
    "thriftto-location:test:session:signed-in",
  ]);
  assert.deepEqual(run("jiomart", "account-login"), []);
  assert.deepEqual(run("jiomart", "account-unknown"), []);
});

test("Zepto and Minutes accept a locality chip without a PIN and never infer sync from reordered cards", () => {
  for (const provider of ["zepto", "flipkart-minutes"] as const)
    assert.deepEqual(run(provider, "locality"), [
      "thriftto-location:test:synced",
    ]);
  for (const [mode, state] of [
    ["listing-change", "synced"],
    ["listing-order", "unknown"],
    ["listing-conflict", "manual"],
  ] as const)
    assert.deepEqual(run("flipkart-minutes", mode), [
      "open",
      "pick",
      `thriftto-location:test:${state}`,
    ]);
});

test("saved-address stores recognize a visible delivery PIN without a selector", () => {
  for (const provider of ["amazon-now", "flipkart-minutes"] as const) {
    assert.deepEqual(run(provider, "deliver"), [
      "thriftto-location:test:synced",
    ]);
    assert.deepEqual(run(provider, "unknown"), [
      "thriftto-location:test:unknown",
    ]);
  }
});

test("step traces are debug-only and withhold non-UI words and non-PIN digits", () => {
  assert.doesNotMatch(locationScript, /trace:|pickerNodes/);
  const traces = run("blinkit", "debug").filter((line) =>
    line.includes("trace:"),
  );
  assert.doesNotMatch(traces.join(""), /confidential|42|sample area/i);
  assert.match(traces.join(""), /location … ## 400001/i);
  const data = traces.map((line) => JSON.parse(line.split("trace:")[1] ?? ""));
  assert.deepEqual(
    data.map((row) => row.step),
    ["inspect", "open", "type", "suggestions", "choose", "synced"],
  );
  assert.equal(data.at(-1).headerMatch, true);
  assert.equal(data.at(-2).chosen, 0);
});

for (const provider of PROVIDERS) {
  test(`${provider}: sync uses a unique visible choice and checks the header`, () => {
    const saved = provider === "amazon-now" || provider === "flipkart-minutes";
    assert.equal(setupPage(provider).mode, saved ? "connect" : "address");
    const start = saved
      ? ["open"]
      : ["open", provider === "jiomart" ? area.pin : area.locality];
    assert.deepEqual(run(provider), [
      ...start,
      "pick",
      "thriftto-location:test:synced",
    ]);
    assert.deepEqual(run(provider, "ambiguous"), [
      ...start,
      "thriftto-location:test:manual",
    ]);
    assert.deepEqual(run(provider, "mismatch"), [
      ...start,
      "pick",
      "thriftto-location:test:manual",
    ]);
    assert.deepEqual(run(provider, "map"), [
      ...start,
      "pick",
      "thriftto-location:test:manual",
    ]);
    assert.deepEqual(run(provider, "navigate"), ["open"]);
  });
}

test("the single saved location accepts legacy PINs but not malformed defaults", () => {
  assert.deepEqual(restoreArea(area.pin), { pin: area.pin });
  assert.deepEqual(
    restoreArea(JSON.stringify({ ...area, label: " Home ", extra: true })),
    { ...area, label: "Home" },
  );
  assert.equal(restoreArea('{"pin":"000000"}'), undefined);
  assert.equal(restoreArea("bad"), undefined);
  const saved = JSON.stringify({ blinkit: "connected", scope: "old" });
  assert.deepEqual(restoreConnections(saved, null, null, "old"), {
    blinkit: "connected",
  });
  assert.deepEqual(restoreConnections(saved, null, null, "new"), {});
  assert.deepEqual(restoreConnections(saved, null, null), {});
  const legacy = JSON.stringify({
    blinkit: "connected",
    scope: JSON.stringify([area.pin, area.locality]),
  });
  assert.deepEqual(restoreConnections(legacy, null, null, area.pin), {
    blinkit: "connected",
  });
  assert.deepEqual(restoreConnections(legacy, null, null, "560001"), {});
  assert.deepEqual(
    restoreConnections('{"blinkit":"connected"}', null, null, area.pin),
    { blinkit: "connected" },
  );
});

function instamart(options: {
  hasPoint?: boolean;
  check?: boolean;
  sheet?: boolean;
  before?: string;
  after?: string;
  locality?: string;
  /** The page was already told to share before it reloaded. */
  reloaded?: string;
  /** The person taps the store's own button after the script gave up. */
  tap?: string;
  extra?: string;
  /** The address is not on the account icon's line. */
  stacked?: boolean;
  /** The header is empty until this many timer steps have run. */
  late?: number;
  /** Done is pressed on the same page afterwards. */
  done?: boolean;
}) {
  const {
    hasPoint = true,
    check = false,
    sheet = true,
    before,
    after,
    locality = `${area.locality}, Sample City`,
    reloaded,
    tap,
    extra = "",
    stacked = false,
    late,
    done = false,
  } = options;
  const { document, window: dom } = parseHTML(
    readFileSync(
      new URL(
        "../../../packages/capture/test/fixtures/instamart-location-sheet.html",
        import.meta.url,
      ),
      "utf8",
    ),
  );
  const actions: string[] = [];
  const find = (id: string) => {
    const el = document.getElementById(id);
    assert.ok(el);
    return el;
  };
  const dialog = find("sheet");
  const address = find("address");
  let steps = 0;
  if (late) address.textContent = "";
  else if (before !== undefined) address.innerHTML = before;
  if (!sheet) dialog.remove();
  address.addEventListener("click", () => {
    actions.push("open");
    document.body.append(dialog);
  });
  address.insertAdjacentHTML("afterend", extra);
  for (const el of document.querySelectorAll("#extra"))
    el.addEventListener("click", () => actions.push("pressed something else"));
  let next = after;
  dialog.querySelector("#share")?.addEventListener("click", () => {
    actions.push("share");
    dialog.remove();
    if (next !== undefined) address.innerHTML = next;
  });
  let front: Element;
  Object.assign(dom.HTMLElement.prototype, {
    getBoundingClientRect(this: Element) {
      front = this;
      // The search bar and the promotion are on other lines than the address.
      const top =
        /^(?:Search for|Best offers)/.test(this.textContent ?? "") ||
        (stacked && this.closest("#address"))
          ? 60
          : 0;
      return { width: 30, height: 30, left: 0, top };
    },
  });
  // linkedom has no capture phase, so a person's tap reaches these first by hand.
  const captured: ((event: object) => void)[] = [];
  const listen = document.addEventListener.bind(document);
  Object.assign(document, {
    elementFromPoint: () => front,
    addEventListener: (
      type: string,
      fn: (event: object) => void,
      options: AddEventListenerOptions,
    ) => (type === "click" ? captured.push(fn) : listen(type, fn, options)),
  });
  const url = setupPage("instamart", "address").uri;
  const window = {
    ReactNativeWebView: { postMessage: (text: string) => actions.push(text) },
    dispatchEvent: () => actions.push("point off"),
  };
  const inject = (check: boolean) =>
    runInNewContext(locationScript, {
      window,
      top: window,
      document,
      location: { href: url, pathname: "/instamart" },
      target: {
        pin: area.pin,
        locality,
        provider: "instamart",
        url,
        token: "t",
        hasPoint,
        check,
        ...(reloaded && { shared: reloaded }),
      },
      Event: dom.Event,
      HTMLInputElement: dom.HTMLInputElement,
      setTimeout: (fn: () => void) => {
        if (++steps === late) address.innerHTML = before ?? "";
        fn();
      },
    });
  inject(check);
  if (done) inject(true);
  if (tap !== undefined) {
    next = tap;
    document.body.append(dialog);
    const share = dialog.querySelector<HTMLElement>("#share");
    for (const fn of captured) fn({ target: share });
    share?.click();
    inject(true);
  }
  return actions
    .map((text) => text.replace("thriftto-location:t:", ""))
    .filter((text) => !/^shared:[-.\d]+$/.test(text));
}

test("Instamart's Share location sheet is answered with the chosen delivery point", () => {
  const set = `${area.locality} ⌄ Sample City`;
  assert.deepEqual(instamart({ after: set }), ["share", "point off", "synced"]);
  // A header button opens the sheet when it isn't already there, or shows another area.
  for (const before of [undefined, "Other Area ⌄ Sample City"])
    assert.deepEqual(
      instamart({ sheet: false, after: set, ...(before && { before }) }),
      ["open", "share", "point off", "synced"],
    );
  assert.deepEqual(instamart({ sheet: false, before: set }), [
    "point off",
    "synced",
  ]);
  // The store resolved the point to a differently named place: usable, but not confirmed.
  assert.deepEqual(instamart({ after: "Tower Road ⌄ Sample City" }), [
    "share",
    "point off",
    "unknown",
  ]);
});

test("Instamart's location is never assumed when the sheet stays or the header proves nothing", () => {
  // Without a chosen point the button would send the phone's own location.
  assert.deepEqual(instamart({ hasPoint: false }), ["manual"]);
  assert.deepEqual(instamart({}), ["share", "manual"]);
  // Done names the button only while it is there to tap.
  assert.deepEqual(instamart({ check: true }), ["tap-share"]);
  assert.deepEqual(instamart({ check: true, sheet: false }), ["manual"]);
  const other = "Other Area ⌄ Sample City";
  for (const after of [other, "", "Location Unserviceable"])
    assert.deepEqual(
      instamart({ before: other, after }),
      ["share", "manual"],
      after,
    );
  assert.deepEqual(instamart({ check: true, sheet: false, before: other }), [
    "manual",
  ]);
  // A delivery time that ticks over is not a new address.
  assert.deepEqual(
    instamart({
      before: `12 mins ⌄ ${other}`,
      after: `9mins ⌄ ${other}`,
    }),
    ["share", "manual"],
  );
  assert.deepEqual(instamart({ after: "Other Area 560001 ⌄ Sample City" }), [
    "share",
    "manual",
  ]);
});

test("a person's own tap on Share location counts like ours, but only if the header changes", () => {
  const other = "Other Area ⌄ Sample City";
  for (const [tap, expected] of [
    ["Tower Road ⌄ Sample City", ["point off", "unknown"]],
    [other, ["manual"]],
  ] as const)
    assert.deepEqual(
      instamart({ check: true, before: other, tap }),
      ["tap-share", "share", ...expected],
      tap,
    );
});

test("a reload after Share location never presses or reopens the sheet again", () => {
  assert.deepEqual(instamart({ reloaded: "1" }), ["tap-share"]);
  assert.deepEqual(
    instamart({ reloaded: "1", sheet: false, before: "Tower Road" }),
    ["point off", "unknown"],
  );
});

test("only a whole part of Instamart's header can name the chosen area", () => {
  const old = "Other Area ⌄ Sample City";
  for (const [locality, header] of [
    ["Ashok Nagar, Delhi", "New Ashok Nagar, Delhi"],
    ["Patel Nagar, New Delhi", "East Patel Nagar, New Delhi"],
    [
      "Patel Nagar, New Delhi",
      "<div>East Patel Nagar</div><div>New Delhi</div>",
    ],
    ["Sample Area, Sample City", "Sample Area Extension, Sample City"],
    ["Sample Area, Sample City", "Old Sample Area Road ⌄ Sample City"],
    [
      "Sample Area, Sample City",
      "12 Far Road, near Sample Area Metro, Sample City",
    ],
  ] as const) {
    assert.deepEqual(
      instamart({ locality, sheet: false, before: header, done: true }),
      ["open", "share", "manual", "manual"],
      header,
    );
    // Renamed to it after Share: usable, never confirmed.
    assert.deepEqual(
      instamart({ locality, before: old, after: header, done: true }),
      ["share", "point off", "unknown", "point off", "unknown"],
      header,
    );
  }
});

test("only the area with its city or PIN, and nothing else, ever confirms Instamart", () => {
  const situations = [
    { sheet: false, done: true },
    { done: true },
    { check: true, sheet: false },
    { hasPoint: false, sheet: false },
    { reloaded: "1", sheet: false },
    { after: true, done: true },
    { after: true, sheet: false },
  ];
  const results = (
    locality: string,
    header: string,
    { after, ...situation }: (typeof situations)[number],
  ) =>
    instamart({
      locality,
      ...situation,
      ...(after ? { before: "Other Area", after: header } : { before: header }),
    });
  for (const [locality, header] of [
    // The same area name in another city.
    ["Sector 5, Gurugram", "Sector 5, Noida"],
    ["Sector 5, Gurugram", "<div>Sector 5</div><div>Faridabad</div>"],
    ["MG Road, Bangalore", "MG Road, Pune"],
    // One name inside another.
    ["Ashok Nagar, Delhi", "New Ashok Nagar, Delhi"],
    ["New Ashok Nagar, Delhi", "Ashok Nagar, Delhi"],
    ["Sector 5, Gurugram", "Sector 50, Gurugram"],
    ["Sector 5, Gurugram", "Sector 15, Gurugram"],
    ["Sector 50, Gurugram", "Sector 5, Gurugram"],
    ["Sector 15, Gurugram", "Sector 5, Gurugram"],
    // No city.
    ["Sector 5, Gurugram", "Sector 5"],
    ["Sector 5, Gurugram", "<div>Sector 5</div><div>Tower Road</div>"],
    ["Sector 5", "Sector 5"],
    ["Sector 5", "Sector 5 ⌄ Noida"],
    ["Gurugram", "Gurugram"],
    ["Gurugram", "Far Road ⌄ Gurugram"],
    // A state or country in place of the city.
    ["Sector 5, Haryana", "Sector 5, Haryana"],
    ["Sector 5, Haryana", "Sector 5, Faridabad, Haryana"],
    ["Sector 5, India", "Sector 5, Noida, India"],
    ["Sector 5, Gurugram, Haryana", "Sector 5, Faridabad, Haryana"],
    ["Sector 5, Gurugram, India", "Sector 5, Noida, India"],
    // Another place beside the right words.
    ["Sector 5, Delhi", "Sector 5, Rohini, New Delhi"],
    ["Sector 5, Delhi", "<div>Sector 5</div><div>Dwarka, New Delhi</div>"],
    [
      "Sector 5, Delhi",
      "<div>Home</div><div>Flat 2, Sector 5, R K Puram, New Delhi</div>",
    ],
    ["Sample Area, Sample City", "Sample Area, Far Town, Sample City"],
    ["Sample Area, Sample City", `Sample Area, Far Town ${area.pin}`],
    // Another PIN.
    ["Sector 5, Gurugram", "Sector 5, Gurugram 999999"],
  ] as const)
    for (const situation of situations)
      assert.ok(
        !results(locality, header, situation).includes("synced"),
        `${locality} | ${header} | ${JSON.stringify(situation)}`,
      );
  for (const [locality, header] of [
    ["Sector 5, Gurugram", "Sector 5, Gurugram"],
    ["Sector 5, Gurugram", "<div>Sector 5</div><div>Gurgaon</div>"],
    ["Sector 5, Gurugram", "Sector 5, Gurugram, Haryana, India"],
    ["Sector 5, Gurugram", `Sector 5 ⌄ Gurugram, Haryana ${area.pin}`],
    ["Sector 5, Gurugram, Haryana", "Sector 5, Gurugram, Haryana"],
    [
      "Patel Nagar, New Delhi",
      "<div>8 MINS</div><div>Home</div><div>Patel Nagar, New Delhi</div>",
    ],
    ["Sector 5", `Sector 5, Haryana ${area.pin}`],
    ["Ashok Nagar, Delhi", "Ashok Nagar, Delhi"],
  ] as const)
    for (const situation of situations.filter((s) => s.hasPoint !== false))
      assert.ok(
        results(locality, header, situation).includes("synced"),
        `${locality} | ${header} | ${JSON.stringify(situation)}`,
      );
});

test("a header that names the chosen area without proving it ends as unconfirmed", () => {
  for (const [locality, header] of [
    ["Sector 5", "Sector 5 ⌄ Noida"],
    ["Sector 5, Gurugram", "<div>Sector 5</div>"],
    ["Sector 5, Delhi", "Sector 5, Rohini, New Delhi"],
    ["Sector 5, Gurugram", "Sector 5 ⌄ Tower Road, Gurgaon, Haryana"],
    ["Ashok Nagar, Delhi", "<div>Ashok Nagar</div><div>Far Road, Delhi</div>"],
    ["Patel Nagar, New Delhi", "Patel Nagar ⌄ Main Road, Delhi"],
  ] as const) {
    const options = { locality, sheet: false, before: header };
    // Share left the header as it was.
    assert.deepEqual(
      instamart(options),
      ["open", "share", "point off", "unknown"],
      header,
    );
    // Done never presses.
    assert.deepEqual(
      instamart({ ...options, check: true }),
      ["point off", "unknown"],
      header,
    );
  }
});

test("the chosen PIN beside another place is used but never confirmed", () => {
  for (const check of [false, true])
    assert.equal(
      instamart({
        check,
        sheet: false,
        before: `Far Road, Sample City ${area.pin}`,
      }).at(-1),
      "unknown",
    );
});

test("Done is not stuck while a picker covers a header naming the chosen area", () => {
  const open = { check: true, before: "Sample Area" };
  assert.deepEqual(instamart({ ...open, hasPoint: false }), ["unknown"]);
  // With Share there to tap, that stays the thing to do.
  assert.deepEqual(instamart(open), ["tap-share"]);
});

test("status texts after Share are not a new area, and the city's own line is not the old one", () => {
  const old = "<div>Other Area</div><div>Sample City</div>";
  for (const after of [
    "Select location",
    "Getting your location...",
    "Finding stores near you",
    "Unable to detect your location",
    "We don't deliver here",
    "Location not found",
    "Location not available",
    "We are not there yet",
    "Sorry",
    "Oops",
  ])
    assert.deepEqual(
      instamart({ before: old, after }),
      ["share", "manual"],
      after,
    );
  assert.deepEqual(
    instamart({
      before: old,
      after: "<div>Tower Road</div><div>Sample City</div>",
    }),
    ["share", "point off", "unknown"],
  );
});

test("a header that renders late is never taken for a new area", () => {
  const old = "Other Area ⌄ Sample City";
  const chosen = `${area.locality} ⌄ Sample City`;
  // In time for the press: the old area is read, and it has not changed.
  assert.deepEqual(instamart({ before: old, late: 3 }), ["share", "manual"]);
  assert.deepEqual(instamart({ before: chosen, late: 3 }), [
    "share",
    "point off",
    "synced",
  ]);
  // Too late for the press: only the chosen area's name is accepted.
  assert.deepEqual(instamart({ before: "", after: old }), ["share", "manual"]);
  assert.deepEqual(instamart({ before: "", after: chosen }), [
    "share",
    "point off",
    "synced",
  ]);
  // Done after an unread press, and after a person's own tap on an unread header.
  assert.deepEqual(
    instamart({ check: true, sheet: false, before: old, reloaded: "0" }),
    ["manual"],
  );
  assert.deepEqual(
    instamart({ check: true, sheet: false, before: chosen, reloaded: "0" }),
    ["point off", "synced"],
  );
  assert.deepEqual(instamart({ check: true, before: "", tap: old }), [
    "tap-share",
    "share",
    "manual",
  ]);
});

test("an unrecognised header never ends confirmed with a wrong area", () => {
  const old = "<div>Other Area</div><div>Sample City</div>";
  const errors = [
    "<div>Loading...</div>",
    "<div>Fetching your location...</div>",
    "<div>Something went wrong</div><div>Retry</div>",
    "<div>Location Unserviceable</div>",
    "<div>We are not here yet</div><div>Coming soon</div>",
  ];
  // Unread or unsettled at the press: the old area that renders later is not a new one.
  for (const before of ["", ...errors])
    assert.deepEqual(
      instamart({ before, after: old }),
      ["share", "manual"],
      before,
    );
  // Settled at the press: errors, and the old area with anything added, have not moved.
  for (const after of [
    ...errors,
    `<div>8 MINS</div>${old}`,
    `<div>Free delivery</div>${old}`,
  ]) {
    assert.deepEqual(
      instamart({ before: old, after, done: true }),
      ["share", "manual", "manual"],
      after,
    );
  }
  // Stacked under the icon, nothing is read at all.
  assert.deepEqual(instamart({ stacked: true, before: old, after: old }), [
    "share",
    "manual",
  ]);
  assert.deepEqual(
    instamart({ stacked: true, check: true, sheet: false, before: old }),
    ["manual"],
  );
});

test("a button beside Instamart's account icon is never taken for the address", () => {
  const role = '<div role="button" id="extra">Cart Sample City</div>';
  assert.deepEqual(instamart({ sheet: false, before: "", extra: role }), [
    "manual",
  ]);
  const cart = '<button type="button" id="extra">Cart Sample City</button>';
  assert.deepEqual(instamart({ sheet: false, before: "", extra: cart }), [
    "manual",
  ]);
  assert.deepEqual(
    instamart({
      sheet: false,
      before: `${area.locality} ⌄ Sample City`,
      extra: cart,
    }),
    ["point off", "synced"],
  );
});
