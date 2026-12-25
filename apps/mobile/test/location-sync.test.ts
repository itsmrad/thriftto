import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { parseHTML } from "linkedom";
import { amazonKnows } from "../amazon-press.ts";
import { locationDebugScript, locationScript } from "../capture.bundle.ts";
import { PROVIDERS, type Provider } from "../capture.ts";
import { placeOf } from "../confirm-area.ts";
import { lowest } from "../grid.ts";
import { restoreArea } from "../location.ts";
import { logByYou, logLocationTrace } from "../location-trace.ts";
import {
  initialConnection,
  restoreConnections,
  setupPage,
  storeTimeout,
} from "../search.ts";
import { accountPages } from "../session.ts";
import { logSessionTrace } from "../session-trace.ts";
import { layout } from "./layout.ts";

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
const named = `${area.locality}, Sample City`;

/** A store's search results stand there only once something is typed. The answer puts them back. */
function resultsLater(provider: Provider, root: ParentNode, rows: string) {
  if (
    !["instamart", "zepto", "jiomart", "blinkit", "bigbasket"].includes(
      provider,
    )
  )
    return () => {};
  const waiting = [...root.querySelectorAll(rows)].map((el) => {
    const nodes = [...el.childNodes];
    el.replaceChildren();
    return () => el.append(...nodes);
  });
  return () => {
    for (const show of waiting.splice(0)) show();
  };
}

/** Keeps what a page posts, apart from the header it hands over: that has its own tests. */
const answers = (posted: string[], places?: string[]) => (text: string) => {
  const place = /^thriftto-location:\w+:place:(.*)$/s.exec(text)?.[1];
  if (place) places?.push(place);
  // A note on the way, not a result.
  else if (!text.endsWith(":choosing")) posted.push(text);
};

test("Minutes and Now start at the address page, including a saved old login", () => {
  for (const provider of ["flipkart-minutes", "amazon-now"] as const) {
    assert.equal(initialConnection(provider), "address");
    assert.equal(setupPage(provider).mode, "address");
    assert.equal(
      restoreConnections(`{"${provider}":"login"}`, null, null)[provider],
      "address",
    );
  }
  // Other stores keep what they saved.
  assert.equal(
    restoreConnections('{"zepto":"login"}', null, null).zepto,
    "login",
  );
});

test("a password or code field at Minutes and Now is still a sign-in", () => {
  for (const provider of ["flipkart-minutes", "amazon-now"] as const)
    for (const field of [
      '<input type="password">',
      '<input autocomplete="one-time-code">',
    ])
      assert.deepEqual(
        signInLooks(
          `<p>Login to see saved addresses</p><input placeholder="Search for area"><form>${field}</form>`,
          { provider },
        ),
        ["login", 1],
        `${provider} ${field}`,
      );
});

/** Our point in place of the phone's position, as the position script leaves it. */
function standIn() {
  return {
    geolocation: {
      getCurrentPosition: Object.assign(() => {}, { thrifttoPoint: true }),
    },
  };
}

function run(provider: Provider, mode = "match", places?: string[]) {
  const saved = provider === "amazon-now" || provider === "flipkart-minutes";
  const { document, window: dom } = parseHTML(
    `<html><body><div ${headers[provider]}>Set location</div>${provider === "amazon-now" && !/^(?:signed-in|account-)/.test(mode) ? signIn : ""}</body></html>`,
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
  if (mode === "locality") chip.textContent = `Deliver to ${named}`;
  if (mode.startsWith("names")) {
    chip.setAttribute("aria-label", "Your place");
    chip.innerHTML = `<span>8<!-- --> mins</span><style>x</style><b>Home</b><p> Sample Heights, Flat 1</p>`;
    if (mode === "names-long") chip.append("Sample ".repeat(50));
    if (mode === "names-list")
      document.body.insertAdjacentHTML(
        "beforeend",
        '<section role="dialog">Saved addresses</section>',
      );
    if (mode === "names-twice")
      chip.insertAdjacentHTML("afterend", chip.outerHTML);
    if (mode === "names-login")
      document.body.insertAdjacentHTML("beforeend", '<input type="password">');
    if (mode === "names-check")
      document.body.insertAdjacentHTML(
        "beforeend",
        '<iframe src="https://example.com/captcha"></iframe>',
      );
  }
  if (mode.startsWith("minutes-chip")) {
    const title = mode.endsWith("mismatch")
      ? "Other Area, Sample City"
      : mode.endsWith("block")
        ? `B Block Road, ${named}`
        : named;
    const link = mode.endsWith("product") ? 'href="/product"' : "";
    const eta = mode.endsWith("clickable") ? "" : "In 8 mins";
    const parent = chip.parentElement;
    chip.outerHTML = `<a ${link}><svg></svg><span>${eta}</span><div>Home · ${title}</div></a>`;
    const anchor = parent?.querySelector("a");
    if (!eta && anchor) anchor.onclick = () => {};
  }
  if (mode === "select-location")
    chip.innerHTML =
      "<div>Delivery in 8 minutes</div><div>Select Location</div>";
  if (mode.startsWith("zepto-header")) {
    const address = mode === "zepto-header-conflict" ? "560001" : named;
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
  const stopped: Record<string, string> = {
    robot: '<p>Verify you are human</p><input type="password">',
    "robot-frame": '<iframe src="https://example.com/challenge"></iframe>',
    denied: '<p>Access denied</p><div role="dialog">Log in</div>',
    "denied-priced": "<p>Access denied</p><span>₹32</span>",
    "gps-denied": "<p>Location access denied. Enter your address below</p>",
    "permission-denied": "<h1>Permission: Access denied</h1>",
    "dash-denied": "<h1>Location - Access Denied</h1>",
    traffic: "<p>Unusual traffic near you: delivery may take longer</p>",
  };
  document.body.insertAdjacentHTML("beforeend", stopped[mode] ?? "");
  if (mode === "closed")
    document.body.insertAdjacentHTML(
      "beforeend",
      "<p>Closed for the day! We’ll be back at 6 AM.</p>",
    );
  if (mode.startsWith("allow")) {
    document.body.insertAdjacentHTML(
      "beforeend",
      `<button data-testid="loginButton">Login/ Sign Up</button><section role="alertdialog" aria-modal="true">Allow bigbasket to detect the current location of this device for quick browsing and checkout experience.<button>Block</button><button>Allow</button></section>`,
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
        ? `<span>Delivery in 8 mins</span><span>${named}</span>`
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
  if (mode === "again-sheet") {
    document.body.insertAdjacentHTML(
      "beforeend",
      provider === "jiomart"
        ? '<aside role="dialog"><button class="AppDownloadSheet__closeBtn"></button></aside><button id="other">Select manually</button>'
        : '<aside role="dialog" class="chakra-modal__content"><button>Continue with web</button></aside>',
    );
    document
      .querySelector("#other")
      ?.addEventListener("click", () => assert.fail("opened the picker"));
    document.querySelector("aside button")?.addEventListener("click", () => {
      actions.push("web");
      document.querySelector("aside")?.remove();
      chip.textContent = area.pin;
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
    ? `<div data-testid="saved-address">${area.locality}, ${area.pin}</div>`
    : mode === "basket-picker"
      ? `<div class="chakra-modal__body"><div><div><p class="chakra-text">${area.pin}</p><p class="chakra-text">Sample City, India</p></div><div><p class="chakra-text">${area.pin}, Wrong Street</p><p class="chakra-text">Other City, India</p></div></div></div>`
      : mode === "jiomart"
        ? `<div class="AddressListModal__search-results">
          <button class="AddressListModal__search-result-item"><span class="AddressListModal__search-result-title">${area.locality}</span> <span class="AddressListModal__search-result-description">Sample City, Maharashtra, India</span></button>
          <button class="AddressListModal__search-result-item"><span class="AddressListModal__search-result-title">Other Area</span> <span class="AddressListModal__search-result-description">Sample City, Maharashtra, India</span></button>
        </div>`
        : mode === "jiomart-prompt"
          ? `<div role="option">${named}, Maharashtra, India</div>`
          : provider === "blinkit"
            ? `<div class="LocationSearchList__LocationListItem-a">${named}, Maharashtra, India</div>`
            : provider === "bigbasket"
              ? `<div role="option">${area.pin}, ${area.locality}, India</div>`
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
      `<section><input placeholder="Search by area, street name, pin code"><p>Saved addresses</p><div>${guest ? "Login to see saved addresses" : `${area.locality}, Sample City ${area.pin}`}</div></section>`,
    );
    const section = document.querySelector("section");
    if (mode === "preview-ambiguous")
      section?.insertAdjacentHTML(
        "beforeend",
        `<div>${area.locality}, Another Street ${area.pin}</div>`,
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
          '<input id="GLUXZipUpdateInput"><div class="GLUX_Full_Width_Mobile_Zip"><input type="submit" value="Apply"></div>';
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
    const showResults = resultsLater(
      provider,
      section,
      '[role=option],.AddressListModal__search-result-item,[class*="LocationListItem"],.chakra-modal__body > div > div',
    );
    section.querySelector("input")?.addEventListener("input", () => {
      actions.push(section.querySelector("input")?.value ?? "");
      showResults();
    });
    section
      .querySelector("section > button")
      ?.addEventListener("click", () => assert.fail("unrelated control"));
    section
      .querySelector(
        "[role=option],[role=listbox] > div,[data-testid=saved-address],.AddressListModal__search-result-item,.chakra-modal__body > div > div",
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
              : provider === "instamart" || provider === "blinkit"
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
    ReactNativeWebView: { postMessage: answers(actions, places) },
  };
  runInNewContext(mode === "debug" ? locationDebugScript : locationScript, {
    window,
    top: window,
    document,
    location,
    navigator: standIn(),
    target: {
      ...area,
      hasPoint:
        mode === "point-map" || mode === "allow" || mode === "allow-off",
      // "allow-off": a set-up the user didn't just start.
      ...(mode.startsWith("allow") && { placed: mode !== "allow-off" }),
      // Blinkit's rows show no PIN: only an area with its city is chosen there.
      ...((provider === "blinkit" ||
        /^(?:jiomart|locality|mobile|zepto-header|minutes-chip)/.test(
          mode,
        )) && {
        locality: named,
      }),
      ...(mode.endsWith("block") && {
        locality: `${area.locality} ${mode.includes("other") ? "A" : "B"} Block, Sample City`,
      }),
      provider,
      url,
      token: "test",
      accountOnly,
      check:
        mode === "unknown" ||
        mode.startsWith("names") ||
        mode.startsWith("again") ||
        mode === "select-location" ||
        mode.startsWith("zepto-header-") ||
        mode.startsWith("minutes-chip"),
      ...((mode.startsWith("again") || mode === "names-late") && {
        waits: true,
      }),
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
      if (mode === "again") chip.textContent = `${area.locality}, ${area.pin}`;
      if (mode === "names-late")
        document.body.insertAdjacentHTML(
          "beforeend",
          '<input type="password">',
        );
      if (mode === "again-other") chip.textContent = "Other Area 560001";
      if (mode === "account-delayed")
        chip.innerHTML = "<div><svg></svg>Log out</div>";
      if (mode === "interrupted" && actions.includes("open"))
        document.dispatchEvent(new dom.Event("pointerdown"));
      fn();
    },
  });
  // The guest's line that this function added is told every time.
  return provider !== "amazon-now"
    ? actions
    : actions.filter((said) => !said.endsWith("session:guest"));
}

test("Minutes sync posts session state before completion without profile text", () => {
  assert.deepEqual(run("flipkart-minutes", "signed-in"), [
    "thriftto-location:test:session:unclear",
    "thriftto-location:test:synced",
  ]);
});

test("Minutes hours take precedence over a location picker", () => {
  assert.deepEqual(run("flipkart-minutes", "closed"), [
    "thriftto-location:test:closed:6 AM",
  ]);
});

test("Minutes preview leaves a guest to set the place and never presses a saved address", () => {
  assert.deepEqual(run("flipkart-minutes", "preview-ambiguous"), [
    "thriftto-location:test:manual",
  ]);
  assert.deepEqual(run("flipkart-minutes", "preview-guest"), [
    "thriftto-location:test:manual",
  ]);
  assert.deepEqual(run("flipkart-minutes", "preview-saved"), [
    "thriftto-location:test:manual",
  ]);
});

test("BigBasket only accepts the store's location prompt with a chosen point", () => {
  assert.deepEqual(run("bigbasket", "allow"), [
    // The app keeps this, so that a page loaded again isn't pressed again.
    "thriftto-location:test:shared:0",
    "allow",
    "confirm",
    "thriftto-location:test:session:guest",
    "thriftto-location:test:synced",
  ]);
  assert.deepEqual(run("bigbasket", "allow-no-point"), [
    "thriftto-location:test:session:guest",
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
    "thriftto-location:test:no-control",
  ]);
  assert.deepEqual(run("zepto", "mobile"), ["thriftto-location:test:synced"]);
  // Minutes' header is known by the delivery time over the place. Without it a line may be a hint: not pressed either.
  assert.deepEqual(run("flipkart-minutes", "mobile"), [
    "thriftto-location:test:unknown",
  ]);
  // No record shows such a button at JioMart: it answers what is typed.
  assert.deepEqual(run("jiomart", "apply"), [
    "open",
    area.pin,
    "thriftto-location:test:manual",
  ]);
  assert.deepEqual(run("amazon-now", "glow"), [
    "open",
    "thriftto-location:test:no-control",
  ]);
  assert.deepEqual(run("bigbasket", "hydrate"), [
    "hydrate",
    "open",
    area.locality,
    "pick",
    "thriftto-location:test:synced",
  ]);
});

test("BigBasket continues on web; JioMart recognizes its mobile result buttons", () => {
  assert.deepEqual(run("jiomart", "jiomart-prompt"), [
    "dismiss",
    "manual",
    "open",
    named,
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
    named,
    "pick",
    "thriftto-location:test:synced",
  ]);
});

test("Minutes recognizes a matching ETA address control, not a product link or another area", () => {
  assert.deepEqual(run("flipkart-minutes", "minutes-chip"), [
    "thriftto-location:test:synced",
  ]);
  for (const mode of [
    // Without the delivery time it may be a tile.
    "minutes-chip-clickable",
    "minutes-chip-product",
    "minutes-chip-mismatch",
    // Its words in another order are not the area as a whole part.
    "minutes-chip-block",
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

test("Zepto falls back to a location control, and a button it was never seen with is the user's", () => {
  assert.deepEqual(run("zepto", "confirm-location"), [
    "open",
    area.locality,
    "pick",
    "thriftto-location:test:manual",
  ]);
});

test("reading a place again waits for its header and never opens or changes anything", () => {
  for (const provider of PROVIDERS) {
    const post = (state: string) => [`thriftto-location:test:${state}`];
    assert.deepEqual(run(provider, "again"), post("synced"), provider);
    assert.deepEqual(run(provider, "again-other"), post("manual"), provider);
    // Without a header it ends too, and proves nothing.
    assert.doesNotMatch(run(provider, "again-never").join(), /open|synced/);
  }
});

test("reading a place again only closes the store's own app sheet", () => {
  for (const provider of ["jiomart", "bigbasket"] as const)
    assert.deepEqual(
      run(provider, "again-sheet"),
      ["web", "thriftto-location:test:synced"],
      provider,
    );
});

test("a page hands over its header as it stands, for the user to judge", () => {
  for (const provider of PROVIDERS) {
    const places: string[] = [];
    run(provider, "names", places);
    // From Now's home the app goes on to amazon.in, and hands over what stands there.
    if (provider === "amazon-now") {
      assert.deepEqual(places, []);
      continue;
    }
    assert.equal(places.length, 1, provider);
    const { text, label, parts } = JSON.parse(places[0] ?? "");
    assert.match(text, /Sample Heights, Flat 1/);
    assert.equal(label, "Your place");
    assert.deepEqual(parts, ["8 mins", "Home", " Sample Heights, Flat 1"]);
    // Nothing when the page isn't clear, and not needed once the page proves the place.
    for (const mode of [
      "names-list",
      "names-twice",
      "names-login",
      "names-check",
      "names-late",
      "names-long",
      "unknown",
      "again",
    ]) {
      const none: string[] = [];
      run(provider, mode, none);
      assert.deepEqual(none, [], `${provider}: ${mode}`);
    }
  }
});

test("the log has its own words for a user's yes, and only in development", (t) => {
  const log = t.mock.method(console, "log", () => {});
  const dev = globalThis as typeof globalThis & { __DEV__?: boolean };
  const previous = dev.__DEV__;
  t.after(() => Object.assign(dev, { __DEV__: previous }));
  dev.__DEV__ = false;
  logByYou("zepto", true);
  assert.equal(log.mock.callCount(), 0);
  dev.__DEV__ = true;
  logByYou("zepto", true);
  logByYou("zepto", false);
  assert.deepEqual(
    log.mock.calls.map((call) => call.arguments),
    [
      ["[thriftto-location] zepto area confirmed by the user, not by its page"],
      ["[thriftto-location] zepto area no longer confirmed by the user"],
    ],
  );
});

test("a user interaction stops the picker before it selects a location", () => {
  assert.deepEqual(run("zepto", "interrupted"), [
    "open",
    "thriftto-location:test:manual",
  ]);
});

/**
 * Zepto's list of places as the tester saw it: a name and "area, city, state, India", no mark of ours, no PIN.
 * GUESS: the tags, and that a press on the address reaches the row.
 */
function zeptoList(
  rows: string[],
  {
    locality = "Sector 5, Gurugram",
    pin = "122001",
    /** The header once a row was pressed. */
    after = "Sector 5, Gurugram",
    covered = false,
    /** The place in the header before that. */
    before = "Select Location",
    /** What the list holds until something is typed. */
    first = [] as string[],
    /** What the list, still open, shows after the press. */
    then = "",
  } = {},
) {
  const { document, window: dom } = parseHTML(
    `<html><body><div class="x_location-eta"><button><h3 data-testid="user-address">${before}</h3></button></div></body></html>`,
  );
  const did: string[] = [];
  const chip = document.querySelector("h3");
  assert.ok(chip);
  chip.closest("button")?.addEventListener("click", () => {
    did.push("open");
    document.body.insertAdjacentHTML(
      "beforeend",
      '<div data-testid="address-modal"><div data-testid="address-search-input"><input placeholder="Search a new address"></div><ul></ul></div>',
    );
    const modal = document.querySelector('[data-testid="address-modal"]');
    const list = modal?.querySelector("ul");
    assert.ok(modal && list);
    const show = (rows: string[], from = "") => {
      list.innerHTML = rows.map((row) => `<div>${row}</div>`).join("");
      Array.from(list.children).forEach((row, i) => {
        row.addEventListener("click", () => {
          did.push(`${from}row ${i}`);
          if (then) {
            list.innerHTML = then;
            list
              .querySelector("button")
              ?.addEventListener("click", () => did.push("confirm"));
            return;
          }
          modal.remove();
          chip.textContent = after;
        });
      });
    };
    show(first, "first ");
    modal.querySelector("input")?.addEventListener("input", () => show(rows));
  });
  let front: Element;
  Object.assign(dom.HTMLElement.prototype, {
    getBoundingClientRect(this: Element) {
      front = this;
      return { width: 30, height: 30, left: 0, top: 0 };
    },
  });
  Object.assign(document, {
    elementFromPoint: () =>
      covered && front.closest("ul") ? document.body : front,
  });
  const window = { ReactNativeWebView: { postMessage: answers(did) } };
  const href = "https://www.zepto.com/";
  runInNewContext(locationScript, {
    window,
    top: window,
    document,
    location: { href, pathname: "/" },
    target: {
      provider: "zepto",
      pin,
      locality,
      url: href,
      token: "test",
      check: false,
    },
    Event: dom.Event,
    HTMLInputElement: dom.HTMLInputElement,
    setTimeout: (fn: () => void) => fn(),
  });
  return did.map((step) => step.replace("thriftto-location:test:", ""));
}
const zeptoRow = (name: string, address: string) =>
  `<svg></svg><div><p>${name}</p><p>${address}, India</p></div>`;

test("Zepto's one row that is our area in our city is chosen by its text, and its header still has to prove it", () => {
  const ours = zeptoRow("Sector 5", "Gurugram, Haryana");
  const others = [
    zeptoRow("Sector 5 Market", "Sector 5, Gurugram, Haryana"),
    zeptoRow("Sector 50", "Gurugram, Haryana"),
    zeptoRow("Sector 5", "Noida, Uttar Pradesh"),
    zeptoRow("Sector 5 Extension", "Gurugram, Haryana"),
  ];
  assert.deepEqual(zeptoList([ours]), ["open", "row 0", "synced"]);
  assert.deepEqual(zeptoList(["<p>Sector 5, Gurugram, Haryana, India</p>"]), [
    "open",
    "row 0",
    "synced",
  ]);
  assert.deepEqual(zeptoList([...others, ours]), ["open", "row 4", "synced"]);
  for (const [row, locality, pin, after] of [
    // The city's other name counts.
    [
      zeptoRow("Sector 5", "Gurgaon, Haryana"),
      "Sector 5, Gurugram",
      "122001",
      "Sector 5, Gurgaon",
    ],
    [
      zeptoRow("Karol Bagh", "New Delhi, Delhi"),
      "Karol Bagh, New Delhi",
      "110005",
      "Karol Bagh, New Delhi",
    ],
    [
      zeptoRow("Karol Bagh", "Delhi"),
      "Karol Bagh, New Delhi",
      "110005",
      "Karol Bagh, Delhi",
    ],
  ] as const)
    assert.deepEqual(
      zeptoList([row], { locality, pin, after }),
      ["open", "row 0", "synced"],
      row,
    );
  // A change of place, with the user's own addresses in the list until we type.
  assert.deepEqual(
    zeptoList([...others, ours], {
      before: "Karol Bagh, New Delhi",
      first: [zeptoRow("Home", "Sector 9, Gurugram, Haryana"), others[1] ?? ""],
    }),
    ["open", "row 4", "synced"],
  );
  // Pressing the right row proves nothing yet.
  for (const after of ["Sector 5", "Sector 5, Noida", "Sector 50, Gurugram"])
    assert.deepEqual(zeptoList([ours], { after }), [
      "open",
      "row 0",
      "unknown",
    ]);
});

test("a row of another sector is never pressed, even as the only one, and a block needs its own", () => {
  const block = "Block B, Sector 43, Gurugram";
  const phase = "DLF Phase 5, Sector 43, Gurugram";
  for (const [locality, name, address, pressed] of [
    [block, "Block B", "Sector 43, Gurugram, Haryana", true],
    [block, "Block B", "Sector 54, Gurugram, Haryana", false],
    [block, "Block B", "Sector 54, Sector 43, Gurugram, Haryana", false],
    [block, "Block B", "Gurugram, Haryana", false],
    [block, "Block B", "Old Town, Gurugram, Haryana", false],
    [phase, "DLF Phase 5", "Sector 43, Gurugram, Haryana", true],
    [phase, "DLF Phase 5", "Gurugram, Haryana", true],
    [phase, "DLF Phase 5", "Sector 54, Gurugram, Haryana", false],
    [phase, "DLF Phase 5", "Block C, Gurugram, Haryana", false],
    // Without a sector of the user's own, a name that stands for one place may have one.
    ["DLF Phase 5, Gurugram", "DLF Phase 5", "Sector 43, Gurugram", true],
    ["Sector 5, Gurugram", "Sector 5", "Gurugram, Haryana", true],
    ["Sector 5, Gurugram", "Sector 5", "Sector 5, Gurugram, Haryana", true],
    ["Sector 5, Gurugram", "Sector 5", "Phase 2, Gurugram, Haryana", false],
  ] as const)
    assert.deepEqual(
      zeptoList([zeptoRow(name, address)], { locality, after: locality }),
      pressed ? ["open", "row 0", "synced"] : ["open", "manual"],
      `${locality} | ${name}, ${address}`,
    );
});

test("a row of Zepto's is read whole: marked words, cut names, stop words and what stands before the city", () => {
  const ours = zeptoRow("Sector 5", "Gurugram, Haryana");
  const raw = (inner: string) => `<svg></svg><div>${inner}</div>`;
  const address = "<p>Gurugram, Haryana, India</p>";
  const at = (locality: string, pin = "122001") => ({
    locality,
    pin,
    after: locality,
  });
  const noida = at("Sector 5, Noida", "201301");
  const phase = at("DLF Phase 5, Gurugram");
  const blr = "Bengaluru, Karnataka";
  for (const [row, opts] of [
    [ours, {}],
    [raw(`<p><b>Sector 5</b></p>${address}`), {}],
    [raw(`<p><b>Sector</b> <b>5</b></p>${address}`), {}],
    [raw("<p>Sector 5</p><p><b>Noida</b>, Uttar Pradesh, India</p>"), noida],
    [`<button type="button" aria-label="Sector 5">${ours}</button>`, {}],
    [zeptoRow("DLF Phase 5", "Golf Course Road, Gurugram, Haryana"), phase],
    [zeptoRow("Koramangala", blr), at("Koramangala, Bengaluru", "560034")],
  ] as const)
    assert.deepEqual(zeptoList([row], opts), ["open", "row 0", "synced"], row);
  for (const [row, opts] of [
    // A word marked inside a longer name.
    [raw(`<p><b>Sector 5</b> Market</p>${address}`), {}],
    [raw(`<p><b>DLF Phase 5</b> Metro Station</p>${address}`), phase],
    [raw(`<div><p>Sector 5</p><p>Market</p></div>${address}`), {}],
    [
      raw("<p>Sector 5</p><p>Greater <b>Noida</b>, Uttar Pradesh, India</p>"),
      noida,
    ],
    [zeptoRow("Sector 5, Extension", "Gurugram, Haryana"), {}],
    // Cut names.
    [
      zeptoRow("Sector 5…", "Gurugram, Haryana"),
      { after: "Sector 5…, Gurugram" },
    ],
    [zeptoRow("Sector 5...", "Gurugram, Haryana"), {}],
    [zeptoRow("Sector 5", "Gurug…, Haryana"), {}],
    // Only a number, and no sector of the user's own.
    [
      zeptoRow("Block B", "Sample Society, Noida, Uttar Pradesh"),
      at("Block B, Noida", "201301"),
    ],
    [
      zeptoRow("Block B", "Noida, Uttar Pradesh"),
      at("Block B, Noida", "201301"),
    ],
    [zeptoRow("Phase 1", "Gurugram, Haryana"), at("Phase 1, Gurugram")],
    [
      zeptoRow("Phase 1", "DLF City, Gurugram, Haryana"),
      at("Phase 1, Gurugram"),
    ],
    [zeptoRow("5th Block", blr), at("5th Block, Bengaluru", "560034")],
    [zeptoRow("4th Cross", blr), at("4th Cross, Bengaluru", "560034")],
    [zeptoRow("Lane 4", "Pune, Maharashtra"), at("Lane 4, Pune", "411001")],
    [zeptoRow("Sector 5", "New Delhi, Delhi"), at("Sector 5, Delhi", "110085")],
    // Orders, pays or agrees, anywhere in the row or its button.
    [raw(`<p>Sector 5</p><p>Order now</p>${address}`), {}],
    [raw(`<p>Sector 5</p>${address}<p>Order now</p>`), {}],
    [raw(`<p>Sector 5</p><p>You agree to the Terms</p>${address}`), {}],
    [`${ours}<p>By going on you accept the policy</p>`, {}],
    ...["Checkout", "Accept and continue", "Purchase", "Pay \u20B920"].map(
      (words) =>
        [
          `<button type="button" aria-label="${words}">${ours}</button>`,
          {},
        ] as const,
    ),
    [zeptoRow("Sector 5", "Place Order Road, Gurugram, Haryana"), {}],
    // Another PIN, town or area before our city, and the user's own address named after the area.
    [zeptoRow("Sector 5", "122505, Gurugram, Haryana"), {}],
    [zeptoRow("DLF Phase 5", "122505, Gurugram, Haryana"), phase],
    [zeptoRow("Sector 5", "Manesar, Gurugram, Haryana"), {}],
    [zeptoRow("DLF Phase 5", "Manesar, Gurugram, Haryana"), phase],
    [zeptoRow("DLF Phase 5", "DLF Phase 1, Gurugram, Haryana"), phase],
    [zeptoRow("DLF Phase 5", "Gurugram, Manesar, Haryana"), phase],
    [zeptoRow("Sector 5", "H 12, Sample Tower, Gurugram, Haryana"), {}],
  ] as const)
    assert.deepEqual(zeptoList([row], opts), ["open", "manual"], row);
  // The list stays open and offers another address, or ours with a price.
  for (const then of [
    '<div>Home, Sample Tower, Another City <button type="button">Deliver here</button></div>',
    '<div>Order total \u20B9199 <button type="button">Confirm location</button></div>',
  ])
    assert.deepEqual(zeptoList([ours], { then }), ["open", "row 0", "manual"]);
});

test("of several rows of Zepto's with our area's exact name in our city the first one is pressed", () => {
  const place = {
    locality: "DLF Phase 1, Gurugram",
    pin: "122002",
    after: "DLF Phase 1, Gurugram",
  };
  const same = [
    zeptoRow("DLF PHASE 1", "Sector 26, Gurugram, Haryana"),
    zeptoRow("DLF Phase 1", "Block B, Gurugram, Haryana"),
    zeptoRow("DLF phase 1", "Gurugram, Haryana"),
  ];
  const wrong = [
    zeptoRow("DLF Phase 1 Market", "Gurugram, Haryana"),
    zeptoRow("DLF Phase 1", "Noida, Uttar Pradesh"),
    zeptoRow("DLF Phase 1", "Manesar, Gurugram, Haryana"),
  ];
  assert.deepEqual(zeptoList(same, place), ["open", "row 0", "synced"]);
  assert.deepEqual(zeptoList([...wrong, ...same], place), [
    "open",
    "row 3",
    "synced",
  ]);
  assert.deepEqual(zeptoList(wrong, place), ["open", "manual"]);
  // One that stood there before we typed is an address of the user's own.
  const [own = "", other = ""] = same;
  assert.deepEqual(zeptoList([own], { ...place, first: [own] }), [
    "open",
    "manual",
  ]);
  assert.deepEqual(zeptoList([own, other], { ...place, first: [own] }), [
    "open",
    "row 1",
    "synced",
  ]);
});

test("a row that stood in Zepto's list before we typed stays the user's, also when the list around it changed", () => {
  const place = {
    locality: "DLF Phase 1, Gurugram",
    pin: "122002",
    after: "DLF Phase 1, Gurugram",
  };
  const own = zeptoRow("DLF Phase 1", "Sector 26, Gurugram, Haryana");
  const gurgaon = own.replace("Gurugram", "Gurgaon");
  const other = zeptoRow("Other Town", "Gurugram, Haryana");
  const found = zeptoRow("DLF Phase 1", "Block B, Gurugram, Haryana");
  const group = (...rows: string[]) =>
    `<p>Your addresses</p>${rows.map((row) => `<div>${row}</div>`).join("")}`;
  for (const [before, now] of [
    [group(own, other), group(own)],
    [own, `${own}<span>2 km</span>`],
    // It loses its distance, its label or the PIN, also with the city under its other name.
    [own.replace("</div>", "<span>2 km</span></div>"), own],
    [own.replace("<div>", "<div><i>2 km</i>"), own],
    [own.replace("<div>", "<div><i>Home</i>"), own],
    [own.replace(", India", " 122002, India"), own],
    [gurgaon.replace("</div>", "<span>2 km</span></div>"), gurgaon],
    // It comes late.
    ["", `<i>Home</i>${own}`],
    [own, own.replace("</div>", "<span>2 km</span></div>")],
    [`${own}<span>1.5 km</span>`, `${own}<span>2 km</span>`],
    [
      own.replace("</div>", "<span>900 m</span></div>"),
      own.replace("</div>", "<span>2 km</span></div>"),
    ],
  ] as const)
    assert.deepEqual(zeptoList([now, found], { ...place, first: [before] }), [
      "open",
      "row 1",
      "synced",
    ]);
  assert.deepEqual(zeptoList([`<p>Saved Addresses</p>${own}`], place), [
    "open",
    "manual",
  ]);
  // Beside the user's "Home" in the same area a result can't be told from it.
  const home = zeptoRow("Home", "DLF Phase 1, Block B, Gurugram, Haryana");
  assert.deepEqual(zeptoList([found], { ...place, first: [home] }), [
    "open",
    "manual",
  ]);
});

test("a saved row of Zepto's stays the user's whatever stood in it before we typed, and a result beside another address is ours", () => {
  const place = {
    locality: "DLF Phase 1, Gurugram",
    pin: "122002",
    after: "DLF Phase 1, Gurugram",
  };
  const own = zeptoRow("DLF Phase 1", "Sector 26, Gurugram, Haryana");
  const left = (first: string[], now: string) =>
    assert.deepEqual(
      zeptoList([now], { ...place, first }),
      ["open", "manual"],
      `${first} -> ${now}`,
    );
  for (const beside of ["Home", "Mom", "Mom's place", "2 km away", "10 mins"]) {
    const text = `<i>${beside}</i>`;
    for (const row of [
      own.replace("<div>", `<div>${text}`),
      own.replace("</p><p>", `</p>${text}<p>`),
      own.replace("</div>", `${text}</div>`),
    ]) {
      left([row], own);
      left([own], row);
    }
  }
  const gurgaon = own.replace("Gurugram", "Gurgaon");
  left([gurgaon], own);
  left([own], gurgaon);
  left([own.replace("Sector 26,", "Sector 26, 122002,")], own);
  left([own.replace("Sector 26", "12, Sector 26")], own);
  // It comes late, under a heading.
  for (const heading of ["Saved Addresses", "Your addresses", "Saved"])
    left([], `<h4>${heading}</h4>${own}`);
  // Also where the list marks its rows.
  const marked =
    '<div data-testid="address-suggestion">DLF Phase 1, Gurugram, Haryana 122002, India</div>';
  left([marked], marked);
  left([], `<h4>Saved Addresses</h4>${marked}`);
  left([], marked.replace(">DLF", ">Home, DLF"));
  assert.deepEqual(zeptoList([marked], place), ["open", "row 0", "synced"]);
  // The user's flat in the same area is another address than the result.
  for (const flat of ["Sector 26, Gurugram", "Gurugram"])
    assert.deepEqual(
      zeptoList([own], {
        ...place,
        first: [zeptoRow("Home", `Flat 3, DLF Phase 1, ${flat}, Haryana`)],
      }),
      ["open", "row 0", "synced"],
    );
});

test("Zepto's list is left to the user, with its page open, unless a row is ours", () => {
  const ours = zeptoRow("Sector 5", "Gurugram, Haryana");
  for (const rows of [
    [],
    [zeptoRow("Sector 5 Market", "Sector 5, Gurugram, Haryana")],
    [zeptoRow("Sector 5", "Noida, Uttar Pradesh")],
    // Our city's name must stand where the city does.
    [zeptoRow("Sector 5", "Gurugram, Noida, Uttar Pradesh")],
    [zeptoRow("Sector 5", "Gurugram, Uttar Pradesh")],
    [zeptoRow("Sector 5", "Gurugram Road, Haryana")],
    [zeptoRow("Sector 5", "Haryana")],
    // A saved address is the user's own.
    [zeptoRow("Home", "Sector 5, Gurugram, Haryana")],
    [zeptoRow("Sector 5", "Gurugram, Haryana").replace("India", "Nepal")],
    [`<a href="/x">${ours}</a>`],
    // An address with no name above it.
    [
      "<p>Sector 5, Gurugram, Haryana, India</p>",
      zeptoRow("Sector 50", "Gurugram, Haryana"),
    ],
  ])
    assert.deepEqual(zeptoList(rows), ["open", "manual"], rows.join());
  assert.deepEqual(zeptoList([ours], { covered: true }), ["open", "manual"]);
  for (const row of [ours, zeptoRow("Sector 5", "Haryana")])
    assert.deepEqual(zeptoList([row], { locality: "Sector 5" }), [
      "open",
      "manual",
    ]);
});

test("account checks wait for visible session evidence but ignore phone login pages", () => {
  assert.deepEqual(run("jiomart", "account-delayed"), [
    "thriftto-location:test:session:signed-in",
  ]);
  assert.deepEqual(run("jiomart", "account-login"), []);
  assert.deepEqual(run("jiomart", "account-unknown"), []);
  // Amazon's guest is asked at every checkout until a page says otherwise: so it says that nothing was found.
  assert.deepEqual(run("amazon-now", "account-unknown"), [
    "thriftto-location:test:session:unclear",
  ]);
  assert.deepEqual(run("amazon-now", "account-login"), []);
});

test("Zepto and Minutes accept an area with its city, and changed products prove no place", () => {
  for (const provider of ["zepto", "flipkart-minutes"] as const)
    assert.deepEqual(run(provider, "locality"), [
      "thriftto-location:test:synced",
    ]);
  for (const [mode, state] of [
    ["listing-change", "unknown"],
    ["listing-order", "unknown"],
    ["listing-conflict", "manual"],
  ] as const)
    assert.deepEqual(run("zepto", mode), [
      "open",
      area.locality,
      "pick",
      `thriftto-location:test:${state}`,
    ]);
});

/** One look at a store's header, as the "Done" button takes it. */
function look(
  provider: Provider,
  locality: string,
  header: string,
  {
    pin = "122001",
    check = true,
    script = locationScript,
    hasPoint = false,
    /** The header comes only after so many waits. */
    late = 0,
    /** Or this comes instead of it. */
    instead = "",
  } = {},
) {
  const { document, window: dom } = parseHTML(
    `<html><body>${
      provider === "zepto"
        ? `<div class="x_location-eta"><h2 data-testid="delivery-time">8 mins</h2><button><h3 data-testid="user-address">${header}</h3></button></div>`
        : provider === "flipkart-minutes"
          ? `<a><svg></svg><span>In 8 mins</span><div>${header}</div></a>`
          : provider === "blinkit"
            ? `<div ${headers.blinkit}><div>Delivery in 8 minutes</div><div>${header}</div></div>`
            : `<div ${headers[provider]}>${header}</div>`
    }</body></html>`,
  );
  const posted: string[] = [];
  let front: Element;
  Object.assign(dom.HTMLElement.prototype, {
    getBoundingClientRect(this: Element) {
      front = this;
      return { width: 30, height: 30, left: 0, top: 0 };
    },
  });
  Object.assign(document, { elementFromPoint: () => front });
  document.addEventListener("click", () => posted.push("open"));
  const link = document.querySelector("a");
  if (link) link.onclick = () => {};
  const place = document.body.firstElementChild;
  assert.ok(place);
  let waits = late;
  if (waits) place.remove();
  const window = {
    ReactNativeWebView: { postMessage: answers(posted) },
  };
  const href = "https://example.com/";
  runInNewContext(script, {
    window,
    top: window,
    document,
    location: { href, pathname: "/" },
    target: {
      provider,
      pin,
      locality,
      url: href,
      token: "test",
      check,
      hasPoint,
    },
    Event: dom.Event,
    HTMLInputElement: dom.HTMLInputElement,
    setTimeout: (fn: () => void) => {
      if (waits && !--waits) {
        if (instead) document.body.insertAdjacentHTML("beforeend", instead);
        else document.body.append(place);
      }
      fn();
    },
  });
  return posted;
}

test("Zepto and Minutes never confirm an area of the same name in another city", () => {
  const answers = (state: string, cases: readonly (readonly string[])[]) => {
    for (const provider of ["zepto", "flipkart-minutes"] as const)
      for (const [locality = "", header = "", pin] of cases)
        assert.equal(
          look(provider, locality, header, pin ? { pin } : {}).at(-1),
          `thriftto-location:test:${state}`,
          `${provider}: ${locality} | ${header}`,
        );
  };
  const chosen = "Sector 5, Gurugram";
  const inSector = "DLF Phase 5, Sector 43, Gurugram";
  answers("synced", [
    [chosen, "Sector 5, Gurugram"],
    [chosen, "Home · Sector 5, Gurugram, Haryana"],
    [chosen, "Deliver to Sector 5, Gurugram"],
    [
      chosen,
      "<span>Deliver to </span><!-- --><b>Sector 5</b><span>, Gurugram</span>",
    ],
    // Our PIN is proof as before, whatever else stands there.
    [chosen, "Tower 2, 122001"],
    ["Sector 5", "Sector 5, 122001"],
    // Both names of every city the app knows by two.
    [chosen, "Sector 5, Gurgaon"],
    ["Sector 5, Gurgaon", "Sector 5, Gurugram"],
    ["MG Road, Bangalore", "MG Road, Bengaluru", "560001"],
    ["MG Road, Bengaluru", "MG Road, Bangalore", "560001"],
    ["Karol Bagh, New Delhi", "Karol Bagh, Delhi", "110005"],
    ["Karol Bagh, Delhi", "Karol Bagh, New Delhi", "110005"],
    // A sector between the area and its city, shown or left out.
    [inSector, "DLF Phase 5, Sector 43, Gurugram, Haryana, India"],
    [inSector, "DLF Phase 5, Gurugram"],
    [`${inSector}, Haryana`, "DLF Phase 5, Sector 43, Gurgaon"],
  ]);
  answers("unknown", [
    [inSector, "DLF Phase 5, Sector 43"],
    [inSector, "DLF Phase 5, Sector 44, Gurugram"],
    [inSector, "DLF Phase 5, Sector 43, Noida"],
    [inSector, "Sector 43, Gurugram"],
    [inSector, "DLF Phase 5"],
    ["DLF Phase 5, Sector 43", "DLF Phase 5, Sector 43"],
    // Another town before the city is still the city that must be shown.
    ["Civil Lines, Sohna, Gurugram", "Civil Lines, Gurugram"],
    [chosen, "Sector 5, Noida"],
    [chosen, "Sector 5"],
    [chosen, "Home · Sector 5"],
    [chosen, "Sector 5 Extension, Gurugram"],
    [chosen, "Sector 5<b> Extension</b>, Gurugram"],
    [chosen, "Sector 5, Noida, Gurugram"],
    [chosen, "Sector 5, Gurugram, Noida"],
    [chosen, "Noida, Sector 5, Gurugram"],
    [chosen, "Noida <b>Sector 5, Gurugram</b>"],
    [chosen, "Sector 5, Noida<i hidden>, Gurugram</i>"],
    [chosen, "Tower 2, Sector 5, Gurugram"],
    [chosen, "Phase 5, Gurugram"],
    // A place chosen without its city needs the PIN.
    ["Sector 5", "Sector 5"],
    ["Sector 5", "Sector 5, Noida"],
    ["DLF 5, Gurugram", "DLF Phase 5, Gurugram"],
  ]);
  // Another PIN refuses, also beside the right name.
  for (const provider of ["zepto", "flipkart-minutes"] as const)
    for (const header of [
      "Sector 5, Gurugram 201301",
      "Sector 5, Gurugram 122001, 201301",
    ])
      assert.doesNotMatch(look(provider, chosen, header).join(), /synced/);
});

test("Blinkit and BigBasket confirm a place without a PIN only by the area with its city", () => {
  const answers = (state: string, cases: readonly (readonly string[])[]) => {
    for (const provider of ["blinkit", "bigbasket"] as const)
      for (const [locality = "", header = "", pin] of cases)
        assert.equal(
          look(provider, locality, header, pin ? { pin } : {}).at(-1),
          `thriftto-location:test:${state}`,
          `${provider}: ${locality} | ${header}`,
        );
  };
  const chosen = "Sector 5, Gurugram";
  answers("unknown", [
    // The same name in another city.
    ["Sector 5", "Sector 5, Noida, Uttar Pradesh, India"],
    [chosen, "Sector 5, Noida, Uttar Pradesh, India"],
    [chosen, "Sector 5, Gurugram Road, Noida"],
    [chosen, "Sector 5, Gurugram, Noida"],
    ["Karol Bagh, New Delhi", "Karol Bagh, New Delhi Road, Noida", "110005"],
    [chosen, "Sector 5, Gurugram, Uttar Pradesh, India"],
    // No city on one side: not confirmed, but nothing speaks against it.
    ["Sector 5", "Sector 5"],
    ["Sector 5", "Sector 5, Gurugram, Haryana, India"],
    [chosen, "Sector 5"],
    [chosen, "Sector 5, Haryana, India"],
  ]);
  answers("synced", [
    // Area, city, state, country: the order seen on Blinkit's own page.
    ["Karol Bagh, New Delhi", "Karol Bagh, New Delhi, Delhi, India", "110005"],
    ["Karol Bagh, Delhi", "Karol Bagh, New Delhi, Delhi, India", "110005"],
    [chosen, "Sector 5, Gurugram, Haryana, India"],
    [chosen, "Sector 5, Gurugram"],
    [chosen, "Sector 5, Gurgaon, Haryana, India"],
    ["Sector 5, Gurgaon", "Sector 5, Gurugram, Haryana, India"],
    ["MG Road, Bangalore", "MG Road, Bengaluru, Karnataka, India", "560001"],
    ["MG Road, Bengaluru", "MG Road, Bangalore, Karnataka, India", "560001"],
    ["Sector 5", "Sector 5, 122001"],
  ]);
  // Our PIN is proof as before, whatever else stands there. Not at Blinkit: its header has to name our area.
  const pinOnly = [chosen, "Tower 2, 122001"] as const;
  assert.equal(
    look("bigbasket", ...pinOnly).at(-1),
    "thriftto-location:test:synced",
  );
  assert.equal(
    look("blinkit", ...pinOnly).at(-1),
    "thriftto-location:test:unknown",
  );
  answers("manual", [
    [chosen, "Sector 5, Gurugram 201301"],
    [chosen, "Sector 5, Gurugram 122001, 201301"],
  ]);
  // With a map point BigBasket's header still has to show the PIN.
  for (const [header, state] of [
    ["Sector 5, Gurugram", "unknown"],
    ["Sector 5, Gurugram 122001", "synced"],
    ["Sector 5, Gurugram 201301", "manual"],
  ] as const)
    assert.equal(
      look("bigbasket", chosen, header, { hasPoint: true }).at(-1),
      `thriftto-location:test:${state}`,
      header,
    );
});

test("BigBasket: another block or sector beside our PIN is asked about, and a name that is only missing isn't", () => {
  const pin = "122002";
  const home = "DLF Phase 3-U Block, Gurugram";
  const at = (locality: string, line: string, options = {}) =>
    look(
      "bigbasket",
      locality,
      `<div>Delivers in 5 mins</div><div>${line}</div>`,
      {
        pin,
        ...options,
      },
    );
  for (const [locality, line] of [
    // The two lines of BigBasket for one user, 25 Dec 2026: this is the right one.
    [home, "U Block, Sector 24, Gurgaon, 122002"],
    [home, "Block U, Sector 24, Gurgaon - 122002"],
    [home, "U-Block, DLF Phase 3, Gurugram, Haryana 122002"],
    ["DLF Phase 3-Block U", "U Block, Sector 24, Gurgaon, 122002"],
    ["DLF Phase 3-U Block", "DLF Phase III, Gurgaon - 122002"],
    ["Sector 26A, Gurugram", "Block E, Sector 26-A, Gurgaon - 122002"],
    ["Sector 26A, Gurugram", "Block E, Gurgaon - 122002"],
    ["5th Block, Bengaluru", "Block 5, Bangalore 122002"],
    ["Sector 26-A, Gurugram", "Block E, Sector 26A, Gurgaon - 122002"],
    ["Sector 26 A Block, Gurugram", "A Block, Sector 26, Gurgaon - 122002"],
    ["A Block, Sector 26, Gurugram", "Sector 26 A Block, Gurgaon - 122002"],
    ["DLF Phase 5, Gurugram", "DLF Phase V, Gurgaon - 122002"],
    ["DLF Phase V, Gurugram", "DLF Phase 5, Gurgaon - 122002"],
    ["2nd Phase, Bengaluru", "II Phase, Bangalore 122002"],
    ["Block I Phase 2, Gurugram", "Phase II, Gurgaon - 122002"],
    // Nothing to compare.
    [home, "Gurgaon - 122002"],
    [home, "122002"],
    [home, "Sample Heights, Gurgaon - 122002"],
    ["Sample Nagar, Gurugram", "Block E, Sector 26A, Gurgaon - 122002"],
  ] as const)
    for (const check of [true, false])
      assert.deepEqual(
        at(locality, line, { check }),
        ["thriftto-location:test:synced"],
        `${locality} | ${line}`,
      );
  // Asked about, with no press on the header.
  for (const [locality, line] of [
    [home, "Block E, Sector 26A, Gurgaon - 122002"],
    [home, "E Block, DLF Phase 3, Gurgaon - 122002"],
    [home, "DLF Phase 2, Gurgaon - 122002"],
    ["Sector 24, Gurugram", "Block E, Sector 26A, Gurgaon - 122002"],
    ["Sector 26, Gurugram", "Sector 26A, Gurgaon - 122002"],
    ["DLF Phase 3, Sector 24, Gurugram", "Sector 26A, Gurgaon - 122002"],
    ["Sector 26, Gurugram", "Block E, Sector 26-A, Gurgaon - 122002"],
    ["Sector 26-A, Gurugram", "Block E, Sector 26, Gurgaon - 122002"],
    ["Sector 26 A Block, Gurugram", "Sector 26A, Gurgaon - 122002"],
    [home, "U Block, DLF Phase II, Gurgaon - 122002"],
    ["DLF Phase II-U Block", "U Block, DLF Phase 3, Gurgaon - 122002"],
    ["DLF Phase 2, Gurugram", "DLF Phase V, Gurgaon - 122002"],
    ["DLF Phase V, Gurugram", "DLF Phase 2, Gurgaon - 122002"],
    ["Block I Phase 2, Gurugram", "Phase 1, Gurgaon - 122002"],
  ] as const)
    for (const options of [
      { check: true },
      { check: false },
      { check: false, hasPoint: true },
    ])
      assert.deepEqual(
        at(locality, line, options),
        ["thriftto-location:test:unknown"],
        `${locality} | ${line}`,
      );
  // Another PIN is no question: a look says so, and the set-up opens the store's own control to change it.
  const before = "Block E, Sector 26A, Gurgaon - 122001";
  assert.deepEqual(at(home, before), ["thriftto-location:test:manual"]);
  assert.equal(at(home, before, { check: false })[0], "open");
});

test("BigBasket: another block that shows only late after our press is still asked about", () => {
  const late = (line: string, from: number) => {
    const { pressed, state } = setUp(
      `<header box="0 0 400 60">${guestAt("bigbasket")}<div ${headers.bigbasket} box="20 10 300 40">Select Location</div></header><div id="ask" role="alertdialog" box="0 250 400 300" style="position:fixed;z-index:10;background-color:rgb(255, 255, 255)">Allow bigbasket to detect the current location of this device for quick browsing and checkout experience.<button type="button" id="allow" box="200 450 100 40">Allow</button></div>`,
      "bigbasket",
      "DLF Phase 3-U Block, Gurugram",
      "/",
      {
        target: { pin: "122002", hasPoint: true, placed: true },
        navigator: standIn(),
        after: (id, document) => {
          if (id === "allow") document.querySelector("#ask")?.remove();
        },
        before: (look, document) => {
          const header = document.querySelector(`[${headers.bigbasket}]`);
          if (look === from && header) header.textContent = line;
        },
      },
    );
    assert.equal(pressed[0], "allow");
    return state;
  };
  // Before look 17 it is seen often enough by itself; later the step's own end has to say so.
  for (const from of [5, 20, 28]) {
    const other = "Block E, Sector 26A, Gurgaon - 122002";
    assert.equal(late(other, from), "unknown", `from look ${from}`);
    const ours = "U Block, Sector 24, Gurgaon, 122002";
    assert.equal(late(ours, from), "synced", `from look ${from}`);
  }
});

test("our PIN proves a place only where the user can see it, at every store", () => {
  const own = "122001";
  for (const provider of PROVIDERS) {
    const at = (header: string) =>
      look(provider, "Sector 5, Gurugram", header).at(-1);
    const other = "Sushant Lok, Noida";
    for (const hidden of [
      `<span hidden>${own}</span>`,
      `<span aria-hidden="true">${own}</span>`,
      `<span aria-label="${own}"></span>`,
    ])
      assert.doesNotMatch(
        at(`${other}${hidden}`) ?? "",
        /synced/,
        `${provider}: ${hidden}`,
      );
    assert.equal(
      at(`Sector 5, Gurugram ${own}`),
      "thriftto-location:test:synced",
      provider,
    );
  }
});

test("our PIN in the header's label, a pixel or see-through text is no proof", () => {
  const styles = {
    pixel: { overflow: "hidden", width: 1 },
    clear: { opacity: "0" },
    label: {},
  };
  for (const provider of PROVIDERS)
    for (const [way, style] of Object.entries(styles)) {
      const own = "122001";
      const inside = way === "label" ? "" : `<span class="odd">${own}</span>`;
      const mark = way === "label" ? `aria-label="${own}"` : "";
      const { document, window: dom } = parseHTML(
        provider === "zepto"
          ? `<body><div class="x_location-eta"><h2 data-testid="delivery-time">8 mins</h2><button><h3 data-testid="user-address" ${mark}>Sushant Lok, Noida${inside}</h3></button></div></body>`
          : `<body><div ${headers[provider]} ${mark}>Sushant Lok, Noida${inside}</div></body>`,
      );
      const odd = document.querySelector(".odd");
      const width = "width" in style ? style.width : 30;
      let front: Element;
      Object.assign(dom.HTMLElement.prototype, {
        getBoundingClientRect(this: Element) {
          front = this;
          return {
            width: this === odd ? width : 30,
            height: 30,
            left: 0,
            top: 0,
          };
        },
      });
      Object.assign(document, { elementFromPoint: () => front });
      const posted: string[] = [];
      const window = { ReactNativeWebView: { postMessage: answers(posted) } };
      const href = "https://example.com/";
      runInNewContext(locationScript, {
        window,
        top: window,
        document,
        getComputedStyle: (el: Element) => ({
          display: "block",
          visibility: "visible",
          opacity: "1",
          overflow: "visible",
          position: "static",
          ...(el === odd ? style : {}),
        }),
        location: { href, pathname: "/" },
        target: {
          provider,
          pin: own,
          locality: "Sector 5, Gurugram",
          url: href,
          token: "test",
          check: true,
        },
        Event: dom.Event,
        HTMLInputElement: dom.HTMLInputElement,
        setTimeout: (fn: () => void) => fn(),
      });
      assert.doesNotMatch(posted.join(), /synced/, `${provider}: ${way}`);
    }
});

test("a delivery time in several texts side by side is no part of the place", () => {
  for (const provider of ["blinkit", "bigbasket"] as const)
    assert.equal(
      look(
        provider,
        "Sector 5, Gurugram",
        "<div>Delivery in <!-- -->8<!-- --> minutes</div><div>Sector 5, Gurugram</div>",
      ).at(-1),
      "thriftto-location:test:synced",
      provider,
    );
});

const byName = [
  "blinkit",
  "zepto",
  "bigbasket",
  "flipkart-minutes",
  "instamart",
] as const;
test("a block, a phase or a lane without its sector is never proven by name, at any store", () => {
  for (const [locality, header, pin] of [
    ["Block B, Noida", "Block B, Noida, Uttar Pradesh", "201301"],
    ["Phase 1, Gurugram", "Phase 1, Gurugram, Haryana", "122001"],
    ["Pocket A, New Delhi", "Pocket A, New Delhi, Delhi", "110085"],
    ["5th Block, Bengaluru", "5th Block, Bengaluru, Karnataka", "560038"],
    ["4th Cross, Bengaluru", "4th Cross, Bengaluru, Karnataka", "560038"],
    ["4th Cross Road, Bengaluru", "4th Cross Road, Bengaluru", "560038"],
    ["5th Main Road, Bengaluru", "5th Main Road, Bengaluru", "560038"],
    ["Lane 4, Pune", "Lane 4, Pune, Maharashtra", "411038"],
    ["B, Noida", "B, Noida, Uttar Pradesh", "201301"],
    // A number behind "No", and roads and houses that are only a number.
    ["Gali No 5, New Delhi", "Gali No 5, New Delhi, Delhi", "110092"],
    ["Street No. 4, New Delhi", "Street No. 4, New Delhi, Delhi", "110092"],
    ["Lane No 3, Pune", "Lane No 3, Pune, Maharashtra", "411038"],
    ["Road No 12, Hyderabad", "Road No 12, Hyderabad, Telangana", "500034"],
    ["80 Feet Road, Bengaluru", "80 Feet Road, Bengaluru", "560038"],
    ["2nd Cross Street, Chennai", "2nd Cross Street, Chennai", "600020"],
    [
      "4th Main 5th Cross, Bengaluru",
      "4th Main 5th Cross, Bengaluru",
      "560038",
    ],
    ["Tower 5, Gurugram", "Tower 5, Gurugram, Haryana", "122001"],
    ["Plot 12, Gurugram", "Plot 12, Gurugram, Haryana", "122001"],
    ["Zone 4, Jamshedpur", "Zone 4, Jamshedpur, Jharkhand", "831001"],
    // Rohini and Dwarka both have one.
    ["Sector 5, New Delhi", "Sector 5, New Delhi, Delhi", "110085"],
    ["Sector 5, Delhi", "Sector 5, Delhi", "110085"],
  ] as const)
    for (const provider of byName)
      assert.doesNotMatch(
        look(provider, locality, header, { pin }).join(),
        /synced/,
        `${provider}: ${locality} | ${header}`,
      );
  for (const provider of byName)
    assert.equal(
      look(provider, "Sector 5, Gurugram", "Sector 5, Gurugram, Haryana").at(
        -1,
      ),
      "thriftto-location:test:synced",
      provider,
    );
});

test("a sector with a letter or a part is proven as itself and as no other, at any store", () => {
  const sectors = [
    "Sector 10, Gurugram",
    "Sector 10-A, Gurugram",
    "Sector 10-B, Gurugram",
    "Sector 10 Extension, Gurugram",
    "Sector 10 Part 2, Gurugram",
    "Sector 100, Gurugram",
  ];
  for (const provider of byName) {
    for (const ours of sectors)
      for (const shown of sectors)
        assert.equal(
          look(provider, ours, `${shown}, Haryana`).at(-1) ===
            "thriftto-location:test:synced",
          ours === shown,
          `${provider}: ${ours} | ${shown}`,
        );
    assert.equal(
      look(provider, "Sector 22-C, Chandigarh", "Sector 22-C, Chandigarh", {
        pin: "160022",
      }).at(-1),
      "thriftto-location:test:synced",
      provider,
    );
    // Rohini and Dwarka may both have one.
    assert.doesNotMatch(
      look(provider, "Sector 10-A, New Delhi", "Sector 10-A, New Delhi", {
        pin: "110085",
      }).join(),
      /synced/,
      provider,
    );
  }
});

test("a name that was cut off is not that name, at any store", () => {
  for (const header of [
    "Sector 5…, Gurugram, Haryana",
    "Sector 5..., Gurugram",
    "Sector 5, Gurugram…",
    "Sector 5, Gurugram..",
    "Sector 5, Gurugram…<i>⌄</i>",
  ])
    for (const provider of byName)
      assert.doesNotMatch(
        look(provider, "Sector 5, Gurugram", header).join(),
        /synced/,
        `${provider}: ${header}`,
      );
});

/** Zepto's header as read at the store: the name, a dash and the address. Only the screen cuts it off. */
const zeptoNamed = (name: string, address: string, dash = "<span> - </span>") =>
  `<span class="cTJX6L cp67dA cbKqEk" style="color: rgb(0, 0, 0); text-transform: capitalize;">${name}</span>${dash}<span class="cXVBED cp67dA cbKqEk" style="color: rgb(0, 0, 0);">${address}</span>`;
test("Zepto's header may put a place between our area's name and its address", () => {
  const chosen = "DLF Phase 1, Gurgaon";
  const seen = "EBRWA DLF-1, DLF Phase 1, Gurugram, Haryana";
  const answers = (header: string, state: RegExp, locality = chosen) =>
    assert.match(
      look("zepto", locality, header, { pin: "122002" }).at(-1) ?? "",
      state,
      `${locality} | ${header}`,
    );
  for (const [name, address, locality] of [
    ["DLF Phase 1", seen],
    ["DLF Phase 1", seen, "DLF Phase 1, Gurugram"],
    ["DLF Phase 1", seen, "DLF Phase 1, Gurugram, Haryana"],
    ["DLF Phase 1", "EBRWA DLF-1, DLF Phase 1, Gurgaon, Haryana, India"],
    // As its list writes our own row.
    ["DLF Phase 1", "DLF Phase 1, Sector 26, Gurgaon, Haryana, India"],
    // A block or a sector the user didn't name is a part of the area, as the address says.
    ["DLF Phase 1", "Block E, DLF Phase 1, Gurugram, Haryana"],
    ["DLF Phase 1", "Sector 26, DLF Phase 1, Gurugram, Haryana"],
  ] as const)
    for (const dash of [undefined, " - "])
      answers(zeptoNamed(name, address, dash), /:synced$/, locality);
  for (const [name, address, locality] of [
    // Another place's name, or the user's own for an address.
    ["DLF Phase 11", seen],
    ["DLF Phase 21", seen],
    ["Phase 1", seen],
    ["DLF Phase 1 Extension", seen],
    ["DLF Phase 1…", seen],
    ["<i hidden>DLF Phase 1</i>", seen],
    ["Home", seen],
    ["Home, DLF Phase 1", seen],
    ["Gurgaon - Faridabad Road", "A Block, DLF Phase 1, Gurugram, Haryana"],
    // The address isn't in our area.
    ["DLF Phase 1", "EBRWA DLF-1, Gurugram, Haryana"],
    ["DLF Phase 1", "EBRWA DLF-1, DLF Phase 2, Gurugram, Haryana"],
    ["DLF Phase 1", "DLF Phase 1, DLF Phase 2, Gurugram, Haryana"],
    ["DLF Phase 1", "DLF Phase 2, DLF Phase 1, Gurugram, Haryana"],
    ["DLF Phase 1", "EBRWA DLF-1, DLF Phase 11, Gurugram, Haryana"],
    ["DLF Phase 1", "Near DLF Phase 1 Market, Gurugram, Haryana"],
    // It holds two sectors, so it isn't clear where it is.
    [
      "DLF phase 1",
      "DLF phase 1, Sector 28, DLF Phase 1, Sector 26, Gurgaon, Haryana, India",
    ],
    [
      "DLF Phase 1",
      seen.replace("1, G", "1, Sector 27, G"),
      `DLF Phase 1, Sector 26, Gurgaon`,
    ],
    ["DLF Phase 1", "Sector 28, DLF Phase 1, Sector 26, Gurugram, Haryana"],
    ["DLF Phase 1", "A Block, DLF Phase 1, Sector 25, Gurugram, Haryana"],
    // The store still looks, or doesn't deliver there.
    ["DLF Phase 1", "Loading, DLF Phase 1, Gurugram, Haryana"],
    ["DLF Phase 1", "Location Unserviceable, DLF Phase 1, Gurugram, Haryana"],
    // Another sector or block than the user's own, on either side of the area.
    ...[
      "Sector 27, DLF Phase 1",
      "Block E, DLF Phase 1",
      "DLF Phase 1, Block E",
    ].map(
      (place) =>
        [
          "DLF Phase 1",
          `${place}, Gurugram, Haryana`,
          "DLF Phase 1, Sector 26, Gurgaon",
        ] as const,
    ),
    ...[
      "Sector 6, Sector 5",
      "Block B, Sector 5",
      "Sector 5, Sector 6",
      "Sector 50",
    ].map(
      (place) =>
        [
          "Sector 5",
          `${place}, Gurugram, Haryana`,
          "Sector 5, Gurugram",
        ] as const,
    ),
    [
      "Block B",
      "Block B, Sector 54, Gurugram, Haryana",
      "Block B, Sector 43, Gurugram",
    ],
    // Another city or state, or none.
    ["DLF Phase 1", "EBRWA DLF-1, DLF Phase 1, Noida, Uttar Pradesh"],
    ["DLF Phase 1", "EBRWA DLF-1, DLF Phase 1, Gurugram, Uttar Pradesh"],
    ["DLF Phase 1", "EBRWA DLF-1, DLF Phase 1, Gurugram, Noida"],
    ["DLF Phase 1", "Noida, DLF Phase 1, Gurugram, Haryana"],
    ["DLF Phase 1", "Gurugram, DLF Phase 1, Noida, Uttar Pradesh"],
    ["DLF Phase 1", "EBRWA DLF-1, DLF Phase 1, Haryana"],
    ["DLF Phase 1", "EBRWA DLF-1, DLF Phase 1"],
    ["DLF Phase 1", "EBRWA DLF-1, DLF Phase 1, Guru…"],
    ["DLF Phase 1", `${seen} 201301`],
    // One city can have two of an area that is only a number.
    [
      "Sector 5",
      "IMT Manesar, Sector 5, Gurugram, Haryana",
      "Sector 5, Gurugram",
    ],
    [
      "Sector 5",
      "Kharghar, Sector 5, Navi Mumbai, Maharashtra",
      "Sector 5, Navi Mumbai",
    ],
    ["Block B", "Market, Block B, Gurugram, Haryana", "Block B, Gurugram"],
    // Chosen without a city.
    ["DLF Phase 1", seen, "DLF Phase 1"],
  ] as const)
    for (const dash of [undefined, " - "])
      answers(
        zeptoNamed(name, address, dash),
        /:(?:unknown|manual)$/,
        locality,
      );
  // Without the store's dash between them the name may go on, and words in one piece may be cut anywhere.
  for (const header of [
    zeptoNamed("DLF Phase 1", seen, " "),
    zeptoNamed("DLF Phase 1", seen, ""),
    zeptoNamed("DLF Phase 1", seen, "<span></span>"),
    zeptoNamed("DLF Phase 1", seen, "<span>, </span>"),
    zeptoNamed("DLF Phase 1", seen, " - Extension "),
    zeptoNamed("DLF Phase 1", seen, "<span> - Extension </span>"),
    zeptoNamed("DLF Phase 1", seen, "<span> Extension</span><span> - </span>"),
    zeptoNamed("DLF Phase 1", seen, " Extension<span> - </span>"),
    `${zeptoNamed("DLF Phase 1", seen)}<span>Noida</span>`,
    `${zeptoNamed("DLF Phase 1", seen)} Noida`,
    `DLF Phase 1 - ${seen}`,
    `<span>DLF Phase 1</span><span> - </span>${seen}`,
    `DLF Phase 1<span> - </span><span>${seen}</span>`,
  ])
    answers(header, /:unknown$/);
  // No other store was seen with such a header.
  for (const provider of ["blinkit", "flipkart-minutes"] as const)
    assert.doesNotMatch(
      look(provider, chosen, zeptoNamed("DLF Phase 1", seen), {
        pin: "122002",
      }).join(),
      /synced/,
      provider,
    );
});

/** Zepto's page with its header where the store draws it: the address runs on beyond the screen. */
const zeptoHeader = (address = "EBRWA DLF-1, DLF Phase 1, Gurugram, Haryana") =>
  zeptoNamed("DLF Phase 1", address)
    .replace("<span ", '<span box="16 39 77.8 18" ')
    .replace("<span>", '<span box="93.8 37 13.9 22">')
    .replace(
      '<span class="cXVBED',
      '<span box="107.6 39 303.7 19" class="cXVBED',
    );
const zeptoPage = (header: string, over = "") =>
  `<header box="0 0 400 70"><button aria-haspopup="dialog" aria-label="DLF Phase 1" class="flex items-center VqOIQW_location-eta__button" type="button" box="16 36 332 24"><h3 class="VqOIQW_location-eta__address" data-testid="user-address" id="open" style="color: rgb(0, 0, 0);" box="16 36 316 24">${header}</h3><svg box="332 40 16 16"></svg></button></header><p box="20 100 150 40">Milk ₹27</p>${over}`;
const zeptoSheet = `<div data-testid="address-modal" box="0 0 400 800" style="position:fixed;background-color:rgb(255, 255, 255);z-index:10"><div data-testid="address-search-input" class="QQeruG_searchInputWrapper" box="0 20 400 60"><input placeholder="Search a new address" box="0 20 400 60"></div></div>`;
/** What the store lists for "DLF Phase 1", once it is typed. */
const zeptoFound = [
  ["DLF Phase 1", "DLF Phase 1, Sector 26, Gurgaon, Haryana, India"],
  [
    "DLF phase 1",
    "DLF phase 1, Sector 28, DLF Phase 1, Sector 26, Gurgaon, Haryana, India",
  ],
  [
    "Gurgaon - Faridabad Road",
    "Gurgaon - Faridabad Road, A Block, DLF Phase 1, Gurugram, Haryana, India",
  ],
]
  .map(
    ([name, address], i) =>
      `<div box="20 ${200 + 80 * i} 360 60"><p box="20 ${200 + 80 * i} 300 20">${name}</p><p id="row${i}" box="20 ${225 + 80 * i} 300 20">${address}</p></div>`,
  )
  .join("");
const zeptoSetUp = (
  body: string,
  more: Parameters<typeof setUp>[4] = {},
  check = false,
) =>
  setUp(body, "zepto", "DLF Phase 1, Gurgaon", undefined, {
    target: { pin: "122002", check },
    start: (page) => Object.assign(page, { readyState: "complete" }),
    look: (page) => {
      const sheet = page.querySelector("[data-testid=address-modal]");
      if (sheet?.querySelector("input")?.value && !page.querySelector("#row0"))
        sheet.insertAdjacentHTML("beforeend", zeptoFound);
    },
    ...more,
  });

test("Zepto's header that stands there after a restart is enough: its window stays shut", () => {
  for (const check of [false, true]) {
    const { pressed, state } = zeptoSetUp(zeptoPage(zeptoHeader()), {}, check);
    assert.deepEqual([pressed, state], [[], "synced"]);
  }
  // Or it comes a second later.
  const { pressed, state, looks } = zeptoSetUp(zeptoPage(""), {
    before: (look, page) => {
      const header = page.querySelector("#open");
      if (header && look === 4) header.innerHTML = zeptoHeader();
    },
  });
  assert.deepEqual([pressed, state], [[], "synced"]);
  assert.ok(looks < 6, `${looks}`);
});

test("Zepto's header proves our place once the row is pressed and its window is gone", () => {
  const run = (before: string, address?: string, closes = true, over = "") =>
    zeptoSetUp(zeptoPage(before, over), {
      after: (id, page) => {
        if (id === "open")
          page.body.insertAdjacentHTML("beforeend", zeptoSheet);
        if (!id.startsWith("row")) return;
        if (closes) page.querySelector("[data-testid=address-modal]")?.remove();
        const header = page.querySelector("#open");
        if (header) header.innerHTML = zeptoHeader(address);
      },
    });
  const set = (before: string, address?: string) => {
    const { pressed, state } = run(before, address);
    return [pressed.filter((id) => /^(?:open|row)/.test(id)), state];
  };
  assert.deepEqual(set("Select Location"), [["open", "row0"], "synced"]);
  // From another place.
  assert.deepEqual(
    set(
      zeptoNamed("Indiranagar", "Indiranagar, Bengaluru, Karnataka").replaceAll(
        "<span",
        '<span id="open" box="16 39 300 18"',
      ),
    ),
    [["open", "row0"], "synced"],
  );
  // The store took another place.
  for (const address of [
    "EBRWA DLF-1, DLF Phase 2, Gurugram, Haryana",
    "Sector 28, DLF Phase 1, Sector 26, Gurugram, Haryana",
    "Location Unserviceable, DLF Phase 1, Gurugram, Haryana",
    "EBRWA DLF-1, DLF Phase 1, Noida, Uttar Pradesh",
  ])
    assert.notEqual(run("Select Location", address).state, "synced", address);
  // Behind its window the header proves nothing, though it is right.
  assert.notEqual(run("Select Location", undefined, false).state, "synced");
  assert.notEqual(
    run(zeptoHeader(), undefined, false, zeptoSheet).state,
    "synced",
  );
});

/** Tester A's look of 24 Dec 2026: Zepto splits our "DLF Phase 3-U Block" into the block and the phase. */
const uBlock = [
  "U Block",
  "U Block, DLF Phase 3, Sector 24, Gurgaon, Haryana, India",
];
const splitRun = (
  found: string[][],
  header: string,
  {
    locality = "DLF Phase 3-U Block, Gurgaon",
    pin = "122002",
    /** An address of the user's own, line by line, that stands there before we type. */
    own = [] as string[],
    /** The address in Zepto's last window, if it shows one, and its button. */
    asks = "",
    button = "Confirm Action",
  } = {},
) => {
  const { pressed, state } = setUp(
    zeptoPage("Select Location"),
    "zepto",
    locality,
    undefined,
    {
      target: { pin, check: false },
      start: (page) => Object.assign(page, { readyState: "complete" }),
      look: (page) => {
        const sheet = page.querySelector("[data-testid=address-modal]");
        if (
          sheet?.querySelector("input")?.value &&
          !page.querySelector("#row0")
        )
          sheet.insertAdjacentHTML(
            "beforeend",
            found
              .map(
                ([name, address], i) =>
                  `<div box="20 ${200 + 80 * i} 360 60"><p box="20 ${200 + 80 * i} 300 20">${name}</p><p id="row${i}" box="20 ${225 + 80 * i} 300 20">${address}</p></div>`,
              )
              .join(""),
          );
      },
      after: (id, page) => {
        if (id === "open")
          page.body.insertAdjacentHTML(
            "beforeend",
            zeptoSheet.replace(
              /<\/div>$/,
              `${own.map((line, i) => `<p box="20 ${100 + 25 * i} 300 20">${line}</p>`).join("")}</div>`,
            ),
          );
        if (!/^(?:row|last)/.test(id)) return;
        page.querySelector("[data-testid=address-modal]")?.remove();
        page.querySelector("[role=dialog]")?.remove();
        if (asks && id !== "last")
          return page.body.insertAdjacentHTML(
            "beforeend",
            `<div role="dialog" box="0 400 400 400" style="position:fixed;background-color:rgb(255, 255, 255);z-index:10"><p box="20 420 360 20">Order will be delivered here</p><p box="20 450 360 20">${asks}</p><button id="last" box="20 720 360 50">${button}</button></div>`,
          );
        const chip = page.querySelector("#open");
        if (chip) chip.innerHTML = header;
      },
    },
  );
  return [pressed.filter((id) => /^(?:row|last)/.test(id)), state];
};
/** Zepto's header after a hand's press on that row: it names no phase, and DLF Phase 2 has a U Block, too. */
const uHeader = zeptoNamed("U Block", "U Block, Gurugram, Haryana");

test("Zepto's row may split our area into its block and its phase, and its header then leaves the place to the user", () => {
  const others = [
    ["U Block", "U Block, DLF Phase 2, Sector 24, Gurgaon, Haryana, India"],
    [
      "U block",
      "U block, U Block, DLF Phase 3, Sector 24, Gurgaon, Haryana, India",
    ],
    ["DLF", "DLF, U Block, DLF Phase 3, Sector 24, Gurgaon, Haryana, India"],
  ];
  assert.deepEqual(splitRun([uBlock, ...others], uHeader), [
    ["row0"],
    "unknown",
  ]);
  // Wherever it stands in the list, and never one of the others.
  assert.deepEqual(splitRun([...others, uBlock], uHeader), [
    ["row3"],
    "unknown",
  ]);
  assert.deepEqual(splitRun(others, uHeader), [[], "manual"]);
  // Signed in, with addresses of the user's own somewhere else.
  const own = [
    "Home",
    "Flat 3, Sample Street, DLF Phase 1, Gurgaon, Haryana, India",
  ];
  assert.deepEqual(splitRun([uBlock, ...others], uHeader, { own }), [
    ["row0"],
    "unknown",
  ]);
  // Zepto's last window writes it in the same way, or names another place. The header's "U Block" alone proves nothing.
  assert.deepEqual(splitRun([uBlock], "U Block", { asks: uBlock[1] }), [
    ["row0", "last"],
    "unknown",
  ]);
  assert.deepEqual(splitRun([uBlock], uHeader, { asks: uBlock[1] }), [
    ["row0", "last"],
    "unknown",
  ]);
  for (const asks of [
    "U Block, DLF Phase 2, Sector 24, Gurgaon, Haryana, India",
    "V Block, DLF Phase 3, Sector 24, Gurgaon, Haryana, India",
  ])
    assert.deepEqual(splitRun([uBlock], uHeader, { asks }), [
      ["row0"],
      "manual",
    ]);
  // The other way round, too.
  const turned = "DLF Phase 3, U Block, Sector 24, Gurgaon, Haryana, India";
  assert.deepEqual(splitRun([["DLF Phase 3", turned]], uHeader), [
    ["row0"],
    "unknown",
  ]);
  // Two that fit: none is chosen.
  assert.deepEqual(splitRun([uBlock, uBlock], uHeader), [[], "manual"]);
  assert.deepEqual(splitRun([uBlock, ["DLF Phase 3", turned]], uHeader), [
    [],
    "manual",
  ]);
  // The question is asked with the header as it stands, and a yes is offered.
  assert.equal(
    placeOf(
      "zepto",
      {
        text: "U Block - U Block, Gurugram, Haryana",
        label: "",
        parts: ["U Block", " - ", "U Block, Gurugram, Haryana"],
      },
      { pin: "122002", locality: "DLF Phase 3-U Block, Gurgaon" },
    ).says,
    "place",
  );
});

test("Zepto's row with our area's whole name goes before one that splits it, wherever it stands", () => {
  const whole = [
    "DLF Phase 3-U Block",
    "DLF Phase 3-U Block, Sector 24, Gurgaon, Haryana, India",
  ];
  for (const [found, row] of [
    [[whole, uBlock], "row0"],
    [[uBlock, whole], "row1"],
    [[uBlock, uBlock, whole, whole], "row2"],
  ] as const)
    assert.deepEqual(splitRun([...found], uHeader), [[row], "unknown"], row);
});

test("a split name with a phase or stage the user's own area doesn't have is not ours", () => {
  const run = (between: string) =>
    splitRun(
      [["C Block", `C Block, Sushant Lok, ${between}Gurgaon, Haryana, India`]],
      zeptoNamed("C Block", "C Block, Gurugram, Haryana"),
      { locality: "Sushant Lok C Block, Gurgaon" },
    );
  for (const between of ["", "Sector 43, "])
    assert.deepEqual(run(between), [["row0"], "unknown"], between);
  for (const between of ["Phase 2, ", "Phase II, ", "Stage 2, ", "2nd Phase, "])
    assert.deepEqual(run(between), [[], "manual"], between);
});

test("a row with our area's whole name and a phase or stage it doesn't have is not ours either", () => {
  const right = [
    "C Block",
    "C Block, Sushant Lok, Sector 43, Gurgaon, Haryana, India",
  ];
  const run = (rows: string[][]) =>
    splitRun(
      rows,
      zeptoNamed(
        "Sushant Lok C Block",
        "Sushant Lok C Block, Gurugram, Haryana",
      ),
      { locality: "Sushant Lok C Block, Gurgaon" },
    );
  for (const address of [
    "Sushant Lok C Block, Phase 2, Gurgaon, Haryana, India",
    "Sushant Lok C Block, Stage 2, Gurgaon, Haryana, India",
  ]) {
    const other = ["Sushant Lok C Block", address];
    assert.deepEqual(run([other]), [[], "manual"], address);
    assert.deepEqual(run([right, other])[0], ["row0"], address);
    assert.deepEqual(run([other, right])[0], ["row1"], address);
  }
  // Without one, the whole name is ours as before.
  const whole = [
    "Sushant Lok C Block",
    "Sushant Lok C Block, Sector 43, Gurgaon, Haryana, India",
  ];
  assert.deepEqual(run([whole])[0], ["row0"]);
});

test("a split name is ours only with exactly our block, our phase and our city", () => {
  for (const [name, address] of [
    ["U Block", "U Block, DLF Phase 2, Sector 24, Gurgaon, Haryana, India"],
    ["V Block", "V Block, DLF Phase 3, Sector 24, Gurgaon, Haryana, India"],
    ["U Block", "V Block, DLF Phase 3, Sector 24, Gurgaon, Haryana, India"],
    ["U Block", "U Block, Sector 24, Gurgaon, Haryana, India"],
    ["U Block", "U Block, DLF Phase 3, Sector 24, Noida, Uttar Pradesh, India"],
    ["U Block", "U Block, DLF Phase 3, DLF Phase 2, Gurgaon, Haryana, India"],
    ["U Block", "U Block, DLF Phase 2, DLF Phase 3, Gurgaon, Haryana, India"],
    ["U Block", "U Block, Block C, DLF Phase 3, Gurgaon, Haryana, India"],
    ["U Block", "U Block, DLF Phase 31, Gurgaon, Haryana, India"],
    ["U Block Market", "U Block, DLF Phase 3, Gurgaon, Haryana, India"],
    ["Home", "U Block, DLF Phase 3, Sector 24, Gurgaon, Haryana, India"],
    ["DLF Phase 3", "DLF Phase 3, Sector 24, Gurgaon, Haryana, India"],
  ])
    assert.deepEqual(
      splitRun([[name ?? "", address ?? ""]], uHeader),
      [[], "manual"],
      `${name} | ${address}`,
    );
  // Another area's name isn't split: the user's "DLF Phase 3" is no block, and "Sector 5" is in more than one place.
  for (const locality of ["DLF Phase 3, Gurgaon", "Sector 5 U Block, Gurgaon"])
    assert.deepEqual(splitRun([uBlock], uHeader, { locality }), [[], "manual"]);
  // An address of the user's own that reads the same stood there before we typed.
  for (const own of [
    [...uBlock],
    ["Home", ...uBlock.slice(1)],
    ["U Block", "2 km", ...uBlock.slice(1)],
  ])
    assert.deepEqual(splitRun([uBlock], uHeader, { own }), [[], "manual"]);
});

test("a block needs the user's own sector in the header: each sector can have one", () => {
  for (const provider of ["blinkit", "zepto", "flipkart-minutes"] as const)
    for (const [header, state] of [
      ["Block B, Sector 43, Gurugram", "synced"],
      ["Block B, Gurugram", "unknown"],
      ["Block B, Sector 54, Gurugram", "unknown"],
    ] as const)
      assert.equal(
        look(provider, "Block B, Sector 43, Gurugram", header).at(-1),
        `thriftto-location:test:${state}`,
        `${provider}: ${header}`,
      );
});

test("Blinkit's header may have a sector or a street between the area and its city", () => {
  const chosen = "DLF Phase 5, Gurugram";
  const line = "DLF Phase 5, Sector 43, Gurugram, Haryana, India";
  for (const [locality, header, state] of [
    [chosen, line, "synced"],
    [chosen, `Home, ${line}`, "synced"],
    [chosen, "DLF Phase 5, Sector 43, Gurugram, Hary…", "synced"],
    ["DLF Phase 5, Sector 43, Gurugram", line, "synced"],
    [chosen, "DLF Phase 5, Sector 43-A, Gurugram, Haryana, India", "synced"],
    ["Golf Course, Gurugram", "Golf Course, Gurugram, Haryana", "synced"],
    [chosen, "DLF Phase 5, Sector 43, Gurug…", "unknown"],
    // A sector with a letter is another one than the user's.
    [
      "DLF Phase 5, Sector 43, Gurugram",
      "DLF Phase 5, Sector 43-A, Gurugram, Haryana, India",
      "unknown",
    ],
    [
      "DLF Phase 5, Sector 43-A, Gurugram",
      "DLF Phase 5, Sector 43, Gurugram, Haryana, India",
      "unknown",
    ],
    [chosen, "DLF Phase 5, Sector 43 Sushant Lok, Gurugram", "unknown"],
    // One name in two boxes, with no comma between them.
    [
      "Golf Course, Gurugram",
      "<span>Golf Course</span><span>Extension Road</span>, Gurugram, Haryana",
      "unknown",
    ],
    // The cut part may be another city, state or PIN.
    [chosen, "DLF Phase 5, Gurugram, Noi…", "unknown"],
    [chosen, "DLF Phase 5, Gurugram, Utt…", "unknown"],
    [chosen, "DLF Phase 5, Gurugram, Haryana 1100…", "unknown"],
    [chosen, "DLF Phase 5, Gurugram, …", "unknown"],
    [chosen, "DLF Phase 5, Gurugram, Haryana, Ind…", "synced"],
    // Another area, or another sector or block than ours.
    [chosen, "DLF Phase 5, DLF Phase 1, Gurugram, Haryana, India", "unknown"],
    [chosen, "DLF Phase 5, Phase 1, Gurugram, Haryana, India", "unknown"],
    [chosen, "DLF Phase 5, Noida Sector 62, Gurugram, Haryana", "unknown"],
    [
      "DLF Phase 5, Sector 43, Gurugram",
      "DLF Phase 5, Block C Sector 54, Gurugram, Haryana, India",
      "unknown",
    ],
    [
      "Sushant Lok, Block C, Gurugram",
      "Sushant Lok, Sector 43 Block D, Gurugram, Haryana, India",
      "unknown",
    ],
    [chosen, "DLF Phase 5, Sector 43, Noida, Uttar Pradesh, India", "unknown"],
    [chosen, "DLF Phase 5, Sushant Lok, Gurugram, Haryana, India", "unknown"],
    ["Sector 5, Gurugram", "Sector 5, Gurugram Road, Noida", "unknown"],
    ["Sector 5, Gurugram", "Sector 5, Phase 2, Gurugram", "unknown"],
  ] as const)
    assert.equal(
      look("blinkit", locality, header).at(-1),
      `thriftto-location:test:${state}`,
      `${locality} | ${header}`,
    );
});

test("Blinkit's offer and question are answered, and only our own row is chosen", () => {
  const { document, window: dom } = parseHTML(
    `<html><body><div class="LocationBar__Container-a"><div class="LocationBar__Subtitle-b">Select Location</div></div><div class="GetLocationModal__LocationContainer-c"><button>Use my location</button><button id="manual">Select manually</button></div><aside><button>Download the app now</button><button id="web">Continue on web</button></aside></body></html>`,
  );
  let front: Element;
  Object.assign(dom.HTMLElement.prototype, {
    getBoundingClientRect(this: Element) {
      front = this;
      return { width: 30, height: 30, left: 0, top: 0 };
    },
  });
  Object.assign(document, { elementFromPoint: () => front });
  const pressed: string[] = [];
  const rows = [
    ["Sample Area Market", "Sector 7, Sample City, Maharashtra, India"],
    ["Sample Area", "Sector 7, Sample City, Maharashtra, India"],
    ["Sample Area", "Other City, Maharashtra, India"],
  ];
  document.addEventListener("click", (event) => {
    const el = event.target as Element;
    const row = el.closest(".LocationSearchList__LocationListContainer-e");
    pressed.push(row ? (row.textContent ?? "") : (el.textContent ?? ""));
    if (el.id === "web") document.querySelector("aside")?.remove();
    if (el.id === "manual") {
      document
        .querySelector(".GetLocationModal__LocationContainer-c")
        ?.remove();
      document.body.insertAdjacentHTML(
        "beforeend",
        `<section role="dialog"><input name="select-locality" placeholder="search delivery location"><div id="list"></div></section>`,
      );
      document.querySelector("input")?.addEventListener("input", () => {
        const list = document.querySelector("#list");
        assert.ok(list);
        list.innerHTML = rows
          .map(
            ([name, rest]) =>
              `<div class="LocationSearchList__LocationListContainer-e"><div class="LocationSearchList__LocationDetailContainer-f"><div class="LocationSearchList__LocationLabel-g">${name}</div><div>${rest}</div></div></div>`,
          )
          .join("");
      });
    }
    if (row) {
      const line = document.querySelector(".LocationBar__Subtitle-b");
      assert.ok(line);
      line.textContent = "Sample Area, Sector 7, Sample City, Mah…";
      document.querySelector("section")?.remove();
    }
  });
  const posted: string[] = [];
  const window = { ReactNativeWebView: { postMessage: answers(posted) } };
  const href = "https://example.com/";
  runInNewContext(locationScript, {
    window,
    top: window,
    document,
    location: { href, pathname: "/" },
    target: {
      provider: "blinkit",
      pin: area.pin,
      locality: named,
      url: href,
      token: "test",
      check: false,
    },
    Event: dom.Event,
    HTMLInputElement: dom.HTMLInputElement,
    setTimeout: (fn: () => void) => fn(),
  });
  assert.deepEqual(pressed, [
    "Continue on web",
    "Select manually",
    "Sample AreaSector 7, Sample City, Maharashtra, India",
  ]);
  assert.deepEqual(posted, ["thriftto-location:test:synced"]);
});

test("every store's header may come late after another page load", () => {
  const chosen = "Sector 5, Gurugram";
  for (const provider of PROVIDERS)
    for (const [header, late, state] of [
      ["Sector 5, Gurugram 122001", 5, "synced"],
      ["Sector 5, Gurugram 201301", 5, "manual"],
      // Without a header it ends too, and proves nothing.
      [
        "Sector 5, Gurugram 122001",
        50,
        provider === "instamart" ? "manual" : "unknown",
      ],
    ] as const) {
      // Minutes' header is only found by our own PIN or name.
      if (provider === "flipkart-minutes" && state === "manual") continue;
      const posted = look(provider, chosen, header, { late });
      assert.deepEqual(
        posted,
        [`thriftto-location:test:${state}`],
        `${provider}: ${header} after ${late}`,
      );
    }
});

test("a check, a refusal or a sign-in ends the wait for a header at once", () => {
  for (const provider of PROVIDERS)
    for (const [instead, state] of [
      ['<iframe src="https://example.com/challenge"></iframe>', "captcha"],
      ["<p>Access denied</p>", "blocked"],
      ['<input type="password">', "login"],
    ] as const)
      for (const late of [1, 5, 10])
        assert.deepEqual(
          look(provider, "Sector 5, Gurugram", "", { late, instead }),
          [`thriftto-location:test:${state}`],
          `${provider}: ${state} after ${late}`,
        );
});

test("a header that only asks for a place never confirms a store", () => {
  for (const provider of PROVIDERS)
    for (const locality of ["Sector 5", "Sector 5, Gurugram"])
      for (const check of [true, false])
        assert.doesNotMatch(
          look(provider, locality, "Select Location", { check }).join(),
          /synced/,
          `${provider}: ${locality}`,
        );
});

test("Minutes with the right name but no city is left alone, not opened for a guest", () => {
  assert.deepEqual(
    look("flipkart-minutes", "Sector 5, Gurugram", "Sector 5", {
      check: false,
    }),
    ["thriftto-location:test:unknown"],
  );
});

test("the development log says what a header shows, as yes or no", () => {
  const facts = (header: string) => {
    const line = look("zepto", "Sector 5, Gurugram", header, {
      script: locationDebugScript,
    }).findLast((text) => text.includes('"headerMatch"'));
    const lines: string[] = [];
    const log = console.log;
    Object.assign(globalThis, { __DEV__: true });
    console.log = (text: string) => lines.push(text);
    logLocationTrace("zepto", line?.split("trace:")[1] ?? "");
    console.log = log;
    Reflect.deleteProperty(globalThis, "__DEV__");
    assert.equal(lines.length, 1);
    assert.doesNotMatch(lines[0] ?? "", /noida|gurugram|gurgaon|201301/i);
    assert.match(lines[0] ?? "", /"headerRead":true/);
    const data = JSON.parse(
      lines[0]?.slice("[thriftto-location] ".length) ?? "",
    );
    return ["pinShown", "pinOurs", "cityShown", "cityOurs", "areaPart"]
      .filter((key) => data[key] === true)
      .join(" ");
  };
  assert.equal(facts("Sector 5"), "areaPart");
  assert.equal(facts("Sector 5, Gurgaon"), "cityShown cityOurs areaPart");
  assert.equal(facts("Sector 5, Noida"), "cityShown areaPart");
  assert.equal(facts("Phase 5"), "");
  assert.equal(
    facts("Sector 5, Gurugram 122001"),
    "pinShown pinOurs cityShown cityOurs areaPart",
  );
  assert.equal(facts("Sector 5, 201301"), "pinShown areaPart");
});

/** A store's page, Zepto's unless named, with these parts; `wait` runs before each further look. */
function signInLooks(
  html: string,
  {
    check = false,
    wait = (_: Document) => {},
    provider = "zepto" as Provider,
  } = {},
) {
  const { document, window: dom } = parseHTML(
    `<html><body>${html}</body></html>`,
  );
  const posted: string[] = [];
  let front: Element;
  Object.assign(dom.HTMLElement.prototype, {
    getBoundingClientRect(this: Element) {
      front = this;
      return { width: 30, height: 30, left: 0, top: 0 };
    },
  });
  Object.assign(document, { elementFromPoint: () => front });
  const window = {
    ReactNativeWebView: { postMessage: (text: string) => posted.push(text) },
  };
  const href = "https://example.com/";
  let looks = 1;
  runInNewContext(locationScript, {
    window,
    top: window,
    document,
    location: { href, pathname: "/" },
    target: { provider, ...area, url: href, token: "test", check },
    Event: dom.Event,
    HTMLInputElement: dom.HTMLInputElement,
    setTimeout: (fn: () => void) => {
      looks++;
      wait(document);
      fn();
    },
  });
  return [posted.at(-1)?.replace("thriftto-location:test:", ""), looks];
}

test("setting the location ends as a sign-in only when the page has nothing else to use, three looks in a row", () => {
  const phone = '<input type="tel" aria-label="Phone">';
  const header = (text: string) =>
    `<h3 data-testid="user-address">${text}</h3>`;
  for (const check of [false, true])
    assert.deepEqual(signInLooks(phone, { check }), ["login", 3]);
  // A password or a code is asked for by a sign-in only, whatever stands beside it.
  for (const check of [false, true])
    for (const field of [
      '<input type="password">',
      '<input autocomplete="one-time-code">',
    ])
      for (const beside of [
        "",
        header(area.pin),
        '<input placeholder="Search for area">',
      ])
        assert.deepEqual(
          signInLooks(`${beside}<form>Log in${field}</form>`, { check }),
          ["login", 1],
          beside + field,
        );
  // The address stands beside it, or comes at the third look.
  assert.deepEqual(signInLooks(`${header(area.pin)}${phone}`), ["synced", 1]);
  let waits = 0;
  assert.deepEqual(
    signInLooks(phone, {
      wait: (document) => {
        if (++waits === 2)
          document.body.insertAdjacentHTML("beforeend", header(area.pin));
      },
    }),
    ["synced", 3],
  );
  // Beside a place that isn't proven it is neither a sign-in nor a success.
  assert.equal(
    signInLooks(`${header("Other Area")}${phone}`, { check: true })[0],
    "unknown",
  );
});

/** The ways Zepto's header may be found. */
const zeptoHeaders: ((text: string) => string)[] = [
  (text) => `<h3 data-testid="user-address">${text}</h3>`,
  (text) => `<div class="x_location-eta">${text}</div>`,
  (text) => `<h2 data-testid="delivery-time">${text}</h2>`,
  (text) => `<div data-testid="location-selector">${text}</div>`,
  (text) =>
    `<header><div aria-label="Delivery location">${text}</div></header>`,
  (text) => `<button>Delivery to ${text}</button>`,
  (text) => `<div><span>Delivery in 8 mins</span><span>${text}</span></div>`,
];

/** The user taps our row in Zepto's own list, then "Done" reads the header. */
function pickByHand(
  form: (text: string) => string,
  before: string,
  after: string,
  /** The header comes only after so many waits of the second look. */
  late = 0,
) {
  const { document, window: dom } = parseHTML(
    `<html><body><section>${form(before)}</section><main><button data-tap><b>Sector 5</b><p>Gurugram, Haryana 122009</p></button></main></body></html>`,
  );
  const posted: string[] = [];
  let front: Element;
  Object.assign(dom.HTMLElement.prototype, {
    getBoundingClientRect(this: Element) {
      front = this;
      return { width: 30, height: 30, left: 0, top: 0 };
    },
  });
  Object.assign(document, { elementFromPoint: () => front });
  const window = {
    ReactNativeWebView: { postMessage: answers(posted) },
  };
  const look = (wait = () => {}) =>
    runInNewContext(locationScript, {
      window,
      top: window,
      document,
      location: { href: "https://example.com/", pathname: "/" },
      target: {
        provider: "zepto",
        pin: "122009",
        locality: "Sector 5, Gurugram",
        url: "https://example.com/",
        token: "test",
        check: true,
      },
      Event: dom.Event,
      HTMLInputElement: dom.HTMLInputElement,
      setTimeout: (fn: () => void) => {
        wait();
        fn();
      },
    });
  look();
  document
    .querySelector("[data-tap]")
    ?.dispatchEvent(new dom.Event("click", { bubbles: true }));
  document.querySelector("main")?.remove();
  const header = document.querySelector("section");
  assert.ok(header);
  header.innerHTML = form(after);
  let waits = late;
  if (waits) header.remove();
  look(() => {
    if (waits && !--waits) document.body.append(header);
  });
  return posted.at(-1)?.replace("thriftto-location:test:", "");
}

test("a row tapped in Zepto's list proves nothing, only the header does", () => {
  for (const form of zeptoHeaders) {
    for (const [before, after, late] of [
      ["Sector 5", "Sector 5"],
      // A header that only got shorter, or filled in.
      ["Sector 5, Noida", "Sector 5"],
      ["", "Sector 5"],
      ["Loading...", "Sector 5"],
      // One that comes late.
      ["Sector 5", "Sector 5", 5],
    ] as const)
      assert.equal(
        pickByHand(form, before, after, late),
        "unknown",
        `${form(before)} -> ${after}`,
      );
    assert.equal(
      pickByHand(form, "Sector 5", "Sector 5, Gurugram"),
      "synced",
      form("Sector 5, Gurugram"),
    );
  }
});

test("Zepto's header may come late after another page load", () => {
  const [form = String] = zeptoHeaders;
  const after = "Sector 5, Gurugram";
  assert.equal(pickByHand(form, "", after, 5), "synced");
  assert.equal(pickByHand(form, "", after, 50), "unknown");
});

test("saved-address stores recognize a visible delivery PIN without a selector", () => {
  for (const provider of ["amazon-now", "flipkart-minutes"] as const) {
    assert.deepEqual(run(provider, "deliver"), [
      "thriftto-location:test:synced",
    ]);
    // Nothing there to open: on Now's home that sends the setup on to amazon.in.
    assert.deepEqual(run(provider, "unknown"), [
      `thriftto-location:test:${provider === "amazon-now" ? "no-control" : "unknown"}`,
    ]);
  }
});

test("step traces are debug-only and name each step", () => {
  assert.doesNotMatch(locationScript, /trace:|pickerNodes/);
  const traces = run("blinkit", "debug").filter((line) =>
    line.includes("trace:"),
  );
  assert.doesNotMatch(traces.join(""), /confidential|42|sample area|400001/i);
  const data = traces.map((line) => JSON.parse(line.split("trace:")[1] ?? ""));
  assert.deepEqual(
    data.map((row) => row.step),
    ["inspect", "open", "type", "suggestions", "choose", "synced"],
  );
  assert.equal(data.at(-1).headerMatch, true);
  assert.equal(data.at(-2).chosen, 0);
});

/** What the console shows of these messages in a development build. */
function printed(provider: Provider, posted: string[]) {
  const lines: string[] = [];
  const log = console.log;
  Object.assign(globalThis, { __DEV__: true });
  console.log = (...args: unknown[]) => lines.push(args.join(" "));
  try {
    for (const text of posted) {
      const [, kind, raw = ""] =
        /^thriftto-location:test:(trace|account):(.*)$/s.exec(text) ?? [];
      if (kind === "trace") logLocationTrace(provider, raw);
      if (kind === "account") logSessionTrace(provider, raw);
    }
  } finally {
    console.log = log;
    Reflect.deleteProperty(globalThis, "__DEV__");
  }
  return lines;
}
const secret = "Hello, Asha Zorblax, 42 Quibble Street 400001";
const leak = /asha|zorblax|quibble|street|400001|560042|\b42\b/i;
/** A page full of the user's own words, with the picker shut or open on another address. */
function privatePage(provider: Provider, open: boolean, target: object) {
  const other = "Zorblax Meadows 560042";
  const { document, window: dom } = parseHTML(
    `<html><body><header class="zorblax"><a href="/account/asha" aria-label="${secret}">${secret}</a><button>Login</button>
      <button data-testid="user-address" aria-label="${secret}">${secret}</button><div ${headers[provider]}>${secret}</div></header>${
        open
          ? `<div role="dialog" class="zorblax-sheet" data-testid="quibble" aria-label="${secret}"><input class="quibble" placeholder="${secret}" aria-label="${secret}">
      <button class="zorblax-row" aria-label="${other}">${other}</button><div role="option" data-testid="saved-address" class="asha">${other}</div></div>`
          : ""
      }</body></html>`,
  );
  let front: Element;
  Object.assign(dom.HTMLElement.prototype, {
    getBoundingClientRect(this: Element) {
      front = this;
      return { width: 30, height: 30, left: 0, top: 0 };
    },
  });
  Object.assign(document, { elementFromPoint: () => front });
  for (const link of document.querySelectorAll("a")) link.onclick = () => {};
  const posted: string[] = [];
  // The header handed over for the user's own yes is no trace: it is never printed.
  const window = { ReactNativeWebView: { postMessage: answers(posted, []) } };
  const href = Object.hasOwn(target, "accountOnly")
    ? accountPages[provider]
    : setupPage(provider, "address").uri;
  runInNewContext(locationDebugScript, {
    window,
    top: window,
    document,
    location: { href, pathname: new URL(href ?? "").pathname },
    target: {
      provider,
      pin: "400001",
      locality: "Quibble Street, Zorblax",
      url: href,
      token: "test",
      ...target,
    },
    Event: dom.Event,
    HTMLInputElement: dom.HTMLInputElement,
    setTimeout: (fn: () => void) => fn(),
  });
  return posted;
}
for (const provider of PROVIDERS)
  test(`${provider}: no word, number or PIN of the page reaches the bridge's traces or the console`, () => {
    for (const open of [false, true])
      for (const target of [{}, { check: true }, { accountOnly: true }]) {
        if ("accountOnly" in target && !accountPages[provider]) continue;
        const posted = privatePage(provider, open, target);
        assert.doesNotMatch(posted.join("\n"), leak);
        const traces = posted.filter((text) => /:(trace|account):/.test(text));
        assert.ok(traces.length, "no trace");
        const lines = printed(provider, posted);
        assert.equal(lines.length, traces.length);
        assert.doesNotMatch(lines.join("\n"), /held back/);
        assert.doesNotMatch(lines.join("\n"), leak);
      }
  });

test("a line the page writes itself is held back unless it is ours to the last sign", () => {
  const ours = '{"step":"inspect","picker":true,"suggestions":3}';
  const account = '{"controls":3,"signIn":1}';
  const show = (raw: string, kind = "trace") =>
    printed("zepto", [`thriftto-location:test:${kind}:${raw}`]);
  assert.deepEqual(show(ours), [
    `[thriftto-location] {"provider":"zepto",${ours.slice(1)}`,
  ]);
  assert.deepEqual(show(account, "account"), [
    `[thriftto-session] {"provider":"zepto",${account.slice(1)}`,
  ]);
  // The two that another branch adds pass too, as yes or no only.
  assert.doesNotMatch(
    String(show('{"step":"open","layerOpened":true,"pressedInner":false}')),
    /held back/,
  );
  // "Done" on a page without the store's header.
  assert.deepEqual(show('{"step":"away"}'), [
    '[thriftto-location] {"provider":"zepto","step":"away"}',
  ]);
  const held = ["thriftto-location", "thriftto-session"].map(
    (tag) => `[${tag}] zepto: a line was held back`,
  );
  for (const raw of [
    secret,
    "",
    "{}",
    `{"step":"${secret}"}`,
    '{"step":"closed:6 AM"}',
    `{"step":"inspect","header":[{"button":"${secret}"}]}`,
    `{"step":"inspect","layerOpened":"${secret}"}`,
    '{"step":"inspect","suggestions":400001}',
    // A PIN in pieces.
    '{"step":"inspect","suggestions":40,"suggestions":0,"suggestions":1}',
    `${ours}\n${secret}`,
    `${secret}\n${ours}`,
    ` ${ours}`,
    '[["A","","Asha"]]',
    '{"controls":400001}',
    '{"controls":4,"controls":0}',
    `{"controls":4,"hello":"${secret}"}`,
  ]) {
    assert.deepEqual(show(raw), [held[0]], raw);
    assert.deepEqual(show(raw, "account"), [held[1]], raw);
  }
});

for (const provider of PROVIDERS) {
  test(`${provider}: sync uses a unique visible choice and checks the header`, () => {
    assert.equal(setupPage(provider).mode, "address");
    // Their saved addresses are the user's own. At Minutes thriftto types the place (minutes-place.test.mjs).
    if (provider === "flipkart-minutes" || provider === "amazon-now") {
      for (const mode of ["match", "ambiguous", "mismatch", "map"])
        assert.deepEqual(run(provider, mode), [
          "open",
          // The app goes on to amazon.in, which takes a PIN.
          `thriftto-location:test:${provider === "amazon-now" ? "no-control" : "manual"}`,
        ]);
      return;
    }
    const start = [
      "open",
      provider === "jiomart"
        ? area.pin
        : provider === "blinkit"
          ? named
          : area.locality,
    ];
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
  pin?: string;
  /** The page was already told to share before it reloaded. */
  reloaded?: string;
  /** The person taps the store's own button after the script gave up. */
  tap?: string;
  extra?: string;
  /** The address is not on the account icon's line. */
  stacked?: boolean;
  /** As on Android, where the app hands the script its way to send. */
  say?: boolean;
  /** The header is empty until this many timer steps have run. */
  late?: number;
  /** Done is pressed on the same page afterwards. */
  done?: boolean;
  /** False: a set-up the user didn't just start by setting a place. */
  placed?: boolean;
  /** "real": the phone's own position is still in place; "none": there is no geolocation. */
  position?: "real" | "none";
  /** Signed in: this stands where the guest's "Login to see your saved addresses" was. */
  list?: string;
  /** The rows of the address list arrive after this many timer steps. */
  rows?: [number, string];
  /** What stands around the button. */
  wrap?: (button: string) => string;
  /** The sheet stays open after the press. */
  stays?: boolean;
  /** More words in the sheet, or other words on its button. */
  words?: string;
  button?: string;
  /** Keep the "shared:" mark in what comes back. */
  marks?: boolean;
  script?: string;
}) {
  const {
    placed = true,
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
  if (options.words)
    dialog.insertAdjacentHTML("beforeend", `<p>${options.words}</p>`);
  if (options.list !== undefined) {
    const login = [...dialog.querySelectorAll("div")].find(
      (el) => el.textContent === "Login to see your saved addresses",
    );
    assert.ok(login);
    login.insertAdjacentHTML("afterend", options.list);
    login.remove();
    for (const el of dialog.querySelectorAll(".row"))
      el.addEventListener("click", () => actions.push("pressed an address"));
  }
  if (options.button) {
    const button = dialog.querySelector('[data-testid="set-gps-button"]');
    assert.ok(button);
    button.textContent = options.button;
  }
  if (options.wrap) {
    const button = dialog.querySelector("#share");
    assert.ok(button);
    button.outerHTML = options.wrap(button.outerHTML);
  }
  const navigator =
    options.position === "real"
      ? {
          geolocation: {
            getCurrentPosition: () => actions.push("the phone's position"),
          },
        }
      : options.position === "none"
        ? {}
        : standIn();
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
    // The store asks where we are, as its own button does.
    (navigator as ReturnType<typeof standIn>).geolocation?.getCurrentPosition();
    if (options.stays) return;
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
    ReactNativeWebView: {
      postMessage: options.marks
        ? (text: string) => actions.push(text)
        : answers(actions),
    },
  };
  const inject = (check: boolean) =>
    runInNewContext(options.script ?? locationScript, {
      window,
      top: window,
      document,
      location: { href: url, pathname: "/instamart" },
      navigator,
      target: {
        pin: options.pin ?? area.pin,
        locality,
        provider: "instamart",
        url,
        token: "t",
        hasPoint,
        placed,
        check,
        ...(reloaded && { shared: reloaded }),
        ...(options.say && {
          say: (state: string) => actions.push(`said ${state}`),
        }),
      },
      Event: dom.Event,
      HTMLInputElement: dom.HTMLInputElement,
      setTimeout: (fn: () => void) => {
        if (++steps === late) address.innerHTML = before ?? "";
        const heading = [...dialog.querySelectorAll("div")].find(
          (el) => el.textContent === "Saved addresses",
        );
        if (steps === options.rows?.[0])
          heading?.insertAdjacentHTML("afterend", options.rows[1]);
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
    .filter((text) => options.marks || !/^shared:[-.\d]+$/.test(text));
}

test("Instamart's Share location sheet is answered with the chosen delivery point", () => {
  const set = `${area.locality} ⌄ Sample City`;
  // On Android each message goes out under the code of the moment.
  assert.deepEqual(instamart({ after: set, say: true }).slice(-1), [
    "said synced",
  ]);
  assert.deepEqual(instamart({ after: set }), ["share", "synced"]);
  // A header button opens the sheet when it isn't already there, or shows another area.
  for (const before of [undefined, "Other Area ⌄ Sample City"])
    assert.deepEqual(
      instamart({ sheet: false, after: set, ...(before && { before }) }),
      ["open", "share", "synced"],
    );
  assert.deepEqual(instamart({ sheet: false, before: set }), ["synced"]);
  // The store resolved the point to a differently named place: usable, but not confirmed.
  assert.deepEqual(instamart({ after: "Tower Road ⌄ Sample City" }), [
    "share",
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
    ["Tower Road ⌄ Sample City", ["unknown"]],
    [other, ["manual"]],
  ] as const)
    assert.deepEqual(
      instamart({ check: true, before: other, tap }),
      ["tap-share", "share", ...expected],
      tap,
    );
});

test("in any other set-up both permission buttons are the user's, and their tap still ends as synced", () => {
  assert.deepEqual(run("bigbasket", "allow-off"), [
    "thriftto-location:test:session:guest",
    "thriftto-location:test:manual",
  ]);
  assert.deepEqual(instamart({ placed: false }), ["tap-share"]);
  assert.deepEqual(
    instamart({ placed: false, tap: `${area.locality} ⌄ Sample City` }),
    ["tap-share", "share", "synced"],
  );
});

test("before Instamart's Share location is pressed, the app hears the share and the choice", () => {
  const all = instamart({ marks: true });
  const heard = all.slice(0, all.indexOf("share"));
  assert.ok(heard.some((text) => text.startsWith("shared:")));
  assert.ok(heard.includes("choosing"));
});

test("Instamart's Share location is pressed once, only within the user's limits", () => {
  assert.ok(instamart({}).includes("share"));
  const no: [string, Parameters<typeof instamart>[0]][] = [
    ["no place just set", { placed: false }],
    ["Done or a look", { check: true }],
    ["pressed before a reload", { reloaded: "1" }],
    ["no chosen point", { hasPoint: false }],
    ["the phone's position in place", { position: "real" }],
    ["no geolocation", { position: "none" }],
    ["terms beside it", { words: "By sharing you accept the terms" }],
    ["notifications", { words: "Get notifications about offers" }],
    ["ordering", { words: "Order faster" }],
    ["anything else", { words: "Welcome" }],
    ["a title", { words: '<span title="Accept our terms"></span>' }],
    ["a placeholder", { words: '<input placeholder="Get offers">' }],
    ["a value", { words: '<input type="button" value="Accept terms">' }],
    ["a tick box without words", { words: '<input type="checkbox">' }],
    [
      "words only the eye gets",
      { words: '<p aria-hidden="true">Turn on notifications</p>' },
    ],
    ["a frame", { words: '<iframe src="https://example.com/"></iframe>' }],
    ["a switch without words", { words: '<span role="switch"></span>' }],
    [
      "other words in a drawing",
      {
        wrap: () =>
          '<button type="button" id="share"><svg><text>Use my current location</text></svg></button>',
      },
    ],
    ["other words", { button: "Use my current location" }],
    ["other words", { button: "Share your location" }],
  ];
  for (const [why, options] of no) {
    const actions = instamart(options);
    assert.ok(!actions.includes("share"), why);
    assert.ok(!actions.includes("the phone's position"), why);
  }
});

/** A made-up address list, as a signed-in user may see it beside Instamart's "Share location". */
const savedRow = (label: string, address: string) =>
  `<div class="row" role="button"><div>${label}</div><div>${address}</div></div>`;
const savedHome = savedRow(
  "Home",
  "42, Quibble Street, Sample City, Karnataka 560042",
);
const savedList = (rows: string) =>
  `<div><div>Saved addresses</div><div>${rows}</div></div>`;

test("signed in, Share location is pressed beside the user's own address list, within the same limits", () => {
  const work = savedRow(
    "Work",
    "7th Floor, Zorblax Tower, Sample City, Karnataka",
  );
  const after = `${area.locality} ⌄ Sample City`;
  for (const list of [
    savedList(savedHome),
    savedList(savedHome + work),
    savedList(savedRow("Other", "42, Quibble Street, New Delhi 110001")),
    // The heading and its entries side by side in the window's own block.
    `<div>Saved Addresses</div>${savedHome}${work}`,
    // A line or a gap between them says nothing.
    `<div>Saved Addresses</div><hr>${savedHome}<div></div>${work}`,
  ]) {
    assert.deepEqual(instamart({ list, after }), ["share", "synced"]);
    const limits: [string, Parameters<typeof instamart>[0]][] = [
      ["no place just set", { placed: false }],
      ["no chosen point", { hasPoint: false }],
      ["Done or a look", { check: true }],
      ["pressed before a reload", { reloaded: "1" }],
      ["the phone's position in place", { position: "real" }],
      ["no geolocation", { position: "none" }],
      ["other words", { button: "Use my current location" }],
      ["other words", { button: "Share your location" }],
      ["terms beside it", { words: "By sharing you accept the terms" }],
      ["notifications", { words: "Get notifications" }],
      ["ordering", { words: "Order faster" }],
      ["paying", { words: "Pay later" }],
      ["anything else", { words: "Welcome" }],
    ];
    for (const [why, limit] of limits) {
      const actions = instamart({ list, after, ...limit });
      for (const never of [
        "share",
        "the phone's position",
        "pressed an address",
      ])
        assert.ok(!actions.includes(never), `${why}: ${never}`);
    }
  }
});

test("only what is clearly an address counts as the user's list: anything else leaves Share location to the user", () => {
  const address = "12, Sample Street, Sample City, Karnataka 560001";
  const beside = `<div>Home</div><div>${address}</div>`;
  const stops: [string, string][] = [
    ["entries without the heading", savedHome],
    ["the heading alone", "<div>Saved addresses</div>"],
    ["a heading and a line", "<div>Saved addresses</div><hr>"],
    [
      "a line that is read out",
      `<div>Saved addresses</div><hr aria-label="Agree">${savedHome}`,
    ],
    [
      "a tick box without words",
      `<div>Saved addresses</div><div><input type="checkbox"></div>${savedHome}`,
    ],
    [
      "a frame without words",
      `<div>Saved addresses</div><div><iframe></iframe></div>${savedHome}`,
    ],
    ["another word in the list", savedList(`${savedHome}<div>Welcome</div>`)],
    ["a word after the list", `${savedList(savedHome)}<div>Welcome</div>`],
    [
      "a word after entries beside the heading",
      `<div>Saved addresses</div>${savedHome}<div>Welcome</div>`,
    ],
    ["a new address", savedList(`${savedHome}<div>Add new address</div>`)],
    ["a word beside an address", savedList(savedRow("Hurry", address))],
    [
      "labels without an address",
      savedList(savedHome + savedRow("Home", "Work")),
    ],
    ["a label read out", savedList(`<div aria-label="Agree">${beside}</div>`)],
    ["a title", savedList(`<div title="Hurry">${beside}</div>`)],
    ["a choice", savedList(`${savedHome}<input type="radio">`)],
    ["a tick box", savedList(`${savedHome}<input type="checkbox">`)],
    [
      "a frame",
      savedList(`${savedHome}<iframe src="https://example.com/"></iframe>`),
    ],
    ["a sentence with a PIN", savedList(`${savedHome}<p>Now in 560001</p>`)],
    [
      "the button in the list",
      savedList(
        `${savedHome}<button data-testid="set-gps-button">Share location</button>`,
      ),
    ],
  ];
  const after = `${area.locality} ⌄ Sample City`;
  for (const [why, list] of stops)
    assert.deepEqual(instamart({ list, after }), ["tap-share"], why);
});

test("beside the saved addresses only a line or an empty gap is passed over: what this script can't read leaves Share location to the user", () => {
  const after = `${area.locality} ⌄ Sample City`;
  const pressed = ["share", "synced"];
  const user = ["tap-share"];
  const parts: [string, string[]][] = [
    ["<hr>", pressed],
    ['<hr class="line">', pressed],
    ["<div></div>", pressed],
    ['<div style="height:8px"></div>', pressed],
    ["<svg><text>By sharing you accept the terms</text></svg>", user],
    ["<svg><title>Accept terms</title></svg>", user],
    ['<svg role="img" aria-label="Accept terms"></svg>', user],
    ["<div><svg><text>Accept terms</text></svg></div>", user],
    ['<img src="terms.png">', user],
    ["<canvas></canvas>", user],
    ['<object data="terms.html"></object>', user],
    ["<store-terms></store-terms>", user],
    ['<button type="button"><svg></svg></button>', user],
    ['<div role="button"></div>', user],
    ['<a href="/terms"></a>', user],
    ['<input type="submit">', user],
    ['<input type="text">', user],
    ["<textarea></textarea>", user],
    ['<select><option label="Accept terms"></option></select>', user],
    ['<div aria-labelledby="terms"></div>', user],
    ['<hr aria-description="Accept terms">', user],
    ["<div hidden>Accept terms</div>", user],
    ['<div class="skeleton"><div></div><div></div></div>', user],
    ['<div aria-busy="true"></div>', user],
  ];
  for (const [part, answer] of parts)
    for (const rows of [part + savedHome, savedHome + part])
      assert.deepEqual(
        instamart({ list: `<div>Saved addresses</div>${rows}`, after }),
        answer,
        rows,
      );
});

test("every rule of an address line and every word that stops it is needed", () => {
  const after = `${area.locality} ⌄ Sample City`;
  const place = "12, Sample Street, Sample City, Karnataka 560001";
  const answer = (address: string) =>
    instamart({
      list: savedList(savedHome + savedRow("Home", address)),
      after,
    });
  const pressed = ["share", "synced"];
  for (const fine of [
    place,
    `Flat 2, ${place}`,
    `Terminal Road, ${place}`,
    `Police Lines, ${place}`,
    `Border Road, ${place}`,
    `Tapovan, ${place}`,
    `Sharda Nagar, ${place}`,
    `T.C. Palya, ${place}`,
    "12, Sample Street, Sample City, Jammu & Kashmir",
    `${"a".repeat(199 - place.length - 2)}, ${place}`,
  ])
    assert.deepEqual(answer(fine), pressed, fine);
  // Each of these is stopped by one rule or one word only.
  for (const line of [
    "12, Sample Street, Sample City",
    "Sample Street, Sample City, Karnataka",
    "12 Sample Street, Karnataka 560001",
    `${"a".repeat(200 - place.length - 2)}, ${place}`,
    ...[
      "₹20",
      "20% less",
      "Hurry!",
      "Ready?",
      "Term",
      "Terms",
      "T&amp;C",
      "TnC",
      "Condition",
      "Policy",
      "Policies",
      "Privacy",
      "Agreed",
      "Accept",
      "Consent",
      "Notify",
      "Alerts",
      "Updates",
      "Subscribe",
      "Offers",
      "Allow",
      "Login",
      "Sign in",
      "Sign up",
      "Ordering",
      "Reorder",
      "Preorder",
      "Payable",
      "Prepay",
      "Autopay",
      "Paid",
      "Prepaid",
      "UPI",
      "Rs 200",
      "Rupees",
      "INR 200",
      "Due",
      "Buy",
      "Purchase",
      "Checkout",
      "Cart",
      "WhatsApp",
      "Messages",
      "SMS",
      "OTP",
      "TCs apply",
      "placeorder",
      "GPay",
      "PhonePe",
      "Net banking",
      "Cash on delivery",
      "COD",
      "EMI",
      "Credit",
      "Debit",
      "Card",
      "Wallet",
      "Delivery fee 30",
      "Delivery charges 30",
      "Cost 30",
      "Price 30",
      "Amount",
      "Bill",
      "Refund",
      "Proceed",
      "Confirm",
      "Verify",
      "Continue",
      "Click",
      "Tap",
      "Add",
      "Edit",
      "Delete",
      "Remove",
      "Share",
      "You",
      "We",
      "Our",
      // What the eye reads is what counts, and other letters are never judged.
      "T&amp;Cs apply",
      "T and C",
      "T＆C",
      "TermsOfUse",
      "PlaceOrder",
      "ter\u200bms",
      "te\u00adrms",
      "Ｔｅｒｍｓ",
      "Térms",
      "Reorder 2 items",
      "Preorder now",
      "Payable now",
      "UPI autopay",
      "Rs 200 due",
      "Check-out",
      "Sign-up",
      "Get WhatsApp messages",
      "Tap to confirm",
      "Credit card",
      "Debit card",
      "By proceeding",
      // A street may begin so: that only leaves the tap to the user.
      "Cash Lane",
      "नियम लागू",
      "விதிமுறைகள்",
      "Оrdеr",
    ].map((words) => `${words}, ${place}`),
  ])
    assert.deepEqual(answer(line), ["tap-share"], line);
  // One heading, which says nothing else.
  const rows = savedHome;
  for (const list of [
    `${savedList(rows)}<p hidden>Saved addresses</p>`,
    `<div><p>Welcome</p><p>Saved addresses</p></div>${rows}`,
  ])
    assert.deepEqual(instamart({ list, after }), ["tap-share"], list);
});

test("Share location is not pressed inside a row, a link, another button or a click handler", () => {
  const after = `${area.locality} ⌄ Sample City`;
  const list = savedList(savedHome);
  for (const wrap of [
    (button: string) => button,
    (button: string) => `<div><span>${button}</span></div>`,
    // The words of the button have a mark of their own in it, and its handler is its own.
    (button: string) => button.replace("<button", '<button onclick="share()"'),
  ])
    assert.deepEqual(instamart({ list, after, wrap }), ["share", "synced"]);
  for (const tag of [
    'div onclick="choose()"',
    'div role="button"',
    'div role="link"',
    'div role="listitem"',
    'div role="option"',
    'div role="row"',
    'div role="menuitem"',
    "li",
    "tr",
    "button",
    "label",
    'a href="#"',
  ]) {
    const wrap = (button: string) =>
      `<${tag}><div>${button}</div></${tag.split(" ")[0]}>`;
    // In a link it isn't even taken for the button.
    const left = [tag.startsWith("a ") ? "manual" : "tap-share"];
    assert.deepEqual(instamart({ list, after, wrap }), left, tag);
    assert.deepEqual(instamart({ after, wrap }), left, tag);
  }
});

test("rows of the address list that come late are waited for, and judged as ever", () => {
  const after = `${area.locality} ⌄ Sample City`;
  const list = "<div><div>Saved addresses</div></div>";
  const late = (rows: string, more = {}) =>
    instamart({ list, rows: [8, rows], after, ...more });
  assert.deepEqual(late(savedHome), ["share", "synced"]);
  assert.deepEqual(late(`${savedHome}<p>Order now</p>`), ["tap-share"]);
  assert.deepEqual(late(savedHome, { placed: false }), ["tap-share"]);
  // Rows that never come are the user's.
  assert.deepEqual(instamart({ list, after }), ["tap-share"]);
  // Nothing is waited for where thriftto may not press: the user is asked at once.
  const looks = (placed: boolean) =>
    setUp(
      '<div role="dialog" box="0 200 400 600" style="position:fixed;z-index:10;background-color:rgb(255, 255, 255)"><button type="button" box="20 250 200 40">Share location</button><p box="20 410 300 20">Saved addresses</p></div>',
      "instamart",
      undefined,
      "/",
      { navigator: standIn(), target: { hasPoint: true, placed } },
    ).looks;
  assert.ok(looks(true) > 20);
  assert.ok(looks(false) < 10);
});

test("after the share, Instamart's confirm button is pressed only on a guest's own step, never on a saved address", () => {
  const ours = "Sample Area, Sample City 400001";
  const heading = '<p box="20 410 300 20">Saved addresses</p>';
  const row = (words: string, inside = "") =>
    `<div id="saved" box="20 440 300 60">${words}${inside}</div>`;
  const listed = `${heading}${row(`42, Quibble Street, ${ours.replace("Sample City", "Sample City, Maharashtra")}`)}`;
  const guest = '<p box="20 410 300 20">Login to see your saved addresses</p>';
  const button = (words: string) =>
    `<button type="button" id="confirm" box="20 550 200 40">${words}</button>`;
  const card = (words: string, says = "Confirm location") =>
    `<div box="20 500 300 100"><p box="20 510 300 30">${words}</p>${button(says)}</div>`;
  const sheet = (inside: string) =>
    `<div role="dialog" id="sheet" box="0 200 400 600" style="position:fixed;z-index:10;background-color:rgb(255, 255, 255)">${inside}</div>`;
  const share =
    '<p box="20 220 300 20">Share location to find the closest Instamart store</p><button type="button" id="share" box="20 250 200 40">Share location</button>';
  const presses = (before: string, then: string, target = {}) =>
    setUp(
      sheet(target && "shared" in target ? then : share + before),
      "instamart",
      undefined,
      "/",
      {
        navigator: standIn(),
        target: { hasPoint: true, placed: true, ...target },
        after: (id, document) => {
          const open = document.querySelector("#sheet");
          if (id === "share" && open) open.innerHTML = then;
          if (id === "confirm") open?.remove();
        },
      },
    ).pressed;
  for (const says of ["Confirm location", "Confirm", "Use this location"])
    assert.deepEqual(presses(guest, card(ours, says)), ["share", "confirm"]);
  const address = `42, Quibble Street, ${ours}`;
  for (const says of [
    "Deliver here",
    "Confirm location",
    "Confirm",
    "Use this location",
  ]) {
    const no: [string, string, string, object?][] = [
      ["a card of the list seen before", listed, card(address, says)],
      ["the same with its label", listed, card(`Home, ${address}`, says)],
      [
        "a row that gains the button",
        listed,
        heading + row(address, button(says)),
      ],
      ...["Home", "Work", "Office", "Other"].map(
        (label): [string, string, string] => [
          `a guest's window, then ${label}`,
          guest,
          card(`<b>${label}</b> ${address}`, says),
        ],
      ),
      [
        "a list that appears beside it",
        guest,
        heading + row(address) + card(ours, says),
      ],
      [
        "a list row",
        guest,
        `<div role="listitem" box="20 500 300 100">${card(address, says)}</div>`,
      ],
      [
        "a row with a handler",
        guest,
        `<div onclick="choose()" box="20 500 300 100">${card(address, says)}</div>`,
      ],
    ];
    for (const [why, before, then] of no)
      assert.deepEqual(presses(before, then), ["share"], `${says}: ${why}`);
    // After a reload nothing tells the store's step from a saved address.
    for (const words of [ours, `Home, ${address}`])
      assert.deepEqual(
        presses("", card(words, says), { shared: "0" }),
        [],
        says,
      );
  }
  // A button in a box marked as one, too, is one button, and the inner one takes the press.
  const boxed = (around = 'role="button"') =>
    card(ours).replace(
      /<button.*<\/button>/,
      (inner) => `<div ${around} id="outer" box="20 550 200 40">${inner}</div>`,
    );
  assert.deepEqual(presses(guest, boxed()), ["share", "confirm"]);
  assert.deepEqual(presses(guest, boxed('role="listitem"')), ["share"]);
  // "Deliver here" is never pressed, whatever it stands on.
  assert.deepEqual(presses(guest, card(ours, "Deliver here")), ["share"]);
});

test("Instamart's search results are pressed, and never a row of the user's own", () => {
  const ours = "Sample Area, Sample City 400001";
  const address = `42, Quibble Street, ${ours}`;
  const row = (id: string, words: string, top: number) =>
    `<div role="option" id="${id}" box="20 ${top} 300 40">${words}</div>`;
  const heading = '<p box="20 260 300 20">Saved addresses</p>';
  const result = row("result", ours, 500);
  /** `there` stands under the field from the start, `later` comes above or below it after the typing. */
  const found = (there: string, later = "", above = false) =>
    setUp(
      `<div role="dialog" id="sheet" box="0 200 400 600" style="position:fixed;z-index:10;background-color:rgb(255, 255, 255)"><input id="field" placeholder="Search for an area or address" box="20 210 300 30">${there}</div>`,
      "instamart",
      undefined,
      "/",
      {
        target: { hasPoint: true, placed: true },
        before: (_, document) => {
          const field = document.querySelector<HTMLInputElement>("#field");
          if (!field?.value || document.querySelector("#later")) return;
          const html = `<div id="later" box="0 240 400 500">${later}</div>`;
          if (above) field.insertAdjacentHTML("afterend", html);
          else field.parentElement?.insertAdjacentHTML("beforeend", html);
        },
        after: (_, document) => document.querySelector("#sheet")?.remove(),
      },
    );
  // A result alone, also under the line a guest sees.
  for (const there of [
    "",
    '<p box="20 260 300 20">Login to see your saved addresses</p>',
  ])
    assert.deepEqual(found(there, result).pressed, ["result"], there);
  const saved = [
    ["under the heading", heading + row("saved", address, 300)],
    ...["Home", "Work", "Office", "Other"].map((label) => [
      label,
      row("saved", `<b>${label}</b><p>${address}</p>`, 300),
    ]),
    ["a label in its line", row("saved", `Home ${address}`, 300)],
    [
      "a label beside its line",
      `<div box="20 280 300 60"><b box="20 280 300 20">Home</b>${row("saved", address, 300)}</div>`,
    ],
  ] as const;
  for (const [why = "", rows = ""] of saved) {
    // A saved row alone, there from the start or drawn late.
    for (const { pressed, state } of [found(rows), found("", rows)]) {
      assert.deepEqual(pressed, [], why);
      assert.equal(state, "manual", why);
    }
    // Beside a result only the result is pressed.
    assert.deepEqual(found(rows, result, true).pressed, ["result"], why);
  }
  // Without a label or a heading it still stood there before the typing.
  const plain = row("saved", address, 300);
  assert.deepEqual(found(plain).pressed, []);
  assert.deepEqual(found(plain, result).pressed, ["result"]);
  // One that reads the same as a row that stood there is not told apart from it.
  assert.deepEqual(found(row("saved", ours, 300), result).pressed, []);
  // A result after the heading may be one of the list.
  assert.deepEqual(found(saved[0][1], result).pressed, []);
});

test("a saved address of Instamart's that is drawn again with other words beside it stays the user's, and our result alone is pressed", () => {
  const drawn = (mark: string) => (id: string, inside: string, top: number) =>
    `<div ${mark} id="${id}" box="20 ${top} 300 40">${inside}</div>`;
  const lines = (rest: string, between = "") =>
    `<p>Sample Area</p>${between}<p>${rest}</p>`;
  const city = "Sample City, Maharashtra 400001";
  const other = `42, Quibble Street, ${city}`;
  for (const mark of ['role="option"', 'data-testid="address-suggestion"']) {
    const row = drawn(mark);
    const states: unknown[] = [];
    /** `now` takes the place of the rows that stood `there`, once something is typed. */
    const pressed = (
      there: string,
      now: string,
      result = "",
      header = "",
      window = 'role="dialog"',
    ) => {
      const page = setUp(
        `${header}<div ${window} id="sheet" box="0 200 400 600"><input id="field" placeholder="Search for an area or address" box="20 210 300 30"><div role="listbox" id="list" box="0 240 400 500">${there}</div></div>`,
        "instamart",
        undefined,
        "/",
        {
          before: (_, document) => {
            const list = document.querySelector("#list");
            if (!document.querySelector("input")?.value || !list?.id) return;
            list.removeAttribute("id");
            list.innerHTML = now + result;
          },
          after: (id, document) => {
            document.querySelector("#sheet")?.remove();
            const place = document.querySelector("header div");
            if (id === "result" && place) place.innerHTML = lines(city);
          },
        },
      );
      states.push(page.state);
      return page.pressed;
    };
    const mine = (rest: string) => row("saved", lines(rest), 300);
    const ours = row("result", lines(city), 500);
    for (const rest of [city, other])
      for (const [before, now] of [
        [lines(rest), `${lines(rest)}<i>2 km</i>`],
        [`${lines(rest)}<i>1.5 km</i>`, `${lines(rest)}<i>2 km</i>`],
        [lines(rest), lines(rest, "<i>2 km away</i>")],
        [lines(rest, "<i>900 m</i>"), lines(rest)],
        [lines(rest), `<b>Mum</b>${lines(rest)}`],
        [lines(rest), lines(`${rest}, India`)],
        [lines(rest), lines(rest.replace(" 400001", ""))],
        // The area only behind a flat: the row's own words are compared from their start.
        [`Flat 3, Sample Area, ${rest}`, `Flat 3, Sample Area, ${rest} · 2 km`],
      ] as const) {
        const there = row("saved", before, 300);
        const again = row("saved", now, 300);
        assert.deepEqual(pressed(there, again), [], again);
        // Two rows that fit are the user's to tell apart. Only a PIN in one of them does it for us.
        assert.deepEqual(
          pressed(there, again, ours),
          again.includes("400001") || rest === city ? [] : ["result"],
          again,
        );
      }
    // Longer names of neighbours, in the header or in the list, are other places than the result.
    for (const name of ["Sample Area 5th Block", "Sample Area Extension"]) {
      const header = `<header box="0 0 400 60"><div ${headers.instamart} box="20 10 300 40">${name}, ${city}</div></header>`;
      const near = mine(city).replace("Sample Area", name);
      assert.deepEqual(pressed("", "", ours, header), ["result"], name);
      assert.deepEqual(pressed(near, near, ours), ["result"], name);
    }
    // The place is still set for a guest and for a signed-in user, beside a saved address too.
    for (const account of ["login", "profile-button"]) {
      const header = `<header box="0 0 400 60"><div ${headers.instamart} box="20 10 250 40"><p>Other Area</p><p>Sample City 400002</p></div><button data-testid="${account}" box="330 10 60 40">Account</button></header>`;
      const there = account === "login" ? "" : mine(other);
      assert.deepEqual(pressed(there, there, ours, header), ["result"]);
      assert.equal(states.at(-1), "synced", account);
    }
    // Nor is our area in the header an address of a list, where the search has no window of its own.
    const header = `<header box="0 0 400 60"><div ${headers.instamart} id="open" box="20 10 300 40"><p>Sample Area</p><p>Sample City 400002</p></div></header>`;
    assert.equal(pressed("", "", ours, header, "").at(-1), "result");
  }
});

test("after a PIN is typed at Instamart, no button that takes an address is pressed", () => {
  const pressed = (button: string) =>
    setUp(
      `<div role="dialog" box="0 200 400 600" style="position:fixed;z-index:10;background-color:rgb(255, 255, 255)"><input type="tel" placeholder="Enter pin code" box="20 210 300 30"><div box="20 300 300 60">Home, Sample Area, Sample City 400001</div><button type="button" id="button" box="20 400 200 40">${button}</button></div>`,
      "instamart",
      undefined,
      "/",
      { target: { hasPoint: true, placed: true } },
    );
  for (const button of [
    "Confirm location",
    "Confirm address",
    "Confirm",
    "Submit address",
    "Apply location",
    "Deliver here",
  ]) {
    assert.deepEqual(pressed(button).pressed, [], button);
    assert.equal(pressed(button).state, "manual", button);
  }
  // What only looks the PIN up is pressed as before.
  for (const button of ["Apply", "Check pincode", "Search"])
    assert.deepEqual(pressed(button).pressed, ["button"], button);
});

test("a saved address at Instamart is never pressed, sent or logged, whatever becomes of the window", () => {
  // The list even holds the chosen area itself, in rows marked as a list to choose from.
  const list = savedList(
    savedHome +
      savedRow("Work", `42, ${named}, Karnataka ${area.pin}`).replace(
        'role="button"',
        'role="option"',
      ),
  );
  const cases: [boolean, Parameters<typeof instamart>[0]][] = [
    [true, { after: `${area.locality} ⌄ Sample City` }],
    [true, { after: "Tower Road ⌄ Sample City" }],
    [true, { stays: true }],
    [false, { placed: false }],
    [false, { check: true }],
    [false, { hasPoint: false }],
    [false, { words: "Welcome" }],
  ];
  for (const script of [locationScript, locationDebugScript])
    for (const [shares, options] of cases) {
      const all = instamart({ list, marks: true, script, ...options });
      const why = JSON.stringify(options);
      assert.equal(all.includes("share"), shares, why);
      assert.ok(!all.includes("pressed an address"), why);
      assert.doesNotMatch(all.join("\n"), leak, why);
      assert.doesNotMatch(all.join("\n"), /karnataka/i, why);
    }
});

test("the development log names the rule that left Share location to the user, never the window's words", () => {
  const row = "<div>Asha Zorblax, 42 Quibble Street 400001</div>";
  const cases: [string, Parameters<typeof instamart>[0]][] = [
    ["not just set", { placed: false }],
    ["done or look", { check: true }],
    ["pressed before", { reloaded: "1" }],
    ["no point", { hasPoint: false }],
    ["phone position", { position: "real" }],
    ["other button", { button: "Share your location" }],
    ["tick box", { words: '<input type="checkbox">' }],
    ["frame", { words: '<iframe src="https://example.com/"></iframe>' }],
    ["in a row or link", { wrap: (button) => `<li>${button}</li>` }],
    ["terms", { words: "By sharing you accept the terms" }],
    ["notifications", { words: "Get notifications about offers" }],
    ["order or pay", { words: `Order again${row}` }],
    ["saved addresses", { words: `Saved addresses${row}` }],
    ["saved addresses", { words: `Home${row}` }],
    ["other text", { words: row }],
    // Beside a list that counts as one, and one that doesn't.
    ["other text", { list: savedList(savedHome), words: "Asha" }],
    ["terms", { list: savedList(savedHome), words: "Asha accepts the terms" }],
    ["saved addresses", { list: savedList(`${savedHome}<p>Asha</p>`) }],
  ];
  const ruled = (options: Parameters<typeof instamart>[0]) =>
    printed(
      "instamart",
      instamart({ ...options, marks: true, script: locationDebugScript }).map(
        (text) => `thriftto-location:test:${text}`,
      ),
    ).filter((line) => line.includes("no share"));
  for (const [rule, options] of cases) {
    const lines = ruled(options);
    assert.equal(lines.length, 1, rule);
    assert.match(lines[0] ?? "", new RegExp(`"step":"no share, ${rule}"`));
    assert.doesNotMatch(lines[0] ?? "", leak);
  }
  const after = `${area.locality} ⌄ Sample City`;
  assert.deepEqual(ruled({ after }), []);
  assert.deepEqual(ruled({ after, list: savedList(savedHome) }), []);
  // A release page script has no such line.
  assert.doesNotMatch(locationScript, /no share|not just set/);
});

test("a reload after Share location never presses or reopens the sheet again", () => {
  assert.deepEqual(instamart({ reloaded: "1" }), ["tap-share"]);
  assert.deepEqual(
    instamart({ reloaded: "1", sheet: false, before: "Tower Road" }),
    ["unknown"],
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
      ["share", "unknown", "unknown"],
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
    pin = area.pin,
  ) =>
    instamart({
      locality,
      pin,
      ...situation,
      ...(after ? { before: "Other Area", after: header } : { before: header }),
    });
  // Chosen place followed by headers that must never prove it.
  const mismatches: [string, ...string[]][] = [
    ["MG Road, Bengaluru", "MG Road, Kochi"],
    ["MG Road, Bangalore", "MG Road, Indore", "MG Road, Pune"],
    ["Civil Lines, Delhi", "Civil Lines, Jaipur"],
    ["Civil Lines, Kanpur", "Civil Lines, Prayagraj"],
    ["Gandhi Nagar, Jammu", "Gandhi Nagar, Bengaluru"],
    ["Rajendra Nagar, Patna", "Rajendra Nagar, Indore"],
    ["Model Town, Ludhiana", "Model Town, Jalandhar"],
    ["Model Town, Delhi", "Model Town, Panipat, Haryana"],
    ["Shivaji Nagar, Pune", "Shivaji Nagar, Bengaluru"],
    ["Vijay Nagar, Indore", "Vijay Nagar, Bangalore"],
    ["Ashok Nagar, Chennai", "Ashok Nagar, Ranchi, Jharkhand"],
    ["Lajpat Nagar, New Delhi", "Lajpat Nagar, Moradabad"],
    ["Banjara Hills, Hyderabad", "Banjara Hills, Secunderabad"],
    ["Sadar Bazar, Agra", "Sadar Bazar, Delhi"],
    ["Jayanagar, Bengaluru", "Jayanagar, Mysuru"],
    ["Sector 62, Noida", "Sector 62, Gurugram", "Sector 62, Greater Noida"],
    ["Sector 1, Greater Noida", "Sector 1, Noida"],
    ["Vaishali, Ghaziabad", "Vaishali, Bihar"],
    ["Salt Lake, Kolkata", "Salt Lake, Howrah"],
    ["Alambagh, Lucknow", "<div>Alambagh</div><div>Kanpur</div>"],
    ["Park Street, Kolkata", "Park Street ⌄ Pune"],
    [
      "Anna Nagar, Chennai",
      "Anna Nagar • Madurai",
      "Anna Nagar | Madurai",
      "Anna Nagar · Madurai",
    ],
    [
      "Ashok Nagar, Delhi",
      "Ashok Nagar Extension, Delhi",
      "<div>Ashok Nagar</div><div>Mayur Vihar, Delhi</div>",
      "<div>Mayur Vihar</div><div>Ashok Nagar, Delhi</div>",
      "Ashok Nagar, Delhi, Noida",
      "Ashok Nagar, Noida, 400001",
      "New Ashok Nagar, Delhi",
    ],
    ["Rajouri Garden, Delhi", "Rajouri Garden Extension, Delhi"],
    ["Rajouri Garden Extension, Delhi", "Rajouri Garden, Delhi"],
    ["Patel Nagar, Delhi", "West Patel Nagar, Delhi"],
    ["West Patel Nagar, Delhi", "Patel Nagar, Delhi"],
    ["Punjabi Bagh, Delhi", "West Punjabi Bagh, Delhi"],
    ["Andheri, Mumbai", "Andheri East, Mumbai"],
    ["Andheri West, Mumbai", "Andheri East, Mumbai"],
    ["Andheri East, Mumbai", "Andheri, Mumbai"],
    ["Bandra, Mumbai", "Bandra Kurla Complex, Mumbai"],
    ["Kailash, Delhi", "East of Kailash, Delhi"],
    ["Greater Kailash, Delhi", "Kailash, Delhi"],
    ["Vihar, Delhi", "Vasant Vihar, Delhi"],
    ["Indiranagar, Bengaluru", "Indira Nagar, Bengaluru"],
    ["Rohini, Delhi", "Rohini West, Delhi", "Sector 5, Rohini, Delhi"],
    ["Vasant Kunj, Delhi", "Vasant Vihar, Delhi"],
    ["Noida, Uttar Pradesh", "Greater Noida, Uttar Pradesh"],
    [
      "Sector 5, Noida",
      "Sector 5, Noida Extension",
      "सेक्टर 5, गुरुग्राम",
      "Sector 5， Gurugram",
      "SECTOR 5, GURUGRAM",
      "  Sector   5 ,  Gurugram  ",
      "<div>8 MINS</div><div>Sector 5, Gurugram</div>",
      "8 mins ⌄ Sector 5, Gurugram",
      "Sector 5, Noida, Unserviceable",
      "Select location",
      "",
    ],
    ["Sector 5, Noida Extension", "Sector 5, Noida"],
    ["Kothrud, Pune", "Kothrud, Pune Rural"],
    ["Sector 5, Mumbai", "Sector 5, Navi Mumbai"],
    ["Sector 5, Navi Mumbai", "Sector 5, Mumbai"],
    ["Panvel, Navi Mumbai", "New Panvel, Navi Mumbai"],
    ["New Panvel, Navi Mumbai", "Panvel, Navi Mumbai"],
    ["Town, Bengaluru", "Cooke Town, Bengaluru"],
    ["BTM Layout, Bengaluru", "BTM Layout 2nd Stage, Bengaluru"],
    ["Sarjapur, Bengaluru", "Sarjapur Road, Bengaluru"],
    ["Tilak Nagar, Delhi", "Tilak Nagar Metro, Delhi"],
    ["Rampur, Sitapur", "Rampura, Sitapur", "Sitapur, Rampur"],
    [
      "Sector 5, Gurugram",
      "Sector 55, Gurugram",
      "Sector 05, Gurugram",
      "Sector 5A, Gurugram",
      "Sector 5-A, Gurugram",
      "Sector-51, Gurgaon",
      "Sector 5 Gurugram 50",
      "Sector 5, Block 5, Gurugram",
      "Sector 5.5, Gurugram",
      "Sector 5+, 50, Gurugram",
      "Sector ५, Gurugram",
      "Sector ⁵, Gurugram",
      "Sector 5, Sector 6, Gurugram",
      "Sector 5, Gurugram, Sector 6",
      "<div>Home</div><div>Tower 5, Sector 5, Gurugram</div>",
      "<div>Work</div><div>Sector 5, Gurugram</div>",
      "Sector 5 & Sector 6, Gurugram",
      "Sector 5/6, Gurugram",
      "Sector 5; Noida, Gurugram",
      "Sector 5 → Noida, Gurugram",
      "Sector 5 - Gurugram, Noida",
      "Sector 5 Road, Sector 9, Gurugram",
      "Sector 5, Haryana",
      "Sector 5, India",
      "<div>8 mins</div><div>Sector 5</div>",
      "<div>Home</div><div>Sector 5</div>",
      "Sector 5, Gurugram, 400002",
      "Sector 5, Gurugram 400002",
      "Sector 5 ⌄ 400002",
      "Sector 5, 40000",
      "Sector 5, 4000011",
      "Sector 5, 400 001",
      "Sector 5, Gurugram 400 002",
      "Sector 5, Gurugram 40000",
      "Sector 6, Gurugram 400001",
      "Gurugram 400001",
      "400001",
      "Sector 5, Noida 400001",
      "Sector 5, Gurugram 400001, 400002",
      "Sector 5, Gurugram PIN 400002",
      "Sector 5, Gurugram, ४००००२",
      "<div>Sector 5</div><div>Faridabad</div>",
      "Sector 50, Gurugram",
      "Sector 15, Gurugram",
      "<div>Sector 5</div><div>Tower Road</div>",
      "Sector 5, Gurugram 999999",
      "Sector 5, Gurugram, Haryana 400001",
      "Gurugram, Sector 5, 400001",
      "400001, Sector 5, Gurugram",
      "Sector 400001 5, Gurugram",
    ],
    ["Sector 15, Gurugram", "Sector 15 Part 2, Gurugram", "Sector 5, Gurugram"],
    ["Sector 15 Part 1, Gurugram", "Sector 15 Part 2, Gurugram"],
    [
      "DLF Phase 1, Gurugram",
      "DLF Phase 11, Gurugram",
      "DLF Phase 2, Gurugram",
      "DLF Phase II, Gurugram",
    ],
    ["DLF Phase 11, Gurugram", "DLF Phase 1, Gurugram"],
    [
      "DLF Phase I, Gurugram",
      "DLF Phase II, Gurugram",
      "DLF Phase III, Gurugram",
    ],
    ["DLF Phase II, Gurugram", "DLF Phase I, Gurugram"],
    ["DLF, Gurugram", "DLF Phase 1, Gurugram"],
    ["Janakpuri Block A, Delhi", "Janakpuri Block B, Delhi"],
    ["Block A Janakpuri, Delhi", "Block A, Janakpuri, Delhi"],
    ["Block A, Delhi", "Block A, Janakpuri, Delhi"],
    ["A Block, Delhi", "C Block, Delhi", "AA Block, Delhi"],
    ["HSR Layout Sector 1, Bengaluru", "HSR Layout Sector 7, Bengaluru"],
    [
      "HSR Layout, Bengaluru",
      "HSR Layout Sector 7, Bengaluru",
      "Sector 7, HSR Layout, Bengaluru",
    ],
    ["Banashankari 1st Stage, Bengaluru", "Banashankari 3rd Stage, Bengaluru"],
    ["Banashankari Stage 2, Bengaluru", "Banashankari Stage 22, Bengaluru"],
    [
      "Jayanagar 4th Block, Bengaluru",
      "Jayanagar 4th T Block, Bengaluru",
      "Jayanagar 9th Block, Bengaluru",
    ],
    ["Koramangala 1st Block, Bengaluru", "Koramangala 1A Block, Bengaluru"],
    ["Koramangala, Bengaluru", "5th Block, Koramangala, Bengaluru"],
    ["Phase 1, Mohali", "Phase 10, Mohali"],
    ["Phase 3B1, Mohali", "Phase 3B2, Mohali"],
    ["Gomti Nagar, Lucknow", "Gomti Nagar 5, Lucknow"],
    ["Dadar, Mumbai", "Dadar, Navi Mumbai"],
    ["Gurgaon Village, Gurugram", "Gurugram Sector 5"],
    ["Sector 5, Gurgaon", "Sector 5, Faridabad"],
    ["Egmore, Madras", "Egmore, Madurai"],
    [
      "Bangalore Road, Mysuru",
      "Bangalore Road, Bengaluru",
      "Mysuru Road, Bengaluru",
      "Bengaluru Road, Mysuru",
    ],
    ["Yelahanka, Bangalore", "Yelahanka, Bangalore Rural"],
    ["Connaught Place, Delhi", "Connaught Place, Dehradun"],
    ["Karol Bagh, New Delhi", "Karol Bagh, Old Delhi"],
    ["Kalyan, Thane", "Kalyan, Mumbai"],
    ["Civil Lines, Allahabad", "Civil Lines, Aligarh"],
    ["New Delhi Railway Station, Delhi", "Delhi Railway Station, Delhi"],
    [
      "Delhi Railway Station, New Delhi",
      "New Delhi Railway Station, New Delhi",
    ],
    ["Dwarka, Delhi", "Sector 5, Dwarka, Delhi"],
    [
      "Gandhi Nagar, Delhi",
      "Gandhi Nagar Road, Delhi",
      "12 Gandhi Nagar Main Road, Shahdara, Delhi",
      "Gandhi Nagar, Delhi Road, Meerut",
    ],
    ["Rajpur, Dehradun", "Rajpur Road, Dehradun"],
    ["Lucknow, Uttar Pradesh", "Lucknow Road, Hardoi, Uttar Pradesh"],
    ["Mall Road, Shimla", "Mall Road, Manali"],
    ["Sohna, Gurugram", "Sohna Road, Gurugram"],
    ["Gurugram, Gurugram", "Gurugram"],
    [
      "Gurugram, Gurgaon",
      "Gurugram",
      "Gurgaon, Haryana",
      "Gurugram, Gurgaon 400001",
    ],
    [
      "New Delhi, Delhi",
      "Delhi",
      "New Delhi",
      "<div>Home</div><div>New Delhi</div>",
    ],
    ["Bengaluru, Bangalore", "Bangalore, Karnataka"],
    ["Delhi, New Delhi", "New Delhi, India"],
    ["Salem, Erode", "Erode, Salem"],
    ["Delhi", "Delhi"],
    ["Mumbai", "Dadar, Mumbai"],
    ["Noida", "Sector 5, Noida"],
    ["Delhi, India", "Delhi, India"],
    ["Pune, Maharashtra", "Pune, Maharashtra"],
    ["Kota, Rajasthan", "Kota, Chhattisgarh"],
    ["Kota, Bilaspur", "Kota, Rajasthan"],
    ["Aurangabad, Bihar", "Aurangabad, Maharashtra"],
    [
      "Sector 1, Bilaspur, Chhattisgarh",
      "Sector 1, Bilaspur, Himachal Pradesh",
    ],
    ["Civil Lines, Aurangabad, Bihar", "Civil Lines, Aurangabad, Maharashtra"],
    ["Ward 5, Hamirpur, Himachal Pradesh", "Ward 5, Hamirpur, Uttar Pradesh"],
    [
      "Station Road, Pratapgarh, Rajasthan",
      "Station Road, Pratapgarh, Uttar Pradesh",
    ],
    [
      "Main Bazar, Balrampur, Uttar Pradesh",
      "Main Bazar, Balrampur, Chhattisgarh",
    ],
    ["Gandhi Chowk, Bijapur, Karnataka", "Gandhi Chowk, Bijapur, Chhattisgarh"],
    [
      "Sector 5, Gurugram, Haryana",
      "Sector 5, Haryana",
      "Sector 5, Punjab, India",
      "Sector 5, Faridabad, Haryana",
      "Sector 5, Gurugram",
    ],
    [
      "Sector 5",
      "Sector 5",
      "Sector 5, Haryana, India",
      "Sector 50, 400001",
      "Sector 5, Noida, 400001",
      "Sector 5 ⌄ Noida",
    ],
    [
      "Sector 5, Haryana",
      "Sector 5, Haryana, India",
      "Sector 5, Haryana",
      "Sector 5, Faridabad, Haryana",
    ],
    ["Sector 5, NCR", "Sector 5, NCR"],
    ["Sector 5, Delhi NCR", "Sector 5, Delhi NCR"],
    ["Sector 5, India", "Sector 5, India", "Sector 5, Noida, India"],
    ["Gurugram, Haryana", "Gurugram, Haryana"],
    [", Gurugram", "Gurugram"],
    ["Sector 5,", "Sector 5"],
    [
      "Block A, Sector 5",
      "Block A, Sector 5",
      "<div>Block A</div><div>Sector 5</div>",
    ],
    [
      "Sector 5, Block A",
      "Sector 5, Block A",
      "<div>8 mins</div><div>Sector 5, Block A</div>",
    ],
    ["Sector 5, HR", "Sector 5, HR", "Sector 5, Faridabad, HR"],
    ["Sector 5, UP", "Sector 5, UP"],
    ["Sector 5, U.P.", "Sector 5, U.P."],
    ["Tower 3, Sector 5", "Tower 3, Sector 5"],
    ["Phase 1, Sector 5", "Phase 1, Sector 5, Haryana"],
    ["Gandhi Nagar, Main Road", "Gandhi Nagar, Main Road"],
    ["MG Road, Near Metro", "MG Road, Near Metro"],
    ["Sector 5, Haryana India", "Sector 5, Haryana India"],
    ["Sector 5, Home", "Sector 5, Home"],
    ["Sector 5, Bhārat", "Sector 5, Bhārat"],
    ["Sector 5, हरियाणा", "Sector 5, हरियाणा"],
    ["Civil Lines, North", "Civil Lines, North"],
    ["लाजपत नगर, नई दिल्ली", "लाजपत नगर, मुंबई"],
    ["सेक्टर 5, नोएडा", "सेक्टर 5, गुरुग्राम", "सेक्टर 50, नोएडा", "न्यू सेक्टर 5, नोएडा"],
    ["அண்ணா நகர், சென்னை", "அண்ணா நகர், மதுரை"],
    ["Málaga Nagar, Pune", "Malaga Nagar, Nagpur"],
    ["Kalā Nagar, Pune", "Kala Nagar, Pune"],
    ["काला नगर, पुणे", "कला नगर, पुणे"],
    ["New Ashok Nagar, Delhi", "Ashok Nagar, Delhi"],
    ["Sector 50, Gurugram", "Sector 5, Gurugram"],
    ["Gurugram", "Gurugram", "Far Road ⌄ Gurugram"],
    ["Sector 5, Gurugram, India", "Sector 5, Noida, India"],
    [
      "Sector 5, Delhi",
      "Sector 5, Rohini, New Delhi",
      "<div>Sector 5</div><div>Dwarka, New Delhi</div>",
      "<div>Home</div><div>Flat 2, Sector 5, R K Puram, New Delhi</div>",
    ],
    [
      "Sample Area, Sample City",
      "Sample Area, Far Town, Sample City",
      "Sample Area, Far Town 400001",
    ],
    ["Gurgaon Road, Delhi", "Gurugram Road, Delhi 400001"],
    ["Civil Lines, Pune, Mumbai", "Civil Lines, Pune, Mumbai"],
    [
      "Civil Lines, Pune",
      "Civil Lines, Maharashtra, Pune",
      "Civil Lines, Pune, Goa, Maharashtra",
      "Civil Lines, Pune, Delhi NCR",
    ],
  ];
  for (const [locality, ...headers] of mismatches)
    for (const header of headers)
      for (const situation of situations)
        assert.ok(
          !results(locality, header, situation).includes("synced"),
          `${locality} | ${header} | ${JSON.stringify(situation)}`,
        );
  // Nor with a street and a locality before them, on the same line or their own,
  // even when the PIN that fits the chosen place stands behind them.
  const street = "Block 3h, Krishna Nagar";
  const pinOf = (locality: string) =>
    (
      [
        [/delhi|दिल्ली/i, "110005"],
        [/mohali|ludhiana/i, "141001"],
        [/shimla|himachal/i, "171001"],
        [/jammu/i, "180001"],
        [
          /noida|ghaziabad|agra|sitapur|uttar pradesh|\bup\b|u\.p\.|नोएडा/i,
          "201301",
        ],
        [/lucknow|kanpur|allahabad/i, "226001"],
        [/dehradun/i, "248001"],
        [/rajasthan/i, "302001"],
        [/mumbai|pune|thane|maharashtra|पुणे/i, "400001"],
        [/indore/i, "452001"],
        [/bilaspur/i, "495001"],
        [/hyderabad/i, "500001"],
        [/bengaluru|bangalore|mysuru|karnataka/i, "560001"],
        [/chennai|madras|erode|சென்னை/i, "600001"],
        [/kolkata/i, "700001"],
        [/patna|bihar/i, "800001"],
      ] as const
    )
      // Gurugram, Haryana, and names without a city.
      .find(([place]) => place.test(locality))?.[1] ?? "122001";
  const confirmed = new Set<string>();
  for (const [locality, ...headers] of mismatches)
    for (const header of headers) {
      const own = /\d{6}/.test(header);
      const pin = own ? area.pin : pinOf(locality);
      const lines = `<div>${street}</div>${header.startsWith("<div>") ? header : `<div>${header}</div>`}`;
      const plain = header.startsWith("<div>") ? [] : [`${street}, ${header}`];
      for (const before of [lines, ...plain])
        for (const full of own
          ? [before]
          : [
              before,
              before === lines
                ? `${before}<div>${pin}</div>`
                : `${before}, ${pin}`,
            ])
          if (
            results(
              locality,
              full,
              { check: true, sheet: false },
              pin,
            ).includes("synced")
          )
            confirmed.add(
              `${locality} | ${header}${full === before ? "" : " + PIN"}`,
            );
    }
  // Only these: each names the chosen area with its city or state and that PIN.
  assert.deepEqual([...confirmed].sort(), [
    "Ashok Nagar, Delhi | <div>Mayur Vihar</div><div>Ashok Nagar, Delhi</div> + PIN",
    "Dwarka, Delhi | Sector 5, Dwarka, Delhi + PIN",
    "Gurugram, Haryana | Gurugram, Haryana + PIN",
    "HSR Layout, Bengaluru | Sector 7, HSR Layout, Bengaluru + PIN",
    "Koramangala, Bengaluru | 5th Block, Koramangala, Bengaluru + PIN",
    "Phase 1, Sector 5 | Phase 1, Sector 5, Haryana + PIN",
    "Pune, Maharashtra | Pune, Maharashtra + PIN",
    "Rohini, Delhi | Sector 5, Rohini, Delhi + PIN",
    "Sector 5 | Sector 5, Haryana, India + PIN",
    "Sector 5, Gurugram | <div>Home</div><div>Tower 5, Sector 5, Gurugram</div> + PIN",
    "Sector 5, Gurugram | <div>Work</div><div>Sector 5, Gurugram</div> + PIN",
    "Sector 5, Gurugram | Sector 5, Haryana + PIN",
    "Sector 5, Gurugram, Haryana | Sector 5, Gurugram + PIN",
    "Sector 5, Gurugram, Haryana | Sector 5, Haryana + PIN",
    "Sector 5, Haryana | Sector 5, Haryana + PIN",
    "Sector 5, Haryana | Sector 5, Haryana, India + PIN",
  ]);
  for (const [locality, header, pin] of [
    ["Sector 5, Puducherry", "Sector 5, Puducherry"],
    ["Sector 5, Gurugram", "Sector 5, Gurugram"],
    ["Sector 5, Gurgaon", "Sector 5, Gurugram"],
    ["MG Road, Bangalore", "MG Road, Bengaluru, Karnataka, India", "560001"],
    ["Karol Bagh, New Delhi", "Karol Bagh, Delhi"],
    ["Sector 5, Gurugram, Haryana", "Sector 5, Gurgaon", "122001"],
    [
      "Station Road, Pratapgarh",
      "Station Road, Pratapgarh, Uttar Pradesh",
      "230001",
    ],
    ["Sector 1, Bilaspur", "Sector 1, Bilaspur, Chhattisgarh", "495001"],
    ["Dadar, Mumbai", "<div>8 MINS</div><div>Dadar, Mumbai, Maharashtra</div>"],
    ["SECTOR-5, gurugram", "Sector 5 ⌄ Gurugram"],
    ["Block A, Sector 5", "Block A, Sector 5, 400001"],
    ["सेक्टर 5, नोएडा", "सेक्टर 5, नोएडा, 201301", "201301"],
    ["Sector 5, Gurugram", "<div>Sector 5</div><div>Gurgaon</div>"],
    ["Sector 5, Gurugram", "Sector 5, Gurugram, Haryana, India", "122001"],
    ["Sector 5, Gurugram", "Sector 5 ⌄ Gurugram, Haryana 122001", "122001"],
    ["Sector 5, Gurugram, Haryana", "Sector 5, Gurugram, Haryana", "122001"],
    [
      "Patel Nagar, New Delhi",
      "<div>8 MINS</div><div>Home</div><div>Patel Nagar, New Delhi</div>",
    ],
    ["Sector 5", "Sector 5, Haryana 122001", "122001"],
    ["Ashok Nagar, Delhi", "Ashok Nagar, Delhi"],
  ] as const)
    for (const situation of situations.filter((s) => s.hasPoint !== false))
      assert.ok(
        results(locality, header, situation, pin).includes("synced"),
        `${locality} | ${header} | ${JSON.stringify(situation)}`,
      );
});

test("Instamart's full address confirms the chosen area after its street, with the PIN", () => {
  const confirms = (locality: string, before: string, pin: string) =>
    instamart({ locality, before, pin, sheet: false, check: true }).includes(
      "synced",
    );
  const chosen = "Karol Bagh, Delhi";
  for (const [locality, header, pin] of [
    // The first is the header the live page showed.
    [
      chosen,
      "Block 3h, Krishna Nagar, Karol Bagh, Delhi, 110005, India",
      "110005",
    ],
    [chosen, "Block 3h, Karol Bagh, Delhi, 110005, India", "110005"],
    [
      chosen,
      "Flat 2, 14, Block 3h, Krishna Nagar, Karol Bagh, Delhi, 110005, India",
      "110005",
    ],
    [chosen, "Krishna Nagar, Karol Bagh, New Delhi, Delhi 110005", "110005"],
    ["Karol Bagh, New Delhi", "Block 3h, Karol Bagh, Delhi 110005", "110005"],
    [
      chosen,
      "<div>8 mins</div><div>Home</div><div>Block 3h, Karol Bagh, Delhi, 110005</div>",
      "110005",
    ],
    [
      "Jayanagar, Bengaluru",
      "12th Main, Jayanagar, Bangalore, Karnataka 560041, India",
      "560041",
    ],
    [
      "Jayanagar, Bengaluru",
      "12th Main, Jayanagar, Bengaluru 560041, Karnataka",
      "560041",
    ],
    ["Sector 5, Gurugram", "Tower 2, Sector 5, Haryana, 122001", "122001"],
    ["Rohini, Delhi", "Sector 5, Rohini, Delhi, 110085", "110085"],
  ] as const)
    assert.ok(confirms(locality, header, pin), `${locality} | ${header}`);

  const street = "Block 3h, Krishna Nagar";
  for (const [locality, header, pin] of [
    // No PIN, another one, two, or a number of another length.
    [chosen, `${street}, Karol Bagh, Delhi, India`, "110005"],
    [chosen, `${street}, Karol Bagh, Delhi, 110006, India`, "110005"],
    [chosen, `${street}, Karol Bagh, Delhi, 110005, 110006`, "110005"],
    [chosen, `${street} 110006, Karol Bagh, Delhi, 110005`, "110005"],
    [chosen, `${street} 110 006, Karol Bagh, Delhi, 110005`, "110005"],
    [chosen, `${street} ११०००६, Karol Bagh, Delhi, 110005`, "110005"],
    [chosen, `${street}, Karol Bagh, Delhi, 110005, 110005`, "110005"],
    [chosen, `${street}, Karol Bagh, Delhi, 1100055`, "110005"],
    [chosen, `${street}, Karol Bagh, Delhi, 11000`, "110005"],
    // The PIN belongs to another part.
    [chosen, `${street}, 110005, Karol Bagh, Delhi`, "110005"],
    [chosen, `${street} 110005, Karol Bagh, Delhi`, "110005"],
    // The area is only part of a longer name.
    [chosen, `${street}, Karol Bagh Road, Delhi, 110005`, "110005"],
    [chosen, `${street}, near Karol Bagh Metro, Delhi, 110005`, "110005"],
    [chosen, `Karol Bagh Road, ${street}, Delhi, 110005`, "110005"],
    [chosen, `${street}, Old Karol Bagh, Delhi, 110005`, "110005"],
    // Behind the area only its city, state, PIN and country may stand.
    ["Sector 17, Chandigarh", "Sector 17, Mohali, Chandigarh 160017", "160017"],
    [
      "Sector 17, Chandigarh",
      "House 4, Sector 17, Mohali, Chandigarh 160017",
      "160017",
    ],
    [chosen, `${street}, Karol Bagh, Block 4, Delhi, 110005`, "110005"],
    [chosen, "Karol Bagh, Block 3, Karol Bagh, Delhi, 110005", "110005"],
    [
      "Model Town, Karnal",
      "Model Town, Panipat, Model Town, Karnal 132001",
      "132001",
    ],
    [chosen, `${street}, Karol Bagh, Delhi, Haryana, 110005`, "110005"],
    [
      "Sector 5, Gurugram",
      "Tower 2, Sector 5, Gurugram, Punjab, 122001",
      "122001",
    ],
    // Nor the city, a state or the country before it.
    [chosen, "Delhi, Karol Bagh, 110005", "110005"],
    [chosen, "New Delhi, Karol Bagh, Delhi, 110005", "110005"],
    ["Model Town, Karnal", "Haryana, Model Town, Karnal 132001", "132001"],
    [
      "Model Town, Karnal",
      "Block 2, Punjab, Model Town, Karnal 132001",
      "132001",
    ],
    ["Model Town, Karnal", "Karnal, Model Town, Haryana 132001", "132001"],
    [chosen, "India, Karol Bagh, Delhi, 110005", "110005"],
    // The header is still loading, or the store says it can't deliver.
    ...["Location Unserviceable", "Detecting location...", "Loading"].flatMap(
      (text) =>
        [
          `${text}, Karol Bagh, Delhi, 110005`,
          `${text}, Block 3h, Karol Bagh, Delhi, 110005`,
          `Block 3h, ${text}, Karol Bagh, Delhi, 110005`,
          `<div>${text}</div><div>Block 3h, Karol Bagh, Delhi, 110005</div>`,
          `<div>${text}</div><div>Karol Bagh, Delhi, 110005</div>`,
        ].map((header) => [chosen, header, "110005"] as const),
    ),
    // Neither city nor state, or one that doesn't fit the PIN.
    [chosen, `${street}, Karol Bagh, 110005`, "110005"],
    ["Civil Lines, Delhi", "House 4, Civil Lines, Delhi, 122001", "122001"],
    ["Block A, Sector 5", "Tower 2, Block A, Sector 5, 122001", "122001"],
  ] as const)
    assert.ok(!confirms(locality, header, pin), `${locality} | ${header}`);
});

test("Instamart needs the PIN when the second part could be an address label", () => {
  for (const part of [
    "ABC",
    "U.T.",
    "N.C.T.",
    "D.N.H.",
    "D.N.H.D.D.",
    "J & K",
    "Haryana India",
    "Bhārat",
    "हरियाणा",
    "Ward 4",
    "Block A",
    "Sector A",
    "Phase I",
    "Stage II",
    "Pocket A",
    "Tower A",
    "Main Road",
    "Park Street",
    "Near Metro",
    "Home",
    "North",
    "South",
    "East",
    "West",
  ]) {
    const locality = `Civil Lines, ${part}`;
    const options = { locality, sheet: false, check: true };
    assert.ok(
      !instamart({ ...options, before: locality }).includes("synced"),
      part,
    );
    assert.ok(
      instamart({ ...options, before: "Civil Lines, 400001" }).includes(
        "synced",
      ),
      part,
    );
  }
});

test("Instamart leaves state spellings and address labels unconfirmed", () => {
  for (const [locality, pin] of [
    ["Civil Lines, Uttaranchal", "248001"],
    ["Gandhi Nagar, Tamilnadu", "600020"],
    ["Civil Lines, Chattisgarh", "492001"],
    ["Civil Lines, Chhatisgarh", "492001"],
    ["Main Bazar, Andaman and Nicobar", "744101"],
    ["Main Bazar, Jammu and Kashmir State", "180001"],
    ["Civil Lines, NCT of Delhi", "110054"],
    ["Main Road, Telengana", "500001"],
    ["Main Road, Maharastra", "411001"],
    ["Civil Lines, Uttrakhand", "248001"],
    ["Gandhi Nagar, Main Rd", "600020"],
    ["Gandhi Nagar, Opposite Metro", "600020"],
    ["Gandhi Nagar, Behind Temple", "600020"],
    ["Gandhi Nagar, First Floor", "600020"],
    ["Gandhi Nagar, Station Lane", "600020"],
    ["Gandhi Nagar, Main Market", "600020"],
    ["Gandhi Nagar, Bharath", "600020"],
  ] as const)
    assert.deepEqual(
      instamart({ locality, pin, before: locality, sheet: false, check: true }),
      ["unknown"],
      locality,
    );
});

test("Instamart accepts the chosen city repeated as its territory", () => {
  for (const [locality, before, pin] of [
    ["Karol Bagh, New Delhi", "Karol Bagh, New Delhi, Delhi 110005", "110005"],
    [
      "Sector 17, Chandigarh",
      "Sector 17, Chandigarh, Chandigarh 160017",
      "160017",
    ],
    [
      "White Town, Puducherry",
      "White Town, Puducherry, Puducherry 605001",
      "605001",
    ],
  ] as const)
    assert.deepEqual(
      instamart({ locality, pin, before, sheet: false, check: true }),
      ["synced"],
      before,
    );
});

test("Instamart leaves an all-zero PIN unconfirmed", () => {
  const pin = "0".repeat(6);
  assert.deepEqual(
    instamart({
      locality: "Sample Area",
      before: `Sample Area, ${pin}`,
      pin,
      sheet: false,
      check: true,
    }),
    ["unknown"],
  );
});

test("Instamart rejects a state that conflicts with the PIN or typed state", () => {
  for (const [locality, before, pin] of [
    [
      "Station Road, Pratapgarh",
      "Station Road, Pratapgarh, Rajasthan",
      "230001",
    ],
    ["Sector 1, Bilaspur", "Sector 1, Bilaspur, Himachal Pradesh", "495001"],
    [
      "Sector 1, Bilaspur, Chhattisgarh",
      "Sector 1, Bilaspur, Himachal Pradesh 495001",
      "495001",
    ],
    ["Civil Lines, Pune, Maharashtra", "Civil Lines, Pune, Goa", "400001"],
    [
      "Civil Lines, Pune, Maharashtra",
      "Civil Lines, Pune, Maharashtra",
      "560001",
    ],
    ["Civil Lines, Pune, Maharashtra", "Civil Lines, Pune 560001", "560001"],
    ["Civil Lines, Pune", "Civil Lines, Pune, Maharashtra", "999999"],
    ["Civil Lines, Pune", "Civil Lines, Pune, Maharashtra", ""],
    ["Civil Lines, Pune", "Civil Lines, Pune, Maharashtra", "40"],
    ["Civil Lines, Pune", "Civil Lines, Pune, Delhi", "110001"],
  ] as const)
    assert.deepEqual(
      instamart({ locality, before, pin, sheet: false, check: true }),
      ["unknown"],
      before,
    );
});

test("each Instamart state accepts its PIN prefixes and rejects another state's PIN", () => {
  const pins: Record<string, string> = {
    Delhi: "110001",
    Haryana: "122001 134001",
    Punjab: "141001 151001 160055",
    Chandigarh: "160017",
    "Himachal Pradesh": "171001",
    "Jammu and Kashmir": "180001 190001",
    Ladakh: "194101",
    "Uttar Pradesh":
      "201301 211001 226001 230001 243001 250001 261001 271001 282001",
    Uttarakhand: "248001 263001",
    Rajasthan: "302001 313001 324001 334001 342001",
    Gujarat: "360001 370001 380001 390001",
    "Dadra and Nagar Haveli and Daman and Diu": "362520 396210",
    "Dadra & Nagar Haveli": "396230",
    "Daman and Diu": "362520 396210",
    Maharashtra: "400001 411001 421001 431001 440001",
    Goa: "403001",
    "Madhya Pradesh": "452001 462001 474001 482001",
    Chhattisgarh: "492001",
    Telangana: "500001",
    "Andhra Pradesh": "515001 520001 530001",
    Karnataka: "560001 570001 580001 590001",
    "Tamil Nadu": "600001 614001 620001 632001 641001",
    Puducherry: "533464 605001 673310",
    Kerala: "670001 682001 695001",
    Lakshadweep: "682555",
    "West Bengal": "700001 711101 721101 734001 741101",
    Sikkim: "737101",
    "Andaman and Nicobar Islands": "744101",
    Odisha: "751001 760001 770001",
    Orissa: "751001",
    Assam: "781001",
    Meghalaya: "781131 793001",
    "Arunachal Pradesh": "791111",
    Manipur: "795001",
    Mizoram: "796001",
    Nagaland: "797001",
    Tripura: "799001",
    Bihar: "800001 812001 823001 842001 854301",
    Jharkhand: "814101 826001 834001",
  };
  for (const [state, examples] of Object.entries(pins)) {
    const before = `Sample Area, Sample City, ${state}`;
    // These names can also be cities. They must already be in the chosen place.
    const locality = ["Delhi", "Chandigarh", "Puducherry"].includes(state)
      ? before
      : "Sample Area, Sample City";
    const confirms = (pin: string) =>
      instamart({ locality, before, pin, sheet: false, check: true }).includes(
        "synced",
      );
    for (const pin of examples.split(" "))
      assert.ok(confirms(pin), `${state} ${pin}`);
    assert.ok(!confirms(state === "Delhi" ? "560001" : "110001"), state);
  }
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
    assert.deepEqual(instamart(options), ["open", "share", "unknown"], header);
    // Done never presses.
    assert.deepEqual(
      instamart({ ...options, check: true }),
      ["unknown"],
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
    ["share", "unknown"],
  );
});

test("Instamart's place waits up to a minute for a page that shows nothing of it yet", () => {
  const chosen = `${area.locality} ⌄ Sample City`;
  const slow = { sheet: false, before: chosen } as const;
  // 300 ms a step: after 3 s the app is told to wait along.
  assert.deepEqual(instamart({ ...slow, late: 5 }), ["synced"]);
  assert.deepEqual(instamart({ ...slow, late: 190 }), ["waiting", "synced"]);
  // The header that came late is judged as any other.
  assert.deepEqual(
    instamart({ ...slow, before: "Tower Road ⌄ Sample City", late: 100 }),
    ["waiting", "open", "share", "manual"],
  );
  // It never came: that is the page's fault, not something for the user to finish.
  assert.deepEqual(instamart({ ...slow, late: 1_000 }), [
    "waiting",
    "no-header",
  ]);
  // What is there is judged as before, without the long wait.
  for (const extra of [
    "<p>Milk ₹30</p>",
    "<p>Select your location</p>",
    "<p>Log in</p>",
  ])
    assert.deepEqual(instamart({ ...slow, late: 1_000, extra }), ["manual"]);
  for (const [extra, answer] of [
    ["<p>Log in to continue</p>", "login"],
    ["<p>Access denied</p>", "blocked"],
    ["<p>Verify you are human</p>", "captcha"],
  ])
    assert.deepEqual(instamart({ ...slow, late: 1_000, extra: extra ?? "" }), [
      answer,
    ]);
});

test("a header that renders late is never taken for a new area", () => {
  const old = "Other Area ⌄ Sample City";
  const chosen = `${area.locality} ⌄ Sample City`;
  // In time for the press: the old area is read, and it has not changed.
  assert.deepEqual(instamart({ before: old, late: 3 }), ["share", "manual"]);
  assert.deepEqual(instamart({ before: chosen, late: 3 }), ["share", "synced"]);
  // Too late for the press: only the chosen area's name is accepted.
  assert.deepEqual(instamart({ before: "", after: old }), ["share", "manual"]);
  assert.deepEqual(instamart({ before: "", after: chosen }), [
    "share",
    "synced",
  ]);
  // Done after an unread press, and after a person's own tap on an unread header.
  assert.deepEqual(
    instamart({ check: true, sheet: false, before: old, reloaded: "0" }),
    ["manual"],
  );
  assert.deepEqual(
    instamart({ check: true, sheet: false, before: chosen, reloaded: "0" }),
    ["synced"],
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
  assert.deepEqual(
    instamart({ sheet: false, before: "", extra: `${role}₹30` }),
    ["manual"],
  );
  const cart = '<button type="button" id="extra">Cart Sample City</button>';
  assert.deepEqual(
    instamart({ sheet: false, before: "", extra: `${cart}₹30` }),
    ["manual"],
  );
  assert.deepEqual(
    instamart({
      sheet: false,
      before: `${area.locality} ⌄ Sample City`,
      extra: cart,
    }),
    ["synced"],
  );
});

// The markup is constructed from what was seen live on Blinkit's home page, not saved from it.
test("Blinkit's header without an area or PIN reads as not confirmed, so its price cannot be lowest", () => {
  assert.deepEqual(run("blinkit", "select-location"), [
    "thriftto-location:test:unknown",
  ]);
  const now = new Date();
  const quote = (provider: Provider, priceInr: string) => ({
    id: provider,
    provider,
    productId: "1",
    productUrl: "https://example.org",
    storeId: "web",
    sku: "milk",
    label: "Milk",
    variant: "Toned",
    pack: "500 ml",
    priceInr,
    available: true,
    observedAt: now.toISOString(),
    needsSkuMapping: true as const,
  });
  const items = [quote("blinkit", "20"), quote("zepto", "30")];
  const pack = { pack: "500 ml", items };
  assert.equal(lowest(pack, now, ["blinkit"])?.item.provider, "zepto");
});

const nowHome = "https://www.amazon.in/tez/browse/home";
/** One run of the location script, on Amazon unless told: what it says, and what it taps. */
function onAmazon(
  html: string,
  {
    url = "https://www.amazon.in/",
    /** Where the page really is, if Amazon changed its address. */
    at = url,
    script = locationScript,
    later = "",
    check = false,
    readAgain = false,
    done = false,
    own = false,
    onTap,
    provider = "amazon-now",
    asks = true,
    places,
    link = '<a id="GLUXMobilePostalCodeLink">Enter a pincode</a>',
  }: Partial<{
    url: string;
    at: string;
    script: string;
    later: string;
    check: boolean;
    readAgain: boolean;
    done: boolean;
    own: boolean;
    /** What the page does when its control with this id is tapped. */
    onTap: (id: string, document: Document) => void;
    provider: Provider;
    /** Off: the user went to amazon.in by a link of the page. */
    asks: boolean;
    /** Takes the headers it hands over. */
    places: string[];
    link: string;
  }> = {},
) {
  const { document, window: dom } = parseHTML(
    `<html><body>${html}${link}</body></html>`,
  );
  const posted: string[] = [];
  const tapped: string[] = [];
  let front: Element;
  Object.assign(dom.HTMLElement.prototype, {
    getBoundingClientRect(this: Element) {
      front = this;
      return { width: 30, height: 30, left: 0, top: 0 };
    },
  });
  Object.defineProperty(dom.HTMLElement.prototype, "innerText", {
    configurable: true,
    get(this: Element) {
      return this.textContent;
    },
  });
  Object.assign(document, { elementFromPoint: () => front });
  document.addEventListener("click", (event) => {
    const { id } = event.target as Element;
    tapped.push(id);
    onTap?.(id, document);
  });
  // Pages share one prototype, and an earlier test may have replaced its click.
  dom.HTMLElement.prototype.click = function (this: Element) {
    this.dispatchEvent(new dom.Event("click", { bubbles: true }));
  };
  const window = {
    // The header it hands over is for the user's eyes, and has its own tests.
    ReactNativeWebView: { postMessage: answers(posted, places) },
  };
  let waits = 0;
  runInNewContext(script, {
    window,
    top: window,
    document,
    location: { href: at, pathname: new URL(at).pathname },
    target: {
      provider,
      ...area,
      url,
      token: "test",
      check,
      waits: readAgain,
      ...(done && { done }),
      ...(own && { own }),
      ...(asks && new URL(url).pathname === "/" && { askAccount: true }),
    },
    Event: dom.Event,
    HTMLInputElement: dom.HTMLInputElement,
    setTimeout: (fn: () => void) => {
      if (++waits === 5) document.body.insertAdjacentHTML("afterbegin", later);
      fn();
    },
  });
  Reflect.deleteProperty(dom.HTMLElement.prototype, "innerText");
  const said = posted.map((text) =>
    text.replace("thriftto-location:test:", ""),
  );
  return { said, last: said.at(-1), tapped };
}

const account = (text: string) => `<a id="nav-link-accountList">${text}</a>`;
const signIn = account("Hello, sign in Account & Lists");

test("amazon.in is touched only after its account control says who is there", () => {
  const link = "GLUXMobilePostalCodeLink";
  for (const known of [
    onAmazon(signIn),
    // A control that comes late.
    onAmazon("", { later: signIn }),
  ])
    assert.deepEqual([...new Set(known.tapped)], [link], known.said.join());
  for (const [page, word] of [
    ["", "unclear"],
    [account("Zorblax"), "unclear"],
    [
      `${account("Hello, Zorblax")}<a id="nav-button-avatar">Sign in</a>`,
      "unclear",
    ],
    // A sign-in button elsewhere on the page is not the account control.
    ["<button>Sign in</button>", "unclear"],
    // A check page is read before the account.
    [`${signIn}<input id="captchacharacters">`, "captcha"],
  ] as const) {
    const run = onAmazon(page);
    assert.equal(run.last, word, page);
    assert.deepEqual(run.tapped, [], page);
  }
});

test("the name on Amazon's account control is in no message", () => {
  const named = `<header><nav>${account("Hello, Zorblax")}<span id="nav-greeting-location">Deliver to Zorblax - Sample City</span><a id="nav-logobar-greeting">Zorblax ›</a></nav></header>`;
  for (const url of ["https://www.amazon.in/", nowHome])
    for (const script of [locationScript, locationDebugScript]) {
      const { said } = onAmazon(named, { url, script });
      assert.doesNotMatch(said.join(" "), /zorblax/i);
      assert.ok(said.length);
    }
});

test("Now's home with no place control goes to amazon.in, whoever is there", () => {
  for (const who of ["", signIn, account("Hello, Zorblax")])
    assert.equal(onAmazon(who, { url: nowHome }).last, "no-control", who);
  // Read once more after amazon.in, or after a restart, it stays.
  assert.equal(
    onAmazon(account("Zorblax ›"), {
      url: nowHome,
      check: true,
      readAgain: true,
    }).last,
    "unknown",
  );
});

test("Now's home with a place control that leads nowhere goes on to amazon.in too", () => {
  const block = (text: string) => `<div id="glow-ingress-block">${text}</div>`;
  const sheet = '<div role="dialog">Sign in to see your addresses</div>';
  const nowhere = [
    block("Delivery to somewhere"),
    "<button>Select location</button>",
    // Another PIN stays on the header.
    block("Delivering to 560001"),
    // The control's sheet offers nothing to set a place with.
    `${block("Delivery to somewhere")}${sheet}`,
  ];
  for (const page of nowhere) {
    assert.equal(onAmazon(page, { url: nowHome }).last, "no-control", page);
    // An account's address is its owner's to choose, on this page.
    const signed = `${account("Hello, Zorblax")}${page}`;
    const { last, tapped } = onAmazon(signed, { url: nowHome });
    assert.match(last ?? "", /^(?:manual|unknown)$/, signed);
    assert.deepEqual(tapped, [], signed);
  }
  // amazon.in's PIN link leading nowhere asks for the address, never for a sign-in.
  assert.equal(onAmazon(signIn).last, "unknown");
});

test("Now's home listing a user's own addresses stays theirs to use, and none of them is pressed", () => {
  const header =
    '<div data-testid="delivery-address">Deliver to Zorblax - Sample City 560001</div>';
  // Also one that names our area and PIN.
  for (const own of [
    "Zorblax, 1 Sample Road, Sample City 560001",
    `Zorblax, 1 Sample Road, ${area.locality}, Sample City ${area.pin}`,
  ])
    for (const rows of [
      `<ul><li>${own}</li><li>Add a new address</li></ul>`,
      `<button>${own}</button><button>Add a new address</button>`,
      `<label><input type="radio" name="address">${own}</label>`,
      `<div data-testid="saved-address">${own}</div>`,
    ]) {
      const { last, tapped } = onAmazon(
        `${account("Zorblax ›")}${header}<div role="dialog"><h2>Choose your location</h2>${rows}</div>`,
        { url: nowHome },
      );
      assert.deepEqual(tapped, [], rows);
      assert.equal(last, "manual", rows);
    }
});

/** amazon.in's window as it opens for a user: saved addresses, the PIN link, then the field with the PIN before in it. */
function amazonWindow(who: string, more = {}, applies = area.pin) {
  const own = `Zorblax, 1 Quibble Street, ${area.locality}, Sample City ${area.pin}`;
  return onAmazon(
    `<header>${who}<div id="glow-ingress-block">Deliver to Sample City 110001</div></header>
    <div id="core" role="dialog" hidden><div id="GLUXAddressList"><div id="GLUXAddressBlock-0" data-address-id="a" role="button">${own}</div></div>
    <p id="GLUXMobilePostalCodeLink"><a id="pin-link" href="javascript:void(0)">Enter an Indian pincode</a></p>
    <button id="gps">Use my current location</button><button id="new">Add address</button>
    <div id="GLUXZipUpdate" hidden><input type="text" id="GLUXZipUpdateInput" value="110001"><input type="submit" id="apply" value="Apply"></div></div>`,
    {
      link: "",
      ...more,
      onTap: (id: string, document: Document) => {
        const at = (id: string) => document.getElementById(id);
        if (id === "glow-ingress-block") at("core")?.removeAttribute("hidden");
        if (id === "pin-link") {
          at("GLUXMobilePostalCodeLink")?.setAttribute("hidden", "");
          at("GLUXZipUpdate")?.removeAttribute("hidden");
        }
        if (id !== "apply") return;
        const field = at("GLUXZipUpdateInput") as HTMLInputElement;
        assert.equal(field.value, area.pin, "Apply only with exactly our PIN");
        at("core")?.setAttribute("hidden", "");
        const header = at("glow-ingress-block");
        if (header) header.textContent = `Deliver to Sample City ${applies}`;
      },
    },
  );
}
test("for a guest on amazon.in only the PIN link, the PIN and Apply are used, and the header has to show it", () => {
  const steps = ["glow-ingress-block", "pin-link", "apply"];
  const set = amazonWindow(signIn);
  assert.deepEqual([set.tapped, set.last], [steps, "synced"]);
  assert.doesNotMatch(set.said.join(), /zorblax|quibble/i);
  // Amazon keeps a PIN of its own.
  const kept = amazonWindow(signIn, {}, "110001");
  assert.notEqual(kept.last, "synced");
  assert.ok(kept.tapped.every((id) => steps.includes(id)));
  for (const [who, session] of [
    [account("Zorblax ›"), "session:signed-in"],
    [signIn, "session:guest"],
  ] as const) {
    const { said } = amazonWindow(who);
    assert.equal(said.at(-2), session);
    // Told before anything is pressed, as a window may hide the account control later.
    assert.deepEqual(said.slice(0, 2), [session, session]);
  }
});
test("a signed-in user gets no press from thriftto, on amazon.in or on Now's home: the PIN is theirs to set", () => {
  const block = (pin: string) =>
    `<div id="glow-ingress-block">Deliver to Sample City ${pin}</div>`;
  for (const who of [account("Hello, Zorblax"), account("Zorblax ›")]) {
    // Another PIN stands there. Also where the user went by a link of the page.
    for (const asks of [true, false]) {
      const { tapped, last, said } = amazonWindow(who, { asks });
      assert.deepEqual([tapped, last], [[], "manual"], `${who} ${asks}`);
      assert.doesNotMatch(said.join(), /zorblax|quibble/i);
    }
    // Ours is only read, and a page with none names no place.
    const right = onAmazon(`${who}${block(area.pin)}`);
    assert.deepEqual([right.tapped, right.last], [[], "synced"], who);
    // Also where the account line comes late.
    for (const none of [onAmazon(who), onAmazon("", { later: who })])
      assert.deepEqual([none.tapped, none.last], [[], "unknown"], who);
    for (const page of [
      block("110001"),
      "<button>Select location</button>",
      '<div id="glow-ingress-block">Delivery to somewhere</div>',
    ]) {
      // Now's home has the control for an account's address, so its owner stays there.
      const home = onAmazon(`${who}${page}`, { url: nowHome });
      const state = page.includes("110001") ? "manual" : "unknown";
      assert.deepEqual([home.tapped, home.last], [[], state], page);
    }
  }
});
test("beside a name another sign-in on amazon.in makes nobody a guest, asked for or not", () => {
  const page = `${account("Hello, Zorblax")}<a id="nav-button-avatar">Sign in</a>`;
  for (const asks of [true, false])
    assert.ok(
      !onAmazon(page, { asks, check: true }).said.includes("session:guest"),
      `${asks}`,
    );
});
test("after a signed-in user's own choice nothing is pressed on amazon.in, and Done takes it", () => {
  for (const more of [{ check: true, done: true }, { own: true }]) {
    const places: string[] = [];
    const { tapped, last } = amazonWindow(account("Zorblax ›"), {
      ...more,
      places,
    });
    assert.deepEqual([tapped, last], [[], "signed-in"]);
    // amazon.in's header isn't Now's.
    assert.deepEqual(places, []);
  }
  // A guest has no address of their own there.
  assert.equal(amazonWindow(signIn, { own: true }).last, "synced");
});

test("a numbered area in a guest's sheet at Now's home still sends the hidden set-up on to amazon.in", () => {
  for (const area of [
    "DLF Phase 5, Gurugram 122002",
    "Sector 43, Gurugram, Haryana 122002",
  ]) {
    const { last, tapped } = onAmazon(
      `<div data-testid="delivery-address">Deliver to Gurugram 122002</div><div role="dialog"><button>${area}</button></div>`,
      { url: nowHome },
    );
    assert.deepEqual(tapped, [], area);
    assert.equal(last, "no-control", area);
  }
});

test("Now's home offering a guest a sign-in for saved addresses still sends the app on", () => {
  const offer = "<div>Log in to see your saved addresses</div>";
  assert.equal(onAmazon(offer, { url: nowHome }).last, "no-control");
});

test("on Now's home no saved address and nothing that agrees to something is pressed, for a guest neither", () => {
  const own = "Sample Area, Sample City 400001";
  const cue = "<p>Log in to see your saved addresses</p>";
  const sheet = (row: string) =>
    `<div role="dialog" data-testid="address-bottom-sheet">${row}</div>`;
  const shapes = {
    button: (words: string) => `<button id="row">${words}</button>`,
    "button on a sheet": (words: string) =>
      sheet(`<div role="button" id="row">${words}</div>`),
    row: (words: string) => sheet(`<div role="option" id="row">${words}</div>`),
    address: (words: string) =>
      sheet(`<div data-testid="saved-address" id="row">${words}</div>`),
  };
  for (const [name, shape] of Object.entries(shapes))
    for (const before of ["", cue]) {
      const tapped = (words: string) =>
        onAmazon(before + shape(words), { url: nowHome }).tapped;
      for (const words of [
        "Allow",
        "Continue",
        "I accept the terms",
        `Use ${own} and accept terms`,
        `Allow ${own}`,
        `Continue with ${own}`,
      ])
        assert.deepEqual(tapped(words), [], `${name}: ${words}`);
      // Nor is the user's own address, though it names our area and PIN.
      assert.deepEqual(tapped(own), [], name);
    }
});

test("amazon.in's PIN link and Apply are pressed only while they say so themselves", () => {
  const press = (link: string, apply: string) => {
    const { document } = parseHTML(
      `<html><body><p id="GLUXMobilePostalCodeLink"><a id="link">${link}</a></p><div id="GLUXZipUpdate"><input type="submit" id="apply" ${apply}><span id="says">Accept terms</span></div></body></html>`,
    );
    return ["#link", "#apply"].map((id) => {
      const control = document.querySelector(id);
      assert.ok(control);
      return amazonKnows(control, "https://www.amazon.in/");
    });
  };
  assert.deepEqual(press("Enter a pincode", 'value="Apply"'), [true, true]);
  assert.deepEqual(press("Update location", 'aria-label="Submit"'), [
    true,
    true,
  ]);
  for (const [link, apply] of [
    ["Accept terms", 'value="Accept terms"'],
    ["Place order", 'value="Place order"'],
    ["Open app", 'value="Open app"'],
    ["Sign in to see your addresses", 'value="Sign in"'],
    ["Enter a pincode and accept terms", 'aria-labelledby="says"'],
    ["", ""],
  ] as const) {
    assert.deepEqual(press(link, apply), [false, false], link);
    // The step itself leaves such a link alone, too.
    assert.deepEqual(
      onAmazon(signIn, {
        link: `<a id="GLUXMobilePostalCodeLink">${link}</a>`,
      }).tapped,
      [],
      link,
    );
  }
});

test("what Amazon adds behind its place pages' address changes nothing, and another page is none", () => {
  const front = "https://www.amazon.in/";
  const row =
    '<div role="dialog"><div data-testid="saved-address" id="row">Sample Area, Sample City 400001</div></div>';
  for (const [page, html, tapped, last] of [
    [front, signIn, "GLUXMobilePostalCodeLink", undefined],
    [nowHome, row, undefined, "no-control"],
    [nowHome, "", undefined, "no-control"],
  ] as const) {
    const plain = onAmazon(html, { url: page });
    if (tapped) assert.ok(plain.tapped.includes(tapped), page);
    if (last) assert.equal(plain.last, last);
    // The app knew the new address, or the page changed it after that.
    for (const more of ["?ref_=x", "#x", "?ref_=x#y"])
      for (const url of [page, page + more])
        assert.deepEqual(
          onAmazon(html, { url, at: page + more }),
          plain,
          `${url} ${more}`,
        );
    for (const other of [
      `${front}gp/cart/view.html?ref_=x`,
      `${front}tez/browse/search?ref_=x`,
      `${nowHome}/more?ref_=x`,
      `${page}#/login`,
      `${page}?ref_=x#!/login`,
      "https://amazon.in/?ref_=x",
      "https://www.amazon.in.example.com/?ref_=x",
      page === front ? `${nowHome}?ref_=x` : `${front}?ref_=x`,
    ]) {
      const moved = onAmazon(html, { url: page, at: other });
      assert.deepEqual([moved.tapped, moved.said], [[], []], other);
    }
    assert.deepEqual(
      onAmazon(html, { url: `${front}gp/cart/view.html?ref_=x` }).tapped,
      [],
    );
  }
});

test("at Amazon only a control with known marks is pressed", () => {
  const { document } = parseHTML(`<html><body>
    <a id="other" href="/x">Deliver to 400001</a>
    <button id="wordy">Deliver to Sample City 400001</button>
    <button id="add">Add address</button>
    <button id="opener">Select location</button>
    <button id="wrap"><span id="glow-ingress-block">Deliver to 400001</span></button>
    <div id="block"><div data-testid="delivery-address" id="place">400001</div></div>
    <p id="GLUXMobilePostalCodeLink"><a id="pin">Enter a pincode</a></p>
    <div id="GLUXZipUpdate"><input type="submit" aria-labelledby="says" id="apply"><span id="says">Apply</span><button id="more">Apply</button></div>
    <div role="dialog"><button id="confirm">Deliver here</button><button id="order">Place order</button></div>
    <div data-testid="saved-address" id="saved">Sample Area 400001</div>
  </body></html>`);
  const known = (href: string) =>
    [...document.querySelectorAll("[id]")]
      .filter((el) => amazonKnows(el, href))
      .map((el) => el.id);
  const opens = ["opener", "wrap", "glow-ingress-block", "place"];
  assert.deepEqual(known("https://www.amazon.in/"), [
    ...opens,
    "GLUXMobilePostalCodeLink",
    "pin",
    "apply",
  ]);
  assert.deepEqual(known(nowHome), opens);
  for (const href of [
    "https://www.amazon.in/tez/browse/search",
    "https://www.amazon.in/gp/cart/view.html",
    "https://example.com/",
  ])
    assert.deepEqual(known(href), [], href);
});

test("only Now's home sends the app on: amazon.in without a PIN link never answers no-control", () => {
  const { last, tapped } = onAmazon(signIn, { link: "" });
  assert.equal(last, "unknown");
  assert.deepEqual(tapped, []);
});

test("a check run on Now's home waits for a PIN that its place control shows late", () => {
  const run = onAmazon(`${signIn}<button>Select location</button>`, {
    url: nowHome,
    check: true,
    later: `${signIn}<div id="glow-ingress-block">Delivering to ${area.pin}</div>`,
  });
  assert.equal(run.last, "synced");
  assert.deepEqual(run.tapped, []);
});

test("a Continue shopping check is left alone: no tap, and Amazon Now goes no further", () => {
  const check =
    '<form action="/errors/validateCaptcha"><button id="go">Continue shopping</button></form>';
  for (const url of ["https://www.amazon.in/", nowHome])
    for (const page of [check, `${signIn}${check}`]) {
      const { last, tapped } = onAmazon(page, { url });
      assert.equal(last, "captcha", `${url} ${page}`);
      assert.deepEqual(tapped, []);
    }
  // The words alone are not the check.
  const offer = "<button>Continue shopping</button>";
  assert.equal(onAmazon(offer, { url: nowHome }).last, "no-control");
});

test("after a reload of amazon.in the account is still read first", () => {
  const header = `<div id="glow-ingress-block">Delivering to ${area.pin}</div>`;
  const reloaded = (who: string) =>
    onAmazon(`${account(who)}${header}`, { check: true });
  for (const who of ["Hello, sign in", "Hello, Zorblax", "Zorblax ›"]) {
    const { last, tapped } = reloaded(who);
    assert.deepEqual([last, tapped], ["synced", []], who);
  }
  assert.equal(reloaded("Zorblax").last, "unclear");
});

test("a name on the account control beside another Sign in is unclear, not a guest", () => {
  const second = '<a id="nav-button-avatar">Sign in</a>';
  for (const text of ["Zorblax ›", "नमस्ते, ज़ोरब्लैक्स"]) {
    const run = onAmazon(`${account(text)}${second}`);
    assert.equal(run.last, "unclear", text);
    assert.deepEqual(run.tapped, [], text);
  }
  // Plain account words, or an icon alone, say nothing about who is there.
  for (const text of ["Your Account", "Account & Lists", "<img>"])
    assert.ok(
      onAmazon(`${account(text)}${second}`).tapped.includes(
        "GLUXMobilePostalCodeLink",
      ),
      text,
    );
});

test("the development trace carries nothing of the store's page", () => {
  const secret = "Hi, Zorblax 42 Quibble Street 560001";
  const sheet = `<div role="dialog" class="zorblax-sheet" data-testid="zorblax-picker" aria-label="${secret}">
    <input class="quibble" placeholder="${secret}" aria-label="${secret}" name="zorblax">
    <div data-testid="saved-address" class="zorblax-row" role="option">${secret}</div>
    <button class="zorblax-go" aria-label="${secret}">${secret}</button>
    <zorblax-quibble role="zorblax" data-testid="quibble">${secret}</zorblax-quibble></div>`;
  const page = (provider: Provider, open: boolean) =>
    `${account("Hi, Zorblax")}${signIn}<header class="zorblax"><div ${headers[provider]}>Deliver to ${secret}</div><button aria-label="${secret}">${secret}</button></header>${open ? sheet : ""}`;
  const runs = PROVIDERS.flatMap((provider) =>
    [false, true].map((open) => ({
      provider,
      url: setupPage(provider, "address").uri,
      html: page(provider, open),
      check: false,
    })),
  );
  for (const open of [false, true])
    for (const html of [
      page("amazon-now", open),
      // A guest, and an account that stays unclear.
      page("amazon-now", open).replace(account("Hi, Zorblax"), ""),
    ])
      runs.push({
        provider: "amazon-now",
        url: "https://www.amazon.in/",
        html,
        check: true,
      });
  const traced = runs.flatMap(({ html, ...options }) => {
    const { said } = onAmazon(html, {
      ...options,
      script: locationDebugScript,
    });
    assert.doesNotMatch(said.join("\n"), /zorblax|quibble|560001|\b42\b/i);
    return said.filter((line) => line.startsWith("trace:"));
  });
  assert.ok(traced.length >= runs.length);
  for (const line of traced)
    for (const [key, value] of Object.entries(JSON.parse(line.slice(6))))
      if (key === "step") assert.match(String(value), /^[a-z-]+$/);
      else assert.ok(["boolean", "number"].includes(typeof value), key);
});

test("the trace log takes only fixed words, yes or no and counts", (t) => {
  const log = t.mock.method(console, "log", () => {});
  const dev = globalThis as { __DEV__?: boolean };
  dev.__DEV__ = true;
  t.after(() => delete dev.__DEV__);
  const node = [{ button: "Zorblax", className: "zorblax", aria: "Zorblax" }];
  logLocationTrace(
    "amazon-now",
    JSON.stringify({
      step: "inspect",
      suggestions: 2,
      header: node,
      pickerNodes: node,
      more: "Zorblax",
    }),
  );
  assert.equal(log.mock.callCount(), 1);
  assert.doesNotMatch(String(log.mock.calls[0]?.arguments[0]), /zorblax/i);
  // How Amazon Now's place step can end.
  for (const step of ["no-control", "signed-in", "unclear"]) {
    logLocationTrace("amazon-now", JSON.stringify({ step }));
    assert.match(
      String(log.mock.calls.at(-1)?.arguments[0]),
      new RegExp(`"step":"${step}"`),
    );
  }
});

test("the place step reads a check or a refusal before sign-in and place", () => {
  for (const provider of ["zepto", "jiomart"] as const)
    for (const [mode, state] of [
      ["robot", "captcha"],
      ["robot-frame", "captcha"],
      ["denied", "blocked"],
    ] as const)
      assert.deepEqual(
        run(provider, mode),
        [`thriftto-location:test:${state}`],
        `${provider} ${mode}`,
      );
});

test("words about the phone or the roads don't stop the place step", () => {
  for (const provider of ["zepto", "jiomart"] as const)
    for (const mode of ["denied-priced", "gps-denied", "traffic"])
      assert.deepEqual(
        run(provider, mode),
        run(provider),
        `${provider} ${mode}`,
      );
});

test("only the plain phrase about the phone is let pass; a heading stays a refusal", () => {
  for (const mode of ["permission-denied", "dash-denied"])
    assert.deepEqual(
      run("zepto", mode),
      ["thriftto-location:test:blocked"],
      mode,
    );
});

test("an account page reads a check before it reads who is signed in", () => {
  const posts: string[] = [];
  const { document } = parseHTML(
    "<html><body><p>Verify you are human</p><header><button>Login</button></header></body></html>",
  );
  Object.defineProperty(document.body, "innerText", {
    get: () => document.body.textContent,
  });
  const window = {
    ReactNativeWebView: { postMessage: (data: string) => posts.push(data) },
  };
  const href = "https://blinkit.com/account";
  runInNewContext(
    `const target=${JSON.stringify({ provider: "blinkit", url: href, token: "test", accountOnly: true })};${locationScript}`,
    { document, window, top: window, location: new URL(href), setTimeout },
  );
  assert.deepEqual(posts, ["thriftto-location:test:captcha"]);
});

test("Done on a page the store moved on to reads its header, and presses nothing", () => {
  const look = (body: string) => {
    const { document, window: dom } = parseHTML(
      `<html><body>${body}</body></html>`,
    );
    const posted: string[] = [];
    const pressed = test.mock.fn();
    let front: Element;
    Object.assign(dom.HTMLElement.prototype, {
      getBoundingClientRect(this: Element) {
        front = this;
        return { width: 30, height: 30, left: 0, top: 0 };
      },
      click: pressed,
    });
    Object.assign(document, { elementFromPoint: () => front });
    let waits = 0;
    const window = {
      ReactNativeWebView: { postMessage: (text: string) => posted.push(text) },
    };
    runInNewContext(locationScript, {
      window,
      top: window,
      document,
      location: { href: "https://example.com/", pathname: "/" },
      target: {
        provider: "zepto",
        pin: "122009",
        locality: "Sector 5, Gurugram",
        url: "https://example.com/",
        token: "test",
        check: true,
        moved: true,
      },
      Event: dom.Event,
      HTMLInputElement: dom.HTMLInputElement,
      setTimeout: (fn: () => void) => {
        waits++;
        fn();
      },
    });
    assert.equal(pressed.mock.callCount(), 0);
    return {
      state: posted.at(-1)?.replace("thriftto-location:test:", ""),
      waits,
    };
  };
  const header = (place: string) =>
    `<div data-testid="user-address">${place}</div><button>Select location</button>`;
  assert.equal(
    look(header("Sector 5, Gurugram, Haryana 122009")).state,
    "synced",
  );
  // No header: said within a second, not after the 15 the app waits.
  const bare = look("<main><p>Help centre</p></main>");
  assert.equal(bare.state, "away");
  assert.ok(bare.waits < 5);
});

test("under a sheet over the page a place is never taken and never left unproven", () => {
  const look = (place: string, over: string, check: boolean) => {
    const page = layout(
      `<header box="0 0 400 60"><div data-testid="user-address" box="20 10 300 40">${place}</div></header><main box="0 60 400 740"><p box="20 100 100 30">Milk ₹27</p></main>${over}`,
    );
    const posted: string[] = [];
    const window = {
      ReactNativeWebView: { postMessage: (text: string) => posted.push(text) },
    };
    runInNewContext(locationScript, {
      ...page,
      window,
      top: window,
      location: { href: "https://example.com/", pathname: "/" },
      target: {
        provider: "zepto",
        pin: "122009",
        locality: "Sector 5, Gurugram",
        url: "https://example.com/",
        token: "test",
        check,
      },
      setTimeout: (fn: () => void) => fn(),
    });
    return posted.at(-1)?.replace("thriftto-location:test:", "");
  };
  const sheet = (box: string, role = "") =>
    `<div ${role} box="${box}" style="position:fixed;z-index:10;background-color:rgb(255, 255, 255)"><button box="20 500 360 44">Continue with Google</button><button box="20 560 360 44">Use mobile number</button></div>`;
  const layer = (color: string) =>
    `<div box="0 0 400 800" style="position:fixed;z-index:10;background-color:${color};pointer-events:none"></div>`;
  const covering = [
    sheet("0 0 400 800"),
    sheet("0 0 400 800", 'role="dialog"'),
    // Leaves the header free.
    sheet("0 320 400 480", 'role="dialog"'),
    // Dims the page and lets taps through.
    layer("rgba(0, 0, 0, 0.5)"),
  ];
  const proven = "Sector 5, Gurugram, Haryana 122009";
  for (const check of [true, false]) {
    for (const place of [proven, "Tower B"])
      for (const over of covering)
        assert.match(
          look(place, over, check) ?? "",
          /^(?:manual|login)$/,
          `${place} ${check} ${over}`,
        );
    // An empty layer that dims nothing is no sheet.
    assert.equal(
      look(proven, layer("rgba(0, 0, 0, 0)"), check),
      "synced",
      `${check}`,
    );
  }
});

test("a connected Amazon Now that is only read again never goes on to amazon.in", () => {
  for (const [page, state] of [
    ["", "unknown"],
    [signIn, "unknown"],
    ["<button>Select location</button>", "unknown"],
    ['<input type="tel" aria-label="Mobile number">', "unknown"],
    // It names another place, so the user has to look.
    ['<div id="glow-ingress-block">Delivering to 560001</div>', "manual"],
  ] as const) {
    const run = onAmazon(page, { url: nowHome, check: true, readAgain: true });
    assert.equal(run.last, state, page);
    assert.deepEqual(run.tapped, [], page);
  }
});

test("a check or a refusal in words stops Amazon Now before its account and its place", () => {
  const control = '<div id="glow-ingress-block">Delivery to somewhere</div>';
  for (const [words, state] of [
    ["Verify you are human", "captcha"],
    ["Access Denied", "blocked"],
  ])
    for (const url of ["https://www.amazon.in/", nowHome])
      for (const beside of [
        "",
        signIn,
        control,
        account("Hello, Zorblax"),
        '<div role="dialog">Sign in to continue</div>',
      ]) {
        const { last, tapped } = onAmazon(`<p>${words}</p>${beside}`, { url });
        assert.equal(last, state, `${url} ${beside}`);
        assert.deepEqual(tapped, [], `${url} ${beside}`);
      }
});

test("Amazon's check or refusal in another shape stops Now too, and never leads on to amazon.in", () => {
  const milk = "<p>Milk ₹27</p>";
  for (const [page, state] of [
    ["<form>Enter the characters you see below<input></form>", "captcha"],
    ["<p>Type the characters you see in this image</p>", "captcha"],
    ['<div class="a-captcha-box">Continue shopping</div>', "captcha"],
    ["<p>Confirm that you're not a robot</p>", "captcha"],
    ["<p>Press &amp; Hold</p>", "captcha"],
    ["<h1>Too Many Requests</h1>", "blocked"],
    ['<div role="dialog">Access Denied</div>', "blocked"],
    ['<div role="alertdialog">You are blocked</div>', "blocked"],
    ['<div aria-modal="true">Too many requests</div>', "blocked"],
  ] as const)
    for (const url of ["https://www.amazon.in/", nowHome])
      for (const beside of [
        "",
        milk,
        signIn,
        '<div id="glow-ingress-block">Delivery to somewhere</div>',
      ]) {
        const { last, tapped } = onAmazon(`${beside}${page}`, { url });
        assert.equal(last, state, `${url} ${beside}${page}`);
        assert.deepEqual(tapped, [], `${url} ${beside}${page}`);
      }
  // A product's name and a word about the phone's place are no refusal.
  for (const page of [
    "<p>Blocked drain cleaner ₹99</p>",
    '<div role="dialog">Location access is blocked on this phone</div>',
  ])
    assert.equal(onAmazon(page, { url: nowHome }).last, "no-control", page);
});

test("a phone field beside Amazon Now's place is no sign-in; a password or code field is one", () => {
  const phone = '<input type="tel" aria-label="Mobile number">';
  const guest = onAmazon(`${signIn}${phone}`);
  assert.deepEqual(guest.tapped, ["GLUXMobilePostalCodeLink"]);
  assert.notEqual(guest.last, "login");
  const control = '<div id="glow-ingress-block">Delivery to somewhere</div>';
  for (const beside of [control, "", "<button>Select location</button>"]) {
    const home = onAmazon(`${beside}${phone}`, { url: nowHome });
    assert.equal(home.last, "no-control", beside);
  }
  for (const field of [
    '<input type="password">',
    '<input autocomplete="one-time-code">',
  ])
    for (const [url, beside] of [
      ["https://www.amazon.in/", signIn],
      [nowHome, control],
    ] as const) {
      const { last, tapped } = onAmazon(`${beside}${field}`, { url });
      assert.equal(last, "login", `${url} ${field}`);
      assert.deepEqual(tapped, [], `${url} ${field}`);
    }
});

test("under a sheet that covers the page nothing of Amazon's place step is pressed or typed in", () => {
  const sheet =
    '<div role="dialog" box="0 0 400 800" style="position:fixed;z-index:9;background-color:rgb(255, 255, 255)">Welcome<button box="20 700 360 40">Continue</button></div>';
  const page = {
    [nowHome]:
      '<a id="nav-link-accountList" box="300 0 100 40">Hello, sign in</a><div id="glow-ingress-block" box="0 60 400 40">Delivery to somewhere</div>',
    "https://www.amazon.in/": `<a id="nav-link-accountList" box="300 0 100 40">Hello, sign in</a>
      <a id="GLUXMobilePostalCodeLink" box="0 60 400 40">Enter a pincode</a>`,
    // The PIN entry is open already.
    "https://www.amazon.in/#open": `<a id="nav-link-accountList" box="300 0 100 40">Hello, sign in</a>
      <div id="GLUXZipUpdate" box="0 200 400 100"><input id="GLUXZipUpdateInput" box="20 210 200 40"><input type="submit" value="Apply" box="240 210 100 40"></div>`,
  };
  for (const [at, html] of Object.entries(page))
    for (const over of ["", sheet]) {
      const url = at.replace("#open", "");
      const { document, ...screen } = layout(`${html}${over}`);
      const touched: string[] = [];
      for (const kind of ["click", "input", "focus"])
        document.addEventListener(kind, () => touched.push(kind), true);
      const posted: string[] = [];
      const window = {
        ReactNativeWebView: {
          postMessage: (text: string) => posted.push(text),
        },
      };
      const dom = document.defaultView as unknown as typeof globalThis;
      runInNewContext(locationScript, {
        ...screen,
        window,
        top: window,
        document,
        location: { href: url, pathname: new URL(url).pathname },
        target: {
          provider: "amazon-now",
          ...area,
          url,
          token: "test",
          check: false,
          ...(url !== nowHome && { askAccount: true }),
        },
        Event: dom.Event,
        HTMLInputElement: dom.HTMLInputElement,
        setTimeout: (fn: () => void) => fn(),
      });
      if (over) assert.deepEqual(touched, [], at);
      else assert.ok(touched.length, at);
      assert.doesNotMatch(posted.at(-1) ?? "", /synced|login/, at);
    }
});

test("a Login link in a list placed below the header leaves a place that matches proven, at every store", () => {
  const look = (provider: Provider, header: string, check: boolean) => {
    const page = layout(
      `<header box="0 0 400 60">${header}</header><div box="0 60 400 740" style="position:fixed;background-color:rgb(255, 255, 255)"><a href="/login" box="20 80 100 30">Login</a><a href="/cart" box="140 80 100 30">Cart</a></div>`,
    );
    const posted: string[] = [];
    const window = {
      ReactNativeWebView: { postMessage: (text: string) => posted.push(text) },
    };
    runInNewContext(locationScript, {
      ...page,
      window,
      top: window,
      location: { href: "https://example.com/", pathname: "/" },
      target: {
        provider,
        pin: "122009",
        locality: "Sector 5, Gurugram",
        url: "https://example.com/",
        token: "test",
        check,
      },
      setTimeout: (fn: () => void) => fn(),
    });
    return posted.at(-1)?.replace("thriftto-location:test:", "");
  };
  const place = 'box="20 10 300 40">Sector 5, Gurugram, Haryana 122009</div>';
  for (const [provider, chip] of Object.entries({
    blinkit: 'class="LocationBar__Container"',
    zepto: 'data-testid="user-address"',
    instamart: 'data-testid="address-bar"',
    bigbasket: 'data-testid="addressDropdown"',
    jiomart: 'class="DeliverySection__addressCntAndDropdown"',
    "amazon-now": 'data-testid="delivery-address"',
    "flipkart-minutes": 'data-testid="delivery-pincode"',
  }))
    for (const check of [true, false])
      assert.equal(
        look(provider as Provider, `<div ${chip} ${place}`, check),
        "synced",
        `${provider} ${check}`,
      );
});

/** One look at a page whose header proves the place, with `body` below it. */
function looked(
  provider: Provider,
  body: string,
  header = true,
  pathname = "/",
  moved = false,
  mark = "",
) {
  const place = "Sector 5, Gurugram, Haryana 122009";
  const page = layout(
    `${header ? `<header box="0 0 400 60"><div ${headers[provider]} box="20 10 300 40">${place}</div></header>` : ""}${body}`,
  );
  if (mark) page.document.body.setAttribute("class", mark);
  const posted: string[] = [];
  const pressed = test.mock.fn();
  page.document.addEventListener("click", pressed, true);
  const window = {
    ReactNativeWebView: { postMessage: (text: string) => posted.push(text) },
  };
  let looks = 0;
  runInNewContext(locationScript, {
    ...page,
    window,
    top: window,
    location: {
      href: "https://example.com/",
      origin: "https://example.com",
      pathname,
    },
    target: {
      moved,
      provider,
      pin: "122009",
      locality: "Sector 5, Gurugram",
      url: "https://example.com/",
      token: "test",
      check: true,
    },
    setTimeout: (fn: () => void) => {
      // Instamart waits up to 200 looks for a page that shows nothing yet.
      assert.ok(++looks <= 200);
      fn();
    },
  });
  assert.equal(pressed.mock.callCount(), 0);
  return posted.at(-1)?.replace("thriftto-location:test:", "");
}

test("two visible headers that name different places prove neither, at every store", () => {
  const wrong: string[] = [];
  for (const provider of PROVIDERS) {
    const header = (words: string, top: number) =>
      `<header box="0 ${top} 400 60"><div ${headers[provider]} box="20 ${top + 10} 300 40">${words}</div></header>`;
    const ours = "Sector 5, Gurugram, Haryana 122009";
    const look = (first: string, second: string) =>
      looked(provider, header(first, 0) + header(second, 70), false);
    // The header of before still stands there, and the new one says where the store delivers now.
    for (const other of [
      "Deliver to New Delhi",
      "Deliver to New Delhi 110005",
      "Deliver to Karol Bagh, New Delhi, Delhi",
    ])
      for (const [first, second] of [
        [ours, other],
        [other, ours],
      ] as const)
        if (look(first, second) === "synced")
          wrong.push(`${provider}: ${first} | ${second}`);
    // One that names no place, only a time, says nothing against ours. (The others refuse any second header.)
    if (!["blinkit", "instamart", "jiomart"].includes(provider))
      assert.equal(look(ours, "Delivery in 10 mins"), "synced", provider);
  }
  assert.deepEqual(wrong, []);
});

test("a visible check or refusal wins over a header that proves the place, at every store", () => {
  const sheet = (words: string, attrs: string) =>
    `<div ${attrs} box="0 250 400 550" style="position:fixed;z-index:10;background-color:rgb(255, 255, 255)">${words}</div>`;
  for (const provider of PROVIDERS) {
    assert.equal(
      looked(provider, sheet("Complete the puzzle", 'class="h-captcha"')),
      "captcha",
      provider,
    );
    assert.equal(
      looked(provider, '<div class="g-captcha">Complete the puzzle</div>'),
      "captcha",
      provider,
    );
    assert.equal(
      looked(
        provider,
        `<p box="20 100 150 40">Milk ₹27</p>${sheet("Access denied", 'role="dialog"')}`,
      ),
      "blocked",
      provider,
    );
    // The badge of an unseen check is no check.
    assert.equal(
      looked(
        provider,
        '<div class="grecaptcha-badge" box="300 700 90 60">privacy</div>',
      ),
      "synced",
      provider,
    );
  }
});

test("a number on the page proves no place without the store's delivery header", () => {
  assert.notEqual(
    looked(
      "flipkart-minutes",
      '<main><h1 box="0 0 400 40">Product code</h1><p box="20 60 230 44">122009</p></main>',
      false,
    ),
    "synced",
  );
  // In the header it still does.
  assert.equal(
    looked(
      "flipkart-minutes",
      '<header box="0 0 400 60"><p box="20 10 230 40">122009</p></header>',
      false,
    ),
    "synced",
  );
});

/** The set-up, not "Done", on a saved-address page at Minutes: what was pressed and how it ended. */
function setUp(
  body: string,
  provider: Provider = "flipkart-minutes",
  locality = "Sample Area, Sample City",
  pathname = "/",
  more: {
    target?: object;
    navigator?: object;
    /** How the page is when thriftto starts. */
    start?: (document: Document) => void;
    /** What the page does after a press. */
    after?: (id: string, document: Document) => void;
    /** What the page does by itself before each look. */
    look?: (document: Document) => void;
    /** What the page does by itself before its next look. */
    before?: (look: number, document: Document) => void;
  } = {},
) {
  const page = layout(
    // Whether somebody is signed in, Amazon's page always says.
    provider === "amazon-now" && !body.includes("nav-link-accountList")
      ? `${body}<a id="nav-link-accountList" box="300 0 90 8">Hello, sign in</a>`
      : body,
  );
  more.start?.(page.document);
  const showResults = resultsLater(
    provider,
    page.document,
    '[data-testid="location-suggestion"],[class*="LocationListItem"],[data-later]',
  );
  // Amazon's controls are known on its own place page only.
  const href = provider === "amazon-now" ? nowHome : "https://example.com/";
  const posted: string[] = [];
  const pressed: string[] = [];
  const heard: string[] = [];
  page.document.addEventListener(
    "click",
    (event) => {
      if (!pressed.length)
        heard.push(...posted.map((text) => text.split("test:")[1] ?? ""));
      const { id } = event.target as Element;
      pressed.push(id);
      more.after?.(id, page.document);
    },
    true,
  );
  const window = {
    ReactNativeWebView: { postMessage: (text: string) => posted.push(text) },
  };
  let looks = 0;
  runInNewContext(locationScript, {
    ...page,
    window,
    top: window,
    Event: page.document.defaultView?.Event ?? Event,
    HTMLInputElement: page.document.createElement("input").constructor,
    location: {
      href,
      pathname: pathname === "/" ? new URL(href).pathname : pathname,
    },
    target: {
      provider,
      pin: "400001",
      locality,
      url: href,
      token: "test",
      check: false,
      ...more.target,
    },
    ...(more.navigator && { navigator: more.navigator }),
    setTimeout: (fn: () => void) => {
      // Instamart waits up to 200 looks for a page that shows nothing yet.
      assert.ok(++looks <= 200);
      if (page.document.querySelector("input")?.value) showResults();
      more.look?.(page.document);
      more.before?.(looks, page.document);
      fn();
    },
  });
  return { pressed, heard, looks, state: posted.at(-1)?.split(":").at(-1) };
}

test("nothing is chosen for a guest, and no saved address for anyone", () => {
  const sheet = (inside: string) =>
    `<div data-testid="address-bottom-sheet" role="dialog" box="0 250 400 550" style="position:fixed;z-index:10;background-color:rgb(255, 255, 255)">${inside}</div>`;
  const cue = "<p box='20 260 300 30'>Login to see saved addresses</p>";
  const button = (words: string) =>
    `<div role="button" id="row" box="20 300 300 60">${words}</div>`;
  const saved = (words: string) =>
    `<div data-testid="saved-address" id="row" box="20 300 300 60">${words}</div>`;
  const ours = "Sample Area, Sample City 400001";
  for (const [name, inside] of [
    [
      "a guest's button that agrees",
      cue + button("Use 400001 and accept terms"),
    ],
    ["a guest's saved row", cue + saved(ours)],
    ["a button that agrees", button("Use 400001 and accept terms")],
    ["another area with our PIN", saved("Other Area, Sample City 400001")],
  ] as const) {
    const result = setUp(sheet(inside));
    assert.deepEqual(result.pressed, [], name);
    assert.equal(result.state, "manual", name);
  }
  // Signed in neither: a saved address is the user's own.
  for (const provider of ["amazon-now", "flipkart-minutes"] as const)
    assert.deepEqual(setUp(sheet(saved(ours)), provider).pressed, [], provider);
});

test("a control that agrees to something is never pressed, at any store", () => {
  for (const provider of PROVIDERS) {
    const saved = provider === "amazon-now" || provider === "flipkart-minutes";
    const sheet = (words: string) =>
      `<div role="dialog" box="0 250 400 550" style="position:fixed;z-index:10;background-color:rgb(255, 255, 255)"><div ${saved ? 'data-testid="saved-address"' : 'role="option"'} id="row" box="20 300 300 60">${words}</div>${saved ? "" : '<input placeholder="Search for area" box="20 260 300 30">'}</div>`;
    for (const words of [
      "Use 400001 and accept terms",
      "Allow and continue, Sample Area 400001",
      "I agree to the terms, Sample Area 400001",
    ])
      assert.deepEqual(
        setUp(sheet(words), provider).pressed,
        [],
        `${provider}: ${words}`,
      );
    // An address row beside them is still pressed.
    assert.deepEqual(
      setUp(listed(provider, "Sample Area, Sample City 400001"), provider)
        .pressed,
      rowAt(provider),
      provider,
    );
  }
});

test("a sign-in page never counts as placed, whatever its header says", () => {
  for (const provider of Object.keys(headers) as Provider[]) {
    for (const path of ["/user/login", "/login", "/x/sign-in/"]) {
      assert.equal(
        looked(provider, "<p>₹27</p>", true, path),
        "login",
        `${provider} ${path}`,
      );
    }
  }
});

test("a sheet over the page leaves nothing synced, a harmless one too", () => {
  const sheet =
    '<div box="0 250 400 550" style="position:fixed;z-index:10;background-color:rgb(255,255,255)">Download app</div>';
  for (const provider of Object.keys(headers) as Provider[])
    assert.equal(
      looked(provider, `<p box="0 120 150 40">Milk ₹27</p>${sheet}`),
      "manual",
      provider,
    );
});

test("a refusal or a check ends a moved page without loading it again", () => {
  for (const [body, state] of [
    [
      '<div class="h-captcha" box="0 300 400 350">Complete the puzzle</div>',
      "captcha",
    ],
    [
      '<p box="0 100 150 40">Milk ₹27</p><div box="0 0 400 800" role="dialog" style="position:fixed;z-index:10;background-color:rgb(255,255,255)">Request blocked</div>',
      "blocked",
    ],
  ] as const)
    assert.equal(looked("zepto", body, false, "/item/1", true), state, body);
});

test("a page the store moved on to proves the place only by its delivery header", () => {
  const header = (provider: Provider, place: string) =>
    `<header box="0 0 400 60"><div ${headers[provider]} box="20 10 300 40">${place}</div></header>`;
  const moved = (provider: Provider, body: string) =>
    looked(provider, body, false, "/item/1", true);
  for (const provider of Object.keys(headers) as Provider[]) {
    for (const words of ["122009", "Deliver to 122009"])
      assert.notEqual(
        moved(provider, `<main><p box="20 60 230 44">${words}</p></main>`),
        "synced",
        `${provider} ${words}`,
      );
  }
  // Instamart's header is judged by its whole address already.
  for (const provider of ["zepto", "blinkit", "flipkart-minutes"] as const) {
    assert.equal(
      moved(provider, header(provider, "Sector 9, Gurugram, Haryana 122009")),
      // At Blinkit our PIN speaks neither for nor against us: the user is asked.
      provider === "blinkit" ? "unknown" : "manual",
      provider,
    );
    assert.equal(
      moved(provider, header(provider, "Sector 5, Gurugram, Haryana 122009")),
      "synced",
      provider,
    );
  }
});

const PROVIDERS_HERE = Object.keys(headers) as Provider[];
/** Pressed where a sheet lists our place: a row, but never a saved address. */
const rowAt = (provider: Provider, ...then: string[]) =>
  provider === "flipkart-minutes" || provider === "amazon-now"
    ? []
    : ["row", ...then];
/** The account control for a guest, where only then a card is confirmed. */
const guestAt = (provider: Provider) => {
  const mark = { bigbasket: "loginButton", instamart: "login" }[
    provider as string
  ];
  return mark
    ? `<button data-testid="${mark}" box="330 10 60 40">Login</button>`
    : "";
};
/** A sheet with one row of the store's own kind of list. */
const listed = (provider: Provider, words: string, inside = "") => {
  const kind =
    provider === "amazon-now" || provider === "flipkart-minutes"
      ? "saved-address"
      : "location-suggestion";
  // Where the store has no saved list, a row follows what was typed into its search.
  const search =
    kind === "saved-address"
      ? ""
      : '<input type="text" placeholder="Search delivery location" box="20 260 300 30">';
  // Blinkit's rows have their own mark, and name the state and the country instead of a PIN.
  const [mark, text] =
    provider === "blinkit"
      ? [
          'class="LocationSearchList__LocationListItem-a"',
          words.replace(" 400001", ", Maharashtra, India"),
        ]
      : [
          `data-testid="${kind}"`,
          provider === "bigbasket"
            ? `400001, ${words.replace(" 400001", "")}, Maharashtra, India`
            : words,
        ];
  return `${guestAt(provider)}<div data-testid="address-bottom-sheet" role="dialog" box="0 250 400 550" style="position:fixed;z-index:10;background-color:rgb(255, 255, 255)">${search}<div ${mark} id="row" box="20 300 300 60">${text}${inside}</div></div>`;
};

/** What is said of a page where nothing may be pressed: Amazon Now goes on to amazon.in, which takes a PIN. */
const leftAlone = (provider: Provider) =>
  provider === "amazon-now" ? "no-control" : "manual";

test("a row that orders, pays, agrees or installs is never pressed, though it names our area and PIN", () => {
  const ours = "Sample Area, Sample City 400001";
  for (const provider of PROVIDERS_HERE) {
    assert.deepEqual(
      setUp(listed(provider, ours), provider).pressed,
      rowAt(provider),
      provider,
    );
    for (const words of [
      "Place order",
      "Order now",
      "Checkout",
      "Purchase",
      "Payment",
      "Terms and conditions",
      "I consent",
      "Install app",
      "Use app",
    ])
      for (const row of [
        listed(provider, `${words} ${ours}`),
        listed(provider, ours, `<span aria-label="${words}"></span>`),
      ]) {
        const result = setUp(row, provider);
        assert.deepEqual(result.pressed, [], `${provider} ${words}`);
        assert.equal(result.state, leftAlone(provider), `${provider} ${words}`);
      }
  }
});

test("a street with such a word in its name is still chosen", () => {
  for (const provider of PROVIDERS_HERE)
    assert.deepEqual(
      setUp(
        listed(provider, "Mehrauli By Pass Road, Sample City 400001"),
        provider,
        "Mehrauli By Pass Road, Sample City",
      ).pressed,
      rowAt(provider),
      provider,
    );
});

test("a place opener that also agrees or orders is not pressed", () => {
  const opener = (provider: Provider, words: string) =>
    `<header box="0 0 400 60"><div ${headers[provider]} id="open" box="20 10 300 40">${words}</div></header>`;
  for (const provider of [
    "zepto",
    "bigbasket",
    "amazon-now",
    "flipkart-minutes",
  ] as const) {
    assert.ok(
      setUp(opener(provider, "Select location"), provider).pressed.includes(
        "open",
      ),
      provider,
    );
    for (const words of [
      "Deliver to 560001 and accept terms",
      "Delivery in 8 minutes, order now / Download app",
    ])
      assert.deepEqual(
        setUp(opener(provider, words), provider).pressed,
        [],
        `${provider} ${words}`,
      );
  }
});

test("a check marked in any of these ways ends the place step at every store", () => {
  const badge =
    '<div class="grecaptcha-badge" box="300 700 90 60"><iframe src="https://www.google.com/recaptcha/api2/anchor" box="300 700 90 60"></iframe></div>';
  for (const provider of PROVIDERS_HERE) {
    for (const body of [
      '<div class="cf-turnstile" box="20 100 300 60">Complete the puzzle</div>',
      '<form action="/errors/validateCaptcha"></form>',
      '<iframe src="https://example.com/Captcha/frame" box="20 100 300 60"></iframe>',
    ])
      assert.equal(looked(provider, body), "captcha", `${provider} ${body}`);
    assert.equal(
      looked(provider, "<p>Wait</p>", true, "/", false, "captcha-page"),
      "captcha",
      provider,
    );
    // A page with things to buy is not a check for its mark alone, nor for the unseen check's badge.
    for (const [body, mark] of [
      ['<p box="20 100 150 40">Milk ₹27</p>', "captcha-page"],
      [badge, ""],
    ] as const)
      assert.equal(
        looked(provider, body, true, "/", false, mark),
        "synced",
        `${provider} ${body}`,
      );
  }
});

test("a refusal or a press-and-hold on a sheet over prices ends the step at every store", () => {
  for (const provider of PROVIDERS_HERE)
    for (const [words, state] of [
      ["Too many requests", "blocked"],
      ["Press & hold", "captcha"],
    ] as const)
      assert.equal(
        looked(
          provider,
          `<p box="20 100 150 40">Milk ₹27</p><div role="dialog" box="0 250 400 550" style="position:fixed;z-index:10;background-color:rgb(255, 255, 255)">${words}</div>`,
        ),
        state,
        `${provider} ${words}`,
      );
});

test("a moved page with a phone field is a sign-in page, and a product's own header proves no place", () => {
  for (const provider of PROVIDERS_HERE) {
    assert.equal(
      looked(
        provider,
        '<input type="tel" box="20 100 300 40">',
        false,
        "/login",
        true,
      ),
      "login",
      provider,
    );
    assert.notEqual(
      looked(
        provider,
        '<main><section><header box="0 100 400 40"><p box="20 110 230 30">122009</p></header></section></main>',
        false,
      ),
      "synced",
      provider,
    );
  }
});

test("BigBasket's list gives the one entry with our PIN, area and city, and leaves every doubt to the user", () => {
  // Word for word as BigBasket listed them for 400053 on 23 Dec 2026.
  const seen = [
    ["400053", "Mumbai, Maharashtra, India"],
    [
      "400053, Maharashtra Nagar Rd",
      "Bhandup, Maharashtra Nagar, Kanjurmarg West, Bhandup West, Mumbai, Maharashtra, India",
    ],
    [
      "400053",
      "near Hanuman Mandir, Asmita Mogra CHS, Sher E Punjab Colony, Andheri East, Mumbai, Maharashtra, India",
    ],
    ["400053, Shiv Colony", "Karnal, Haryana, India"],
    [
      "400053, Link Road",
      "opp. Fun Republic Road, Veera Desai Industrial Estate, Andheri West, Mumbai, Maharashtra, India",
    ],
  ];
  const offer =
    '<div role="dialog" class="chakra-modal__content" box="0 400 400 400" style="position:fixed;z-index:20;background-color:rgb(255, 255, 255)"><p box="20 420 300 30">Get the bigbasket app for</p><button id="app" box="20 500 300 40">Download App now</button><button id="web" box="20 560 300 40">Continue with web</button></div>';
  const choose = (entries: string[][], over = "", comes = 0) =>
    setUp(
      `<div data-testid="addressDropdown" box="0 0 400 50"><p id="head" box="10 10 300 30">Indiranagar, Bengaluru, 560038</p></div><div role="dialog" id="places" class="chakra-modal__content" box="0 100 400 700" style="position:fixed;z-index:10;background-color:rgb(255, 255, 255)"><input id="field" placeholder="Search for area or street name" box="20 120 340 40"><div class="chakra-modal__body" box="0 170 400 600">${entries
        .map(
          ([title, detail], at) =>
            `<div id="row${at + 1}" data-later box="0 ${180 + at * 60} 400 50"><p class="chakra-text" box="20 ${180 + at * 60} 300 20">${title}</p><p class="chakra-text" box="20 ${205 + at * 60} 300 20">${detail}</p></div>`,
        )
        .join("")}</div></div>${comes ? "" : over}`,
      "bigbasket",
      "Andheri West, Mumbai",
      "/",
      {
        target: { pin: "400053" },
        before: (look, document) => {
          if (look === comes)
            document.body.insertAdjacentHTML("beforeend", over);
        },
        after: (id, document) => {
          if (id === "web")
            document.querySelector("#web")?.parentElement?.remove();
          if (!id.startsWith("row")) return;
          document.querySelector("#places")?.remove();
          const head = document.querySelector("#head");
          if (head)
            head.textContent =
              "Veera Desai Industrial Estate, Andheri West, Mumbai, 400053";
        },
      },
    );
  const chosen = choose(seen);
  assert.deepEqual(chosen.pressed, ["row5"]);
  assert.equal(chosen.state, "synced");
  // The store's own app advert over the window is closed once, whether it was there first or comes over the open list.
  for (const comes of [0, 1]) {
    const under = choose(seen, offer, comes);
    assert.deepEqual(under.pressed, ["web", "row5"], `${comes}`);
    assert.equal(under.state, "synced", `${comes}`);
  }
  const closed = offer.replace(/<button id="web".*?<\/button>/, "");
  assert.deepEqual(choose(seen, closed).pressed, []);
  const [road = [], ...others] = [...seen].reverse();
  for (const [name, entries] of Object.entries({
    "two with our area": [
      ...seen,
      ["400053, Lokhandwala Road", "Andheri West, Mumbai, Maharashtra, India"],
    ],
    "our area in another city": [
      ...others,
      ["400053, Link Road", "Andheri West, Pune, Maharashtra, India"],
    ],
    "our area as a part of a name": [
      ...others,
      ["400053, Link Road", "Andheri West Extension, Mumbai, India"],
    ],
    "another PIN": [...others, ["400058, Link Road", road[1] ?? ""]],
    "our area nowhere": others,
  })) {
    const left = choose(entries);
    assert.deepEqual(left.pressed, [], name);
    assert.equal(left.state, "manual", name);
  }
});

/** BigBasket's window with an address of the user's own. The entries come once the PIN is typed, `own` stands there or comes with them. */
const basketSetUp = (
  own: string,
  entries: string[][] = [],
  later = "",
  more: Parameters<typeof setUp>[4] = {},
) =>
  setUp(
    `<div data-testid="addressDropdown" box="0 0 400 50"><p box="10 10 300 30">Indiranagar, Bengaluru, 560038</p></div><div role="dialog" class="chakra-modal__content" box="0 100 400 700" style="position:fixed;z-index:10;background-color:rgb(255, 255, 255)"><input placeholder="Search for area or street name" box="20 120 340 40"><div class="chakra-modal__body" box="0 170 400 600">${own}${entries
      .map(
        ([title, detail], at) =>
          `<div id="row${at + 1}" data-later box="0 ${480 + at * 60} 400 50"><p class="chakra-text" box="20 ${480 + at * 60} 300 20">${title}</p><p class="chakra-text" box="20 ${505 + at * 60} 300 20">${detail}</p></div>`,
      )
      .join("")}${later}</div></div>`,
    "bigbasket",
    "Andheri West, Mumbai",
    "/",
    { target: { pin: "400053" }, ...more },
  );
const basketWindow = (...of: Parameters<typeof basketSetUp>) =>
  basketSetUp(...of).pressed;

test("BigBasket: an address of the user's own is never taken for a search result", () => {
  const detail = "Andheri West, Mumbai, Maharashtra, India";
  const result = ["400053, Link Road", detail];
  const own = (title: string, text: string, attrs = "") =>
    `<div id="own" ${attrs} box="0 200 400 50"><p class="chakra-text" box="20 200 300 20">${title}</p><p class="chakra-text" box="20 225 300 20">${text}</p></div>`;
  const flat = "Flat 1, Link Road, Andheri West, Mumbai 400053";
  assert.deepEqual(basketWindow("", [result]), ["row1"]);
  for (const [name, page] of Object.entries({
    "with a label": own("Home", flat),
    "with a name": own("Asha", flat),
    "like a result, there before": own("400053, Link Road", detail),
  }))
    assert.deepEqual(basketWindow(page), [], name);
  for (const [name, page] of Object.entries({
    "late, with a label": own("Home", flat, "data-later"),
    "late, with a name": own("Asha", flat, "data-later"),
    "late, the PIN first": own(
      "400053",
      "Flat 1, Andheri West, Mumbai",
      "data-later",
    ),
    "late, under its heading": `<h3 box="0 175 400 20">Saved addresses</h3>${own("400053, Link Road", detail, "data-later")}`,
  }))
    assert.deepEqual(basketWindow("", [], page), [], name);
  // Beside one of the user's own the result is still taken, also where only theirs names our area.
  assert.deepEqual(basketWindow(own("Home", flat), [result]), ["row1"]);
  const bare = ["400053", "Mumbai, Maharashtra, India"];
  for (const title of ["Flat 1, Link Road", "400053"])
    assert.deepEqual(
      basketWindow(own(title, "Andheri West, Mumbai, Maharashtra 400053"), [
        bare,
      ]),
      ["row1"],
      title,
    );
});

test("BigBasket: no button on an address of the user's own is pressed", () => {
  const card = (words: string, button: string) =>
    `<div box="0 200 400 90"><p box="20 200 300 40">${words}</p><button type="button" id="take" box="20 245 200 40">${button}</button></div>`;
  const flat = "Flat 1, Link Road, Andheri West, Mumbai 400053";
  // While the search is slow no entry stands there.
  for (const button of ["Confirm", "Confirm location", "Confirm address"])
    assert.deepEqual(basketWindow(card(flat, button)), [], button);
  // Our result was tapped: the store takes it by itself, some looks later.
  const results = [
    ["400053, Link Road", "Andheri West, Mumbai, Maharashtra, India"],
    ["400053", "Mumbai, Maharashtra, India"],
  ];
  for (const button of [
    "Confirm location",
    "Use this location",
    "Deliver here",
  ])
    for (const words of [
      `<b>Home</b> ${flat}`,
      flat,
      `Mum, ${flat}`,
      "<b>Home</b> Flat 1, Andheri West, Mumbai",
    ])
      for (const late of [false, true]) {
        const own = card(words, button);
        const name = `${words} ${button} ${late}`;
        const page = [
          late ? "" : own,
          results,
          late ? own.replace("<div", "<div data-later") : "",
        ] as const;
        assert.deepEqual(basketWindow(...page), ["row1"], name);
        let since = 0;
        const { pressed, state } = basketSetUp(...page, {
          look: (document) => {
            if (!since || ++since < 5) return;
            document.querySelector("[role=dialog]")?.remove();
            const header = document.querySelector("[data-testid] p");
            if (header) header.textContent = "Link Road, Mumbai, 400053";
          },
          after: (id) => {
            if (id === "row1") since = 1;
          },
        });
        assert.deepEqual([pressed, state], [["row1"], "synced"], name);
      }
  // After "Allow" the store's card is confirmed for a guest only: a user's may be one of theirs.
  const allowed = (words: string, button: string, account: string) =>
    setUp(
      `<header box="0 0 400 60">${account}<div ${headers.bigbasket} box="20 10 300 40">Select Location</div></header><div id="ask" role="alertdialog" box="0 250 400 300" style="position:fixed;z-index:10;background-color:rgb(255, 255, 255)">Allow bigbasket to detect the current location of this device for quick browsing and checkout experience.<button type="button" id="allow" box="200 450 100 40">Allow</button></div>`,
      "bigbasket",
      "Andheri West, Mumbai",
      "/",
      {
        target: { pin: "400053", hasPoint: true, placed: true },
        navigator: standIn(),
        after: (id, document) => {
          if (id !== "allow") return;
          document.querySelector("#ask")?.remove();
          document.body.insertAdjacentHTML(
            "beforeend",
            `<div role="dialog" box="0 150 400 650" style="position:fixed;z-index:10;background-color:rgb(255, 255, 255)">${card(words, button)}</div>`,
          );
        },
      },
    ).pressed;
  const guest = guestAt("bigbasket");
  for (const place of [
    "Link Road, Andheri West, Mumbai 400053",
    "Link Road, near Post Office, Andheri West, Mumbai 400053",
  ])
    assert.deepEqual(
      allowed(place, "Confirm location", guest),
      ["allow", "take"],
      place,
    );
  for (const account of [
    "",
    '<div data-testid="userMenu" box="330 10 60 40">Asha</div>',
    '<button box="330 10 60 40">My Account</button>',
  ])
    assert.deepEqual(
      allowed(`Mum, ${flat}`, "Confirm location", account),
      ["allow"],
      account,
    );
  for (const [words, button] of [
    [flat, "Deliver here"],
    [`<b>Home</b> ${flat}`, "Confirm location"],
    [`<b>Saved addresses</b> ${flat}`, "Use this location"],
  ] as const)
    assert.deepEqual(
      allowed(words, button, guest),
      ["allow"],
      `${words} ${button}`,
    );
});

test("Instamart: after our row was tapped, no button on an address of the user's own is pressed", () => {
  const card = (button: string, attrs = "") =>
    `<div id="card" ${attrs} box="0 480 400 90"><p box="20 480 300 30">Mum, H-12, Sample Area, Sample City 400001</p>${button}</div>`;
  const window = (own: string) =>
    `<header box="0 0 400 60"><div ${headers.instamart} box="20 10 300 40">Other Area, Other City</div></header><div role="dialog" box="0 80 400 720" style="position:fixed;z-index:10;background-color:rgb(255, 255, 255)"><input type="text" placeholder="Search for an area or address" box="20 120 340 40"><div role="option" id="row" data-later box="20 300 340 50"><p box="20 300 340 20">Sample Area</p><p box="20 325 340 20">Sample City, Maharashtra 400001</p></div>${own}</div>`;
  /** The store takes our row by itself, some looks after the tap. */
  const run = (own: string, button = "") => {
    let since = 0;
    const { pressed, state } = setUp(
      window(own),
      "instamart",
      undefined,
      undefined,
      {
        after: (id, document) => {
          if (id !== "row") return;
          since = 1;
          document
            .getElementById("card")
            ?.insertAdjacentHTML("beforeend", button);
        },
        look: (document) => {
          if (!since || ++since < 5) return;
          document.querySelector("[role=dialog]")?.remove();
          const header = document.querySelector("header div");
          if (header) header.textContent = "Sample Area, Sample City 400001";
        },
      },
    );
    return [pressed, state];
  };
  const taken = [["row"], "synced"];
  assert.deepEqual(run(guestAt("instamart")), taken);
  for (const says of [
    "Confirm location",
    "Use this location",
    "Deliver here",
  ]) {
    const button = `<button type="button" id="take" box="20 520 200 40">${says}</button>`;
    assert.deepEqual(run(card(button, "data-later")), taken, says);
    assert.deepEqual(run(card(""), button), taken, `${says}, late`);
  }
});

test("the script presses through its one gate and in no other way", () => {
  const source = readFileSync(
    new URL("../location-inject.ts", import.meta.url),
    "utf8",
  );
  assert.equal(source.match(/\.click\(/g)?.length, 1);
  assert.doesNotMatch(
    source,
    /requestSubmit|\.submit\(|KeyboardEvent|MouseEvent|PointerEvent|TouchEvent|new Event\("(?:click|submit|key)/,
  );
});

test("no kind of press lands on a bad page, at any store", () => {
  const over = (words: string, attrs = 'role="dialog"') =>
    `<div ${attrs} box="0 250 400 550" style="position:fixed;z-index:10;background-color:rgb(255, 255, 255)">${words}</div>`;
  const bad = [
    '<div class="h-captcha" box="20 100 300 60">Complete the puzzle</div>',
    over("Access denied"),
    over("Slide to verify it is you", ""),
    over("Security check. Complete the puzzle", ""),
    over("Accept our terms to go on", ""),
    over('<input type="tel" box="20 300 300 40">', ""),
    over('Login to continue<input type="tel" box="20 300 300 40">', ""),
    over("Sign in<input type='password' box='20 300 300 40'>"),
    // A sheet from a quarter down, its cross above it; and one that is only absolute.
    ...[
      "Security check. Complete the puzzle",
      "Accept our terms to go on",
      'Login to continue<input type="tel" box="20 300 300 40">',
    ].flatMap((words) => [
      `<div box="0 200 400 600" style="position:fixed;z-index:10;background-color:rgb(255, 255, 255)"><button box="340 140 40 40">×</button>${words}</div>`,
      `<div box="0 200 400 600" style="position:absolute;z-index:10;background-color:rgb(255, 255, 255)">${words}</div>`,
    ]),
  ];
  const targets = (provider: Provider) => [
    `<header box="0 0 400 60"><div ${headers[provider]} id="open" box="20 10 300 40">Select location</div></header>`,
    `<button id="manual" box="20 70 200 30">Select manually</button>`,
    `<div class="chakra-modal__content"><button id="web" box="20 110 200 30">Continue with web</button></div>`,
    `<button id="share" box="20 150 200 30">Share location</button>`,
    `<div role="alertdialog" box="0 180 400 60">Allow bigbasket to detect the current location of this device<button id="allow" box="20 190 80 30">Allow</button></div>`,
  ];
  for (const provider of PROVIDERS_HERE)
    for (const target of targets(provider))
      for (const page of bad)
        assert.deepEqual(
          setUp(target + page, provider).pressed,
          [],
          `${provider} ${target} ${page}`,
        );
});

test("Zepto's row is pressed in its own list over the page, and not under a sheet that asks for more", () => {
  const over = "position:fixed;background-color:rgb(255, 255, 255);z-index:";
  const row = (id: string, name: string, top: number) =>
    `<div data-later box="20 ${top} 360 60"><p box="20 ${top} 300 20">${name}</p><p id="${id}" box="20 ${top + 25} 300 20">Sample City, Maharashtra, India</p></div>`;
  for (const [marks, box] of [
    ["", "0 0 400 800"],
    ['role="dialog"', "0 200 400 600"],
  ]) {
    const page = `<header box="0 0 400 60"><button box="20 10 300 40"><h3 data-testid="user-address" id="open" box="20 10 300 40">Select Location</h3></button></header><p box="20 100 150 40">Milk ₹27</p><div data-testid="address-modal" ${marks} box="${box}" style="${over}10"><div data-testid="address-search-input" box="20 260 360 40"><input placeholder="Search a new address" box="20 260 360 40"></div>${row("ours", "Sample Area", 400)}${row("other", "Other Area", 480)}</div>`;
    assert.deepEqual(setUp(page, "zepto").pressed, ["ours"], marks);
    const terms = `<div role="dialog" box="0 250 400 550" style="${over}20">Accept our terms to go on</div>`;
    const { pressed, state } = setUp(page + terms, "zepto");
    assert.deepEqual([pressed, state], [[], "manual"]);
  }
});

test("Zepto's header is first pressed once the page has loaded and its words have stood still for 1.5 s, or never", () => {
  type Looks = (look: number, page: Document) => void;
  /** `hears` is the look from which the page's code answers a press. Every look is 0.3 s. */
  const first = (
    before: Looks,
    { hears = 0, state = "complete", shown = "Select Location" } = {},
  ) => {
    let now = 0;
    const at: number[] = [];
    const typed: string[] = [];
    const say = (page: Document, state: string) =>
      Object.assign(page, { readyState: state });
    const { pressed, state: end } = setUp(
      `<header box="0 0 400 60"><button box="20 10 300 40"><h3 data-testid="user-address" id="open" box="20 10 300 40">${shown}</h3></button></header><p box="20 100 150 40">Milk ₹27</p>`,
      "zepto",
      undefined,
      undefined,
      {
        start: (page) => say(page, state),
        before: (look, page) => {
          now = look;
          before(look, page);
        },
        after: (id, page) => {
          if (id === "open") at.push(now);
          if (id === "row") {
            page.querySelector("[data-testid=address-modal]")?.remove();
            const header = page.querySelector("#open");
            if (header) header.textContent = "Sample Area, Sample City";
          }
          if (id !== "open" || now < hears) return;
          page.body.insertAdjacentHTML(
            "beforeend",
            `<div data-testid="address-modal" box="0 0 400 800" style="position:fixed;z-index:10;background-color:rgb(255, 255, 255)"><input placeholder="Search a new address" box="20 260 360 40"></div>`,
          );
          page
            .querySelector("input")
            ?.addEventListener("input", ({ target }) => {
              typed.push((target as HTMLInputElement).value);
              page
                .querySelector("[data-testid=address-modal]")
                ?.insertAdjacentHTML(
                  "beforeend",
                  '<div box="20 400 360 60"><p box="20 400 300 20">Sample Area</p><p id="row" box="20 425 300 20">Sample City, Maharashtra, India</p></div>',
                );
            });
        },
      },
    );
    return { at, pressed, typed: typed.length, end };
  };
  const shows = (page: Document, words: string) => {
    const header = page.querySelector("#open");
    if (header) header.textContent = words;
  };
  const says = (page: Document, readyState: string) =>
    Object.assign(page, { readyState });
  const set = { pressed: ["open", "row"], typed: 1, end: "synced" };

  // An already loaded page costs 1.5 s and no more.
  assert.deepEqual(
    first(() => {}),
    { at: [5], ...set },
  );
  // The header listens only once the page has loaded, 3 s after it was drawn.
  assert.deepEqual(
    first((look, page) => look === 10 && says(page, "complete"), {
      state: "interactive",
      hears: 10,
    }),
    { at: [15], ...set },
  );
  // The page says it has loaded, draws its header at 0.7 s and answers only from 1.6 s.
  assert.deepEqual(
    first((look, page) => look === 3 && shows(page, "Select Location"), {
      shown: "",
      hears: 6,
    }),
    { at: [8], ...set },
  );
  // Loaded, but its header holds only grey boxes: no press until it is filled in and has stood still.
  const boxes =
    '<span box="20 10 100 15"></span><span box="20 30 200 15"></span>';
  assert.deepEqual(
    first(
      (look, page) => {
        if (look === 5) says(page, "complete");
        if (look === 13) shows(page, "Other Area, Sample City");
      },
      { state: "interactive", shown: boxes, hears: 13 },
    ),
    { at: [18], ...set },
  );
  assert.deepEqual(
    first(() => {}, { shown: boxes }),
    { at: [], pressed: [], typed: 0, end: "manual" },
  );
  // A header that holds only a PIN has words, too.
  const pin = first(() => {}, { shown: "560001" });
  assert.deepEqual({ ...pin, at: pin.at.length }, { at: 1, ...set });
  assert.ok((pin.at[0] ?? 0) >= 4 && (pin.at[0] ?? 0) <= 5, `${pin.at}`);
  // Its words change while we wait: the time starts again. Minutes that count down don't change it.
  assert.deepEqual(
    first((look, page) => {
      if (look === 4) shows(page, "Other Area, Sample City");
      if (look === 6) shows(page, "Other Area, Sample City 8 mins");
      if (look === 8) shows(page, "Other Area, Sample City 7 mins");
    }),
    { at: [11], ...set },
  );
  // They become our place: nothing needs a press.
  assert.deepEqual(
    first((look, page) => {
      if (look === 4) shows(page, "Sample Area, Sample City");
    }),
    { at: [], pressed: [], typed: 0, end: "synced" },
  );
  // The user touches the page while we wait: it is theirs.
  assert.deepEqual(
    first((look, page) => {
      if (look !== 3) return;
      const Event = page.defaultView?.Event;
      if (Event) page.dispatchEvent(new Event("pointerdown"));
    }),
    { at: [], pressed: [], typed: 0, end: "manual" },
  );
  // It never says it has loaded, or never stands still: no blind press.
  for (const [state, before] of [
    ["interactive", () => {}],
    [
      "complete",
      (look: number, page: Document) =>
        shows(page, `Other ${"Area ".repeat((look % 3) + 1)}`),
    ],
  ] as const)
    assert.deepEqual(
      first(before, { state }),
      { at: [], pressed: [], typed: 0, end: "manual" },
      state,
    );
  // The wait costs the window no time: loaded at the last moment, the search still ends with our place.
  assert.deepEqual(
    first((look, page) => look === 19 && says(page, "complete"), {
      state: "loading",
    }),
    { at: [24], ...set },
  );
  // And when no window opens then either, the run still ends before the app's own limit.
  const { looks, pressed } = setUp(
    `<header box="0 0 400 60"><button box="20 10 300 40"><h3 data-testid="user-address" id="open" box="20 10 300 40">Select Location</h3></button></header>`,
    "zepto",
    undefined,
    undefined,
    {
      start: (page) => says(page, "loading"),
      before: (look, page) => {
        if (look === 19) says(page, "complete");
        // After the press: a header that has changed isn't pressed again.
        if (look === 30) shows(page, "Other Area, Sample City");
      },
    },
  );
  assert.deepEqual(pressed, ["open"]);
  assert.ok(looks * 300 < storeTimeout("zepto") - 1500, `${looks}`);
});

/** Zepto after our row was pressed, as seen on a phone: a line about the order, an address and one button. Its header then shows one part of the address. How the window is built isn't known. */
const zeptoMap = ({
  marks = "",
  button = '<button id="last" box="20 720 360 50">Confirm Action</button>',
  more = "",
  provider = "zepto" as Provider,
  chosen = true,
  /** The header before and after the last press, and whether the window closes with it. */
  before = "Home",
  after = "Block B",
  closes = true,
  /** Whether the window leaves the header free and its map carries no known mark. */
  low = false,
  line = "Order will be delivered here",
  address = "Block B, Sample Area, Sector 26, Sample City, Maharashtra, India",
  place = "fixed",
} = {}) => {
  const over = "position:fixed;background-color:rgb(255, 255, 255);z-index:";
  const header = `<header box="0 0 400 60"><button box="20 10 300 40"><h3 data-testid="user-address" id="open" box="20 10 300 40">${before}</h3></button></header><p box="20 100 150 40">Milk ₹27</p>`;
  const top = low ? 100 : 0;
  const window = `<div id="window" ${marks} box="0 ${top} 400 ${800 - top}" style="${over.replace("fixed", place)}20"><button id="back" box="0 ${top} 40 40">Back</button><p box="60 ${top} 200 40">Location</p><div ${low ? "" : 'class="gm-style"'} box="0 ${top} 400 400"></div><p box="20 510 300 20">${line}</p><p box="20 535 360 40">${address}</p>${more}${button}</div>`;
  if (!chosen) return setUp(header + window, provider);
  const row =
    provider === "zepto"
      ? `<div data-testid="address-modal" box="0 0 400 800" style="${over}10"><div data-testid="address-search-input" box="20 260 360 40"><input placeholder="Search a new address" box="20 260 360 40"></div><button id="gps" box="20 310 300 30">Use My Current Location</button><button id="add" box="20 345 300 30">Add New Address</button><div data-later box="20 400 360 60"><p box="20 400 300 20">Sample Area</p><p id="row" box="20 425 300 20">Sample City, Maharashtra, India</p></div><p box="20 480 300 20">Saved Addresses</p><div box="20 510 360 60"><p box="20 510 300 20">Home</p><p id="own" box="20 535 300 20">Other Area, Sample City, Maharashtra, India</p></div></div>`
      : listed(provider, "Sample Area, Sample City 400001");
  return setUp(header + row, provider, undefined, undefined, {
    after: (id, document) => {
      if (id === "row") {
        document
          .querySelector("[data-testid=address-modal],[role=dialog]")
          ?.remove();
        document.body.insertAdjacentHTML("beforeend", window);
      }
      if (id !== "last") return;
      if (closes) document.querySelector("#window")?.remove();
      const place = document.querySelector("#open");
      if (place) place.textContent = after;
    },
  });
};

test('Zepto\'s last window: "Confirm Action" is pressed once after our own row, and the header has to be a part of its address', () => {
  for (const marks of ["", 'role="dialog"', 'data-testid="address-modal"'])
    for (const button of [
      undefined,
      '<div role="button" id="last" box="20 720 360 50">Confirm Action</div>',
      '<div box="20 720 360 50"><div id="last" box="20 720 360 50">Confirm Action</div></div>',
      '<button id="last" aria-label="Confirm Action" box="20 720 360 50">Confirm</button>',
    ]) {
      const { pressed, state } = zeptoMap({ marks, button });
      assert.deepEqual(pressed, ["row", "last"], `${marks} ${button}`);
      assert.equal(state, "mapped", `${marks} ${button}`);
    }
  // The press alone proves nothing, and there is no second one.
  const stays = zeptoMap({
    button: '<button id="other" box="20 720 360 50">Confirm Action</button>',
  });
  assert.deepEqual(stays.pressed, ["row", "other"]);
  assert.equal(stays.state, "manual");
  // A header that names our area and city still proves them by itself.
  assert.equal(zeptoMap({ after: "Sample Area, Sample City" }).state, "synced");
  // The name of a saved address is no place, and the city or the state would fit other places, too.
  for (const after of [
    "Home",
    "Home, Other City",
    "Block C",
    "Block",
    "Other Area",
    "Location",
    "Sample City",
    "Maharashtra",
    "India",
  ])
    for (const address of [
      undefined,
      "Home, Block B, Sample Area, Sample City, Maharashtra, India",
      "Block B, Home, Sample Area, Sample City, Maharashtra, India",
    ]) {
      const { pressed, state } = zeptoMap({ after, address });
      assert.deepEqual(pressed, ["row", "last"], after);
      assert.doesNotMatch(`${state}`, /synced|mapped/, after);
    }
});

test("a header of Zepto's that was the same before counts only once its last window has closed", () => {
  const same = { before: "Block B", after: "Block B" };
  assert.equal(zeptoMap(same).state, "mapped");
  assert.equal(zeptoMap({ ...same, low: true }).state, "mapped");
  for (const low of [false, true]) {
    const open = zeptoMap({ ...same, closes: false, low });
    assert.deepEqual(open.pressed, ["row", "last"]);
    assert.doesNotMatch(`${open.state}`, /synced|mapped/);
  }
});

test("Zepto's last window is the user's when it says or asks anything more, or our row didn't lead there", () => {
  const last = '<button id="last" box="20 720 360 50">Confirm Action</button>';
  const none = (opts: Parameters<typeof zeptoMap>[0], pressed = ["row"]) => {
    const result = zeptoMap(opts);
    assert.deepEqual(result.pressed, pressed, JSON.stringify(opts));
    assert.doesNotMatch(
      `${result.state}`,
      /synced|mapped/,
      JSON.stringify(opts),
    );
  };
  none({ chosen: false }, []);
  // Its address has to be ours, with no other city or PIN.
  for (const address of [
    "",
    "Block B, Sample Area",
    "Block B, Sample Area, Other City, Maharashtra, India",
    "Block B, Other Area, Sample City, Maharashtra, India",
    "Block B, Sample Area, Sample City, Pune, Maharashtra, India",
    "Block B, Sample Area, Pune, Sample City, Maharashtra, India",
    "Goa, Block B, Sample Area, Sample City, Maharashtra, India",
    "Block B, Sample Area, Sample City, Maharashtra 400002",
    "Block B, Sample Area Market, Sample City, Maharashtra, India",
  ])
    none({ address });
  // Only that one line may speak of an order.
  for (const line of [
    "Order will be delivered here today",
    "Your order will be delivered here",
    "Order will be delivered here. Place your order",
    "Order now",
  ])
    none({ line });
  // Where the window has no box of its own, the whole page speaks for it, its prices too.
  none({ place: "static" });
  for (const button of [
    last.replace("Confirm Action", "Confirm"),
    last.replace("Confirm Action", "Confirm Actions"),
    last.replace("Confirm Action", "Confirm Action and pay"),
    last.replace("<button", '<button aria-label="Place order"'),
    last.replace("<button", "<button disabled"),
    last + last.replace("720", "660"),
    `<form>${last}</form>`,
    `<a href="https://play.example.com/app">${last}</a>`,
  ])
    none({ button });
  for (const inside of [
    '<input box="20 600 300 40">',
    '<input type="checkbox" box="20 600 30 30">',
    '<textarea box="20 600 300 40"></textarea>',
    '<select box="20 600 300 40"></select>',
    '<div contenteditable="true" box="20 600 300 40"></div>',
    '<form box="20 600 300 40"></form>',
    ...[
      "By going on you accept the terms",
      "Save this address",
      "Saved addresses",
      "Edit address",
      "Delete this address",
      "Remove address",
      "Update address",
      "Add new address",
      "Place your order",
      "Pay now",
      "₹25",
      "Log in",
      "Your cart will be emptied",
      "Other Area, Other City 400002",
    ].map((words) => `<p box="20 600 300 30">${words}</p>`),
  ])
    for (const marks of ["", 'role="dialog"']) none({ marks, more: inside });
  // Another sheet lies over it.
  none({
    more: `<div role="dialog" box="0 250 400 550" style="position:fixed;z-index:30;background-color:rgb(255, 255, 255)">Accept our terms to go on</div>`,
  });
  // No other store has this button.
  for (const provider of PROVIDERS_HERE)
    if (provider !== "zepto")
      assert.ok(!zeptoMap({ provider }).pressed.includes("last"), provider);
});

test("JioMart's slow answers after our row and after Confirm don't end the look, and a stuck page still does", () => {
  const over = "position:fixed;background-color:rgb(255, 255, 255);z-index:10";
  const card = `<div role="dialog" id="window" box="0 0 400 800" style="${over}"><div class="gm-style" box="0 50 400 500"></div><div box="0 560 400 240"><p box="20 570 300 30">Sample Area, Sample City 400001</p><button type="button" id="confirm" box="20 720 360 50">Confirm Location</button></div></div>`;
  const row = `<button type="button" data-later class="AddressListModal__search-result-item" id="row" box="20 200 360 50">Sample Area, Sample City, Maharashtra, India</button>`;
  /** After how many looks the map comes after our row, the header after Confirm, and our row itself (0: once typed). */
  const slow = (map: number, header: number, window = card, list = 0) => {
    let pressed = "";
    let waited = 0;
    return setUp(
      `<header box="0 0 400 60"><div ${headers.jiomart} id="open" box="20 10 300 40">Delivery to: Other City 400099</div></header><div role="dialog" id="picker" box="0 60 400 740" style="${over}"><input type="text" placeholder="Search for area" box="20 110 360 40"><div class="AddressListModal__search-results" id="list" box="0 190 400 600">${list ? "" : row}</div></div>`,
      "jiomart",
      undefined,
      undefined,
      {
        after: (id, document) => {
          pressed = id;
          waited = 0;
          document
            .querySelector(id === "row" ? "#picker" : "#window")
            ?.remove();
        },
        look: (document) => {
          waited++;
          if (!pressed && waited === list)
            document
              .querySelector("#list")
              ?.insertAdjacentHTML("beforeend", row);
          if (pressed === "row" && waited === map)
            document.body.insertAdjacentHTML("beforeend", window);
          const place = document.querySelector("#open");
          if (pressed === "confirm" && waited === header && place)
            place.textContent = "Delivery to: Sample City 400001";
        },
      },
    );
  };
  for (const [map, header] of [
    [1, 1],
    [20, 20],
    [30, 30],
  ] as const) {
    const { pressed, state } = slow(map, header);
    assert.deepEqual(pressed, ["row", "confirm"], `${map}, ${header}`);
    assert.equal(state, "synced", `${map}, ${header}`);
  }
  // Our row came late already, so the wait after it can't be what is left of the first.
  assert.equal(slow(20, 1, card, 25).state, "synced");
  // Nothing is pressed twice, and neither wait goes on for ever.
  for (const [map, header, presses] of [
    [999, 1, ["row"]],
    [1, 999, ["row", "confirm"]],
  ] as const) {
    const { pressed, state, looks } = slow(map, header);
    assert.deepEqual(pressed, presses);
    assert.equal(state, "manual");
    assert.ok(looks < 60, `${looks}`);
  }
  // A window with an address of the user's own is theirs, early or late, with a map and without.
  for (const name of ["Home", "Work", "Office"])
    for (const map of [2, 29])
      for (const window of [
        card,
        card
          .replace(/<div class="gm-style".*?<\/div>/, "")
          .replace("Confirm Location", "Deliver here"),
      ]) {
        const { pressed, state } = slow(
          map,
          1,
          window.replace(">Sample Area", `>${name}, Flat 3, Sample Area`),
        );
        assert.deepEqual(pressed, ["row"], `${name}, ${map}`);
        assert.equal(state, "manual", `${name}, ${map}`);
      }
  // The label may also stand above the card or behind the address. As a part of a place's name it says nothing.
  const ours = "Sample Area, Sample City 400001";
  for (const [words, presses] of [
    [`Other, Flat 3, ${ours}`, ["row"]],
    [`Home Flat 3, ${ours}`, ["row"]],
    [`Flat 3, ${ours} (Office)`, ["row"]],
    [`Near Post Office, ${ours}`, ["row", "confirm"]],
    [`12, Post Office Road, ${ours}`, ["row", "confirm"]],
    [`12, Home Science Road, ${ours}`, ["row", "confirm"]],
  ] as const)
    assert.deepEqual(
      slow(2, 1, card.replace(ours, words)).pressed,
      presses,
      words,
    );
  const titled = card.replace(
    '<div box="0 560',
    '<h2 box="0 552 400 6">Home</h2><div box="0 560',
  );
  assert.notEqual(titled, card);
  assert.deepEqual(slow(2, 1, titled).pressed, ["row"]);
});

test("JioMart confirms only on its map step, never on an address of the user's own that its window still shows", () => {
  const over = "position:fixed;background-color:rgb(255, 255, 255);z-index:10";
  const address = "Flat 3, Sample Area, Sample City 400001";
  const bubble =
    '<p box="80 250 240 40">Please place pin in <b>exact location</b></p>';
  const google = '<div class="gm-style" box="0 50 400 480"></div>';
  const step = (map: string, says = "Confirm Location", more = "") =>
    `<div role="dialog" id="window" box="0 0 400 800" style="${over}">${map}${more}<div box="0 560 400 240"><p box="20 570 300 30">Sample Area, Sample City 400001</p><button type="button" id="confirm" box="20 720 360 50">${says}</button></div></div>`;
  const button = (words: string) =>
    `<button type="button" id="own" box="20 485 340 30">${words}</button>`;
  const go = ({
    own = "",
    late = "",
    add = "",
    map = "",
    next = "",
    stays = false,
    /** What the old list's opacity is, one look after another, once the map is there. */
    fade = [] as number[],
  }) => {
    const fading = [...fade];
    let seen = 1;
    let tapped = 0;
    let done = false;
    const row = `<button type="button" data-later class="AddressListModal__search-result-item" id="row" box="20 200 360 50">Sample Area, Sample City, Maharashtra, India</button>`;
    const result = setUp(
      `<header box="0 0 400 60"><div ${headers.jiomart} id="open" box="20 10 300 40">Delivery to: Other City 400099</div></header><div role="dialog" id="picker" box="0 60 400 740" style="${over}"><input type="text" placeholder="Search for area" box="20 110 360 40"><div class="AddressListModal__search-results" box="0 190 400 100">${row}</div><div id="cards" box="0 400 400 200">${own}</div></div>`,
      "jiomart",
      undefined,
      undefined,
      {
        after: (id, document) => {
          if (id === "row") {
            tapped = 1;
            document
              .querySelector("#picker")
              ?.insertAdjacentHTML("beforeend", map);
          }
          if (id !== "confirm") return;
          seen = Number(
            document.querySelector<HTMLElement>("#old")?.style.opacity || 1,
          );
          document.querySelector("#window")?.remove();
          const place = document.querySelector("#open");
          if (place) place.textContent = "Delivery to: Sample City 400001";
        },
        look: (document) => {
          const cards = document.querySelector("#cards");
          if (late && cards && !cards.childElementCount) cards.innerHTML = late;
          const old = document.querySelector<HTMLElement>("#old");
          if (old && fading.length) old.style.opacity = String(fading.shift());
          if (!tapped || done) return;
          if (add && tapped === 1)
            document
              .querySelector("#card")
              ?.insertAdjacentHTML("beforeend", add);
          if (++tapped < 7 || stays) return;
          done = true;
          document.querySelector("#picker")?.remove();
          document.body.insertAdjacentHTML("beforeend", next);
        },
      },
    );
    return { ...result, seen };
  };
  // The step as the tester saw it, for a guest and for a user whose addresses stood in the window before.
  const card = (called: string, marks = "", inside = "") =>
    `<div id="card" ${marks} box="20 430 340 90"><b box="20 430 340 20">${called}</b> <span box="20 455 340 20">${address}</span>${inside}</div>`;
  for (const map of [google, bubble, google + bubble])
    for (const own of ["", card("Mum", "", button("Deliver here"))]) {
      const { pressed, state } = go({ own, next: step(map) });
      assert.deepEqual(pressed, ["row", "confirm"], map + own);
      assert.equal(state, "synced", map + own);
    }
  // A button on the user's own card, drawn with it or only after our tap, as a result or as a plain box.
  for (const words of ["Confirm location", "Use this location", "Deliver here"])
    for (const called of ["Sample Area", "Mum"])
      for (const marks of [
        "",
        'role="button" class="AddressListModal__search-result-item"',
      ])
        for (const cards of [
          { late: card(called, marks, button(words)) },
          { own: card(called, marks), add: button(words) },
        ])
          for (const map of [
            "",
            '<div class="gm-style" box="0 620 400 100"></div>',
          ]) {
            const name = `${words}, ${called}, ${marks}, ${Object.keys(cards)}, ${map}`;
            assert.deepEqual(
              go({ ...cards, map, stays: true }).pressed,
              ["row"],
              name,
            );
            // And the store's own step is still confirmed afterwards.
            const { pressed, state } = go({ ...cards, next: step(google) });
            assert.deepEqual(pressed, ["row", "confirm"], name);
            assert.equal(state, "synced", name);
          }
  // What is only left over in the map's window, faded out, empty or under the map, holds nothing back.
  const typed = (at: string, style = "") =>
    `<input type="text" value="Sample Area, Sample City" box="${at}" style="${style}">`;
  const result = (at: string, style = "", called = "Mum") =>
    `<div class="AddressListModal__search-result-item" box="${at}" style="${style}">${called}, ${address}</div>`;
  const faded = "opacity:0;pointer-events:none";
  const under = "20 200 340 40";
  const beside = "20 535 340 20";
  for (const next of [
    step(google, undefined, typed(beside, faded) + result(beside, faded)),
    step(google, undefined, result(beside, faded, "Home")),
    step(`<div role="listbox" box="${under}"></div>${google}`),
    step(typed(under) + google),
  ]) {
    const { pressed, state } = go({ next });
    assert.deepEqual(pressed, ["row", "confirm"], next);
    assert.equal(state, "synced", next);
  }
  // While the old list still fades out it counts. Once it is gone, our card is confirmed.
  const fades = go({
    next: step(
      google,
      undefined,
      `<div id="old" style="opacity:1;pointer-events:none">${result(beside, "pointer-events:none", "Home")}</div>`,
    ),
    fade: [0.9, 0.7, 0.5, 0.3, 0.1, 0],
  });
  assert.deepEqual(fades.pressed, ["row", "confirm"]);
  assert.equal(fades.seen, 0);
  assert.equal(fades.state, "synced");
  // What is faded out proves no card either: another place, or none, beside our PIN in the old list.
  const place = `<p box="20 570 300 30">Sample Area, Sample City 400001</p>`;
  const instead = (window: string, inside: string) => {
    const changed = window.replace(place, inside);
    assert.notEqual(changed, window);
    return changed;
  };
  const old = `<div data-testid="saved-address-1" box="20 610 300 30" style="${faded}">Home, ${address}</div>`;
  for (const says of ["Flat 9, Other Area, Other City", "Delivering here"]) {
    const next = instead(
      step(google),
      `<p box="20 570 300 30">${says}</p>${old}`,
    );
    assert.deepEqual(go({ next }).pressed, ["row"], says);
  }
  // The user's own card, its "Home" hidden from a tap, in a window that has only begun to fade in.
  const own = instead(
    step(google),
    `<div data-testid="saved-address-1" aria-hidden="true" box="20 610 300 30">Home</div><p box="20 570 300 30">${address}</p>`,
  );
  for (const opacity of [0.05, 1])
    assert.deepEqual(
      go({ next: own.replace(over, `${over};opacity:${opacity}`) }).pressed,
      ["row"],
      `opacity ${opacity}`,
    );
  // No map, other words, a list with rows, our search or a heading over saved addresses: not its map step. Nor is its
  // question again.
  for (const next of [
    step(result(under) + google),
    step(google, undefined, typed(beside)),
    step(google, undefined, result(beside, "opacity:0", "Home")),
    // A mark without words, as beside an address: whose it is can't be told.
    step(google, undefined, `<div role="radio" box="${beside}"></div>`),
    `<div role="dialog" box="0 300 400 500" style="${over}"><h2 box="20 310 300 30">Select your location</h2><button type="button" id="manual" box="20 460 300 40">Select manually</button></div>`,
    step(""),
    step(google, "Deliver here"),
    step(google, "Use this location"),
    step(google, undefined, '<h3 box="0 535 400 20">Saved addresses</h3>'),
    step(
      google,
      undefined,
      `<div class="AddressListModal__search-result-item" box="20 535 340 20">Mum, ${address}</div>`,
    ),
  ]) {
    const { pressed, state } = go({ next });
    assert.deepEqual(pressed, ["row"], next);
    assert.equal(state, "manual", next);
  }
});

test("JioMart's row named by its stage is our area's stage, if it is the only one, and only our PIN confirms it", () => {
  const over = "position:fixed;background-color:rgb(255, 255, 255);z-index:10";
  const rest = "Bengaluru, Karnataka, India";
  const go = (
    rows: readonly (readonly [string, string])[],
    {
      locality = "Indiranagar 1st Stage, Bengaluru",
      pin = "560038",
      /** What stands in the window before anything is typed. */
      own = "",
    } = {},
  ) =>
    setUp(
      `<header box="0 0 400 60"><div ${headers.jiomart} id="open" box="20 10 300 40">Delivery to: Other City 400001</div></header><div role="dialog" id="picker" box="0 60 400 740" style="${over}"><p box="20 70 300 30">Select delivery location</p><input type="text" placeholder="Search for area, landmark or pincode" box="20 110 360 40">${own}<div class="AddressListModal__search-results" box="0 190 400 600"></div></div>`,
      "jiomart",
      locality,
      undefined,
      {
        target: { pin: "560038" },
        look: (document) => {
          const results = document.querySelector(
            ".AddressListModal__search-results",
          );
          if (
            !results ||
            results.innerHTML ||
            !document.querySelector("input")?.value
          )
            return;
          results.innerHTML = rows
            .map(([name, place], i) => {
              const top = 200 + i * 60;
              return `<button type="button" class="AddressListModal__search-result-item" id="row${i}" box="20 ${top} 360 50"><span class="AddressListModal__search-result-title" id="row${i}" box="20 ${top} 360 20">${name}</span> <span class="AddressListModal__search-result-description" id="row${i}" box="20 ${top + 25} 360 20">${place}</span></button>`;
            })
            .join("");
        },
        after: (id, document) => {
          if (id.startsWith("row")) {
            document.querySelector("#picker")?.remove();
            document.body.insertAdjacentHTML(
              "beforeend",
              `<div role="dialog" id="window" box="0 0 400 800" style="${over}"><div class="gm-style" box="0 50 400 500"></div><div box="0 560 400 240"><p box="20 570 300 30">Sample Road, Indiranagar</p><p box="20 600 300 30">Bengaluru, Karnataka ${pin}</p><button type="button" id="confirm" box="20 720 360 50">Confirm Location</button></div></div>`,
            );
          }
          if (id !== "confirm") return;
          document.querySelector("#window")?.remove();
          const header = document.querySelector("#open");
          if (header) header.textContent = `Delivery to: Bengaluru ${pin}`;
        },
      },
    );
  /** The shape of the list seen at the store, 24 Dec 2026, with made-up names for the words that weren't kept. */
  const others = [
    ["1st Stage", `Sample Nagar, Stage 1, Indiranagar, ${rest}`],
    ["Indiranagar", `Made Up Test Road, Stage 1, Indiranagar, ${rest}`],
    ["Sample Road", `Test 2nd Stage, 1st Stage, Indiranagar, ${rest}`],
    ["Test Sample Road", `Test I Stage, 1st Stage, Indiranagar, ${rest}`],
  ] as const;
  const stage = ["Stage 1", `Indiranagar, ${rest}`] as const;
  const nth = ["1st Stage", `Indiranagar, ${rest}`] as const;
  const full = ["Indiranagar 1st Stage", rest] as const;
  for (const own of [stage, nth]) {
    const { pressed, state } = go([own, ...others]);
    assert.deepEqual(pressed, ["row0", "confirm"], own[0]);
    assert.equal(state, "synced", own[0]);
    assert.equal(go([...others, own]).pressed[0], "row4", own[0]);
  }
  // Written the other way round by the user.
  assert.deepEqual(
    go([stage], { locality: "Indiranagar Stage 1, Bengaluru" }).pressed,
    ["row0", "confirm"],
  );
  // The full name is still taken first, as ever.
  assert.equal(go([stage, nth, full]).pressed[0], "row2");
  // Two rows named by the stage: which one is ours can't be told.
  for (const rows of [
    others,
    [stage, nth],
    [stage, stage],
    ...[
      ["2nd Stage", `Indiranagar, ${rest}`],
      ["Stage 2", `Indiranagar, ${rest}`],
      ["Stage 11", `Indiranagar, ${rest}`],
      ["Stage I", `Indiranagar, ${rest}`],
      ["Stage", `Indiranagar, ${rest}`],
      ["Indiranagar 2nd Stage", rest],
      ["Indiranagar", `2nd Stage, ${rest}`],
      ["Test 1st Stage", `Indiranagar, ${rest}`],
      ["Stage 1", `Sample Nagar, ${rest}`],
      ["Stage 1", rest],
      ["Stage 1", `Indiranagar, 2nd Stage, ${rest}`],
      ["Stage 1", `Indiranagar, Sample Nagar, ${rest}`],
      ["Stage 1", `Indiranagar Market, ${rest}`],
      ["Stage 1", "Indiranagar, Mysuru, Karnataka, India"],
      ["Stage 1", "Indiranagar, Bengaluru, Kerala, India"],
      ["Stage 1", `Indiranagar, ${rest} 560075`],
      ["Stage 1…", `Indiranagar, ${rest}`],
      ["Home", `Stage 1, Indiranagar, ${rest}`],
      ["Mum", `Stage 1, Indiranagar, ${rest}`],
    ].map((row) => [row as [string, string]]),
  ]) {
    const { pressed, state } = go(rows);
    assert.deepEqual(pressed, [], JSON.stringify(rows));
    assert.equal(state, "manual", JSON.stringify(rows));
  }
  // The same address stood there before we typed: it is the user's own.
  for (const name of ["", "<i>Home</i>"])
    assert.deepEqual(
      go([stage], {
        own: `<div data-testid="address-suggestion" id="own" box="20 155 360 30">${name}<b>Stage 1</b><p>Indiranagar, ${rest}</p></div>`,
      }).pressed,
      [],
    );
  // An area without a stage, or another stage, never takes the row.
  for (const locality of [
    "Indiranagar, Bengaluru",
    "Indiranagar 2nd Stage, Bengaluru",
    "Domlur 1st Stage, Bengaluru",
  ])
    assert.deepEqual(go([stage], { locality }).pressed, [], locality);
  // JioMart puts the row at another PIN: its map isn't confirmed.
  const elsewhere = go([stage], { pin: "560075" });
  assert.deepEqual(elsewhere.pressed, ["row0"]);
  assert.equal(elsewhere.state, "manual");
});

test("JioMart's place is searched by area and city, and its first row of that name is taken and confirmed", () => {
  const over = "position:fixed;background-color:rgb(255, 255, 255);z-index:10";
  const rest = "Gurugram, Haryana, India";
  const card = `<div role="dialog" id="window" box="0 0 400 800" style="${over}"><p box="20 10 300 30">Choose your delivery address</p><div class="gm-style" box="0 50 400 500"></div><div box="0 560 400 240"><p box="20 570 300 30">DLF Phase 1</p><p box="20 600 300 30">Gurugram, Haryana 122002</p><button type="button" id="confirm" box="20 720 360 50">Confirm Location</button></div></div>`;
  const search = (
    named: readonly (readonly [string, string])[],
    field = 'type="text" placeholder="Search for area, landmark or pincode"',
    /** A row that stands in the window before anything is typed. */
    own = "",
    /** What the box of saved addresses holds once something is typed. */
    ownLater = "",
  ) => {
    let typed = "";
    const list = (rows: readonly (readonly [string, string])[]) =>
      rows
        .map(
          ([name, place], i) =>
            `<button type="button" class="AddressListModal__search-result-item" id="row${i}" box="20 ${200 + i * 60} 360 50"><span class="AddressListModal__search-result-title" id="row${i}" box="20 ${200 + i * 60} 360 20">${name}</span> <span class="AddressListModal__search-result-description" id="row${i}" box="20 ${225 + i * 60} 360 20">${place}</span></button>`,
        )
        .join("");
    const result = setUp(
      `<header box="0 0 400 60"><div ${headers.jiomart} id="open" box="20 10 300 40">Delivery to: Other City 400001</div></header><div role="dialog" id="picker" box="0 60 400 740" style="${over}"><p box="20 70 300 30">Select delivery location</p><input ${field} box="20 110 360 40">${own}<div class="AddressListModal__search-results" box="0 190 400 600"></div></div>`,
      "jiomart",
      "DLF Phase 1, Gurugram",
      undefined,
      {
        target: { pin: "122002" },
        look: (document) => {
          const { value = "" } = document.querySelector("input") ?? {};
          const results = document.querySelector(
            ".AddressListModal__search-results",
          );
          if (!results || !value || typed) return;
          typed = value;
          const saved = document.querySelector("#saved");
          if (saved) saved.innerHTML = ownLater;
          // Its search for a PIN knows no area of that name.
          results.innerHTML = list(
            value === "122002" && !named.some(([name]) => name === value)
              ? [
                  ["122002, Gurugram, Haryana, India", ""],
                  ["DLF Phase 2", `${rest} 122002`],
                ]
              : named,
          );
        },
        after: (id, document) => {
          if (id.startsWith("row")) {
            document.querySelector("#picker")?.remove();
            document.body.insertAdjacentHTML("beforeend", card);
          }
          if (id !== "confirm") return;
          document.querySelector("#window")?.remove();
          const header = document.querySelector("#open");
          if (header)
            header.textContent = "Delivery to: Gurugram, Haryana 122002";
        },
      },
    );
    return { ...result, typed };
  };
  const ours = [
    ["DLF Phase 1", `Sector 26, ${rest}`],
    ["DLF Phase 1", `Block B, ${rest}`],
  ] as const;
  const { typed, pressed, state } = search(ours);
  assert.equal(typed, "DLF Phase 1, Gurugram");
  assert.deepEqual(pressed, ["row0", "confirm"]);
  assert.equal(state, "synced");
  for (const wrong of [
    ["DLF Phase 1 Market", rest],
    ["DLF Phase 10", rest],
    ["DLF Phase 1", "Sector 26, Noida, Uttar Pradesh, India"],
    ["DLF Phase 1", `Manesar, ${rest}`],
    ["DLF Phase 1", `Sector 26, ${rest} 122009`],
    ["Home", `DLF Phase 1, ${rest}`],
  ] as const) {
    const name = wrong.join();
    assert.deepEqual(search([wrong]).pressed, [], name);
    assert.equal(search([wrong, ...ours]).pressed[0], "row1", name);
  }
  // A saved address with our area's name stood there before.
  const own = `<div data-testid="address-suggestion" id="own" box="20 155 360 30">DLF Phase 1, Sector 24, ${rest}</div>`;
  assert.deepEqual(search([], undefined, own).pressed, []);
  assert.equal(search(ours, undefined, own).pressed[0], "row0");
  // Also when its label, its distance or its last words changed while we typed, or when it comes late.
  const saved = (inside: string, before = "") =>
    `${before}<div data-testid="address-suggestion" id="own" box="20 160 360 25">${inside}</div>`;
  const lines = (after = "") =>
    `<b>DLF Phase 1</b><p>Sector 24, Gurugram, Haryana${after}</p>`;
  for (const [before, now] of [
    [saved(`${lines()}<i>2 km</i>`), saved(lines())],
    [saved(`<i>Home</i>${lines()}`), saved(lines())],
    [saved(`<i>2 km</i>${lines()}`), saved(lines())],
    [saved(lines()), saved(lines(" 122002"))],
    [saved(lines(", India")), saved(lines())],
    // The city under its other name, both times.
    [
      saved(`${lines()}<i>2 km</i>`).replace("Gurugram", "Gurgaon"),
      saved(lines()).replace("Gurugram", "Gurgaon"),
    ],
    ["", saved(lines(), '<p box="20 152 360 6">Saved addresses</p>')],
    ["", saved(lines(), '<i box="20 152 360 6">Home</i>')],
  ] as const) {
    const box = (inside: string) =>
      `<div id="saved" box="0 151 400 38">${inside}</div>`;
    const pressed = (rows: Parameters<typeof search>[0]) =>
      search(rows, undefined, box(before), now).pressed;
    assert.deepEqual(pressed([]), [], before + now);
    assert.deepEqual(pressed(ours), ["row0", "confirm"], before + now);
  }
  // A field that takes numbers only still gets the PIN.
  const numbers = 'type="tel" placeholder="Enter pincode"';
  assert.equal(search(ours, numbers).typed, "122002");
  // Of several rows with that PIN the one in our city is taken.
  const pins = [
    ["122002", "Noida, Uttar Pradesh, India"],
    ["122002", rest],
  ] as const;
  assert.deepEqual(search(pins, numbers).pressed, ["row1", "confirm"]);
});

test("Zepto's last window stays the user's when it asks for more beside its box, over split words or around its line, or names more than our place", () => {
  const fixed = (inside: string) =>
    `<div box="0 640 400 60" style="position:fixed;z-index:25;background-color:rgb(255, 255, 255)">${inside}</div>`;
  const last = '<button id="last" box="20 720 360 50">Confirm Action</button>';
  for (const opts of [
    { button: `${last}</div>${fixed("By going on you accept the terms")}` },
    { button: `${last}</div>${fixed("Place your order now")}` },
    {
      button: `${last}</div>${fixed('<input type="checkbox" box="20 650 20 20">')}`,
    },
    { more: '<p box="20 600 300 30">P<b>ay</b> now</p>' },
    { more: '<p box="20 600 300 30"><b>Or</b>der now</p>' },
    { more: '<p box="20 600 300 30">T&amp;C apply</p>' },
    { more: '<p box="20 600 300 30">Rs. 25</p>' },
    { more: '<p box="20 600 300 30">Set as default address</p>' },
    ...[
      "House / Flat / Block No.",
      "House number",
      "Receiver",
      "Complete address",
      "Address details",
      "Landmark",
      "Phone number",
      "Mobile number",
    ].map((said) => ({ more: `<p box="20 600 300 30">${said}</p>` })),
    { line: "Place <b>Order will be delivered here</b>" },
    { line: "<b>Order will be delivered here</b> after that" },
    { line: "Order will be delivered here<br>after that" },
    { button: last.replaceAll("button", "a").replace("<a", '<a href="/x"') },
    // A town that is on no list of cities, behind our city or before it.
    {
      address: "Block B, Sample Area, Sample City, Other Town, Maharashtra",
    },
    {
      address: "Block B, Sample Area, Other Town, Sample City, Maharashtra",
    },
  ]) {
    const { pressed, state } = zeptoMap(opts);
    assert.deepEqual(pressed, ["row"], JSON.stringify(opts));
    assert.doesNotMatch(`${state}`, /synced|mapped/, JSON.stringify(opts));
  }
  // A name that is cut off may be a longer one.
  assert.doesNotMatch(`${zeptoMap({ after: "Block B…" }).state}`, /mapped/);
});

test('Zepto\'s "Confirm & Continue" is left to the user, whatever its window says', () => {
  const button =
    '<button id="last" box="20 720 360 50">Confirm &amp; Continue</button>';
  for (const opts of [{}, { address: "Block B, Sample Area, Sample City" }]) {
    const { pressed, state } = zeptoMap({ button, ...opts });
    assert.deepEqual(pressed, ["row"]);
    assert.equal(state, "manual");
  }
  for (const asks of [uBlock[1], "1-52, U Block, Gurgaon, Gurugram, HR, India"])
    assert.deepEqual(
      splitRun([uBlock], uHeader, { asks, button: "Confirm &amp; Continue" }),
      [["row0"], "manual"],
      asks,
    );
});

test("Instamart's long wait ends when an unmarked sheet with words covers the page, not for a loading screen", () => {
  const over = (inside: string, box = "0 250 400 550", position = "fixed") =>
    `<div box="${box}" style="position:${position};z-index:10;background-color:rgb(255, 255, 255)">${inside}</div>`;
  const dim =
    '<div box="0 0 400 800" style="position:fixed;z-index:5;background-color:rgba(0, 0, 0, 0.5)"></div>';
  const blank = '<div box="0 0 400 400"></div>';
  const words = '<p box="20 100 300 30">Search for "Nachos"</p>';
  const sheet = "<p>Pick a plan to go on</p><button>Go</button>";
  for (const [name, page] of [
    ["on an empty page", blank + over(sheet)],
    ["on a page with words", words + over(sheet)],
    ["over the whole screen", words + over(sheet, "0 0 400 800")],
    ["only absolute", words + over(sheet, "0 200 400 600", "absolute")],
    ["beside what dims the page", words + dim + over(sheet, "0 420 400 380")],
  ] as const) {
    const { state, looks, pressed } = setUp(page, "instamart");
    assert.equal(state, "manual", name);
    assert.ok(looks < 40, `${name}: ${looks}`);
    assert.deepEqual(pressed, []);
  }
  for (const [name, page] of [
    ["nothing", blank],
    ["words of the page itself", words],
    ["a layer without words", words + over("", "0 0 400 800")],
    ["what only dims the page", words + dim],
    ["a loading screen that says so", words + over("<p>Loading…</p>")],
    ["a bar at the bottom", blank + over("Get the app", "0 700 400 100")],
    ["the store's page in a placed box", over(words, "0 0 400 800")],
  ] as const) {
    const { state, looks } = setUp(page, "instamart");
    assert.equal(state, "no-header", name);
    assert.ok(looks >= 200, `${name}: ${looks}`);
  }
});

test("none of those pages ends as synced under its sheet, at any store", () => {
  for (const provider of PROVIDERS_HERE)
    for (const words of [
      "Security check. Complete the puzzle",
      "Accept our terms to go on",
      'Login to continue<input type="tel" box="20 300 300 40">',
    ])
      for (const position of ["fixed", "absolute"])
        assert.notEqual(
          looked(
            provider,
            `<div box="0 200 400 600" style="position:${position};z-index:10;background-color:rgb(255, 255, 255)">${words}</div>`,
          ),
          "synced",
          `${provider} ${position} ${words}`,
        );
});

test("a tick box, a switch, a form's send, an offer or a way out of the store is never pressed", () => {
  const ours = "Sample Area, Sample City 400001";
  const opener = (provider: Provider, inside: string) =>
    `<header box="0 0 400 60">${inside.replace("OPEN", `${headers[provider]} id="open" box="20 10 300 40"`)}</header>`;
  for (const provider of PROVIDERS_HERE) {
    for (const [name, words] of [
      ["tick box in it", '<input type="checkbox">'],
      ["switch in it", '<span role="switch"></span>'],
    ])
      assert.deepEqual(
        setUp(listed(provider, ours, words), provider).pressed,
        [],
        `${provider} ${name}`,
      );
    for (const row of [
      `<label>${listed(provider, ours)}</label>`,
      `<a href="https://play.example.com/app">${listed(provider, ours)}</a>`,
      `<a href="market://details">${listed(provider, ours)}</a>`,
      `<form>${listed(provider, ours)}</form>`,
    ])
      assert.deepEqual(setUp(row, provider).pressed, [], `${provider} ${row}`);
  }
  for (const provider of [
    "zepto",
    "bigbasket",
    "amazon-now",
    "flipkart-minutes",
  ] as const)
    for (const inside of [
      "<label><div OPEN>Select location</div></label>",
      '<div OPEN role="checkbox">Select location</div>',
      "<form><button OPEN>Select location</button></form>",
      '<a href="https://play.example.com/app"><div OPEN>Select location</div></a>',
      "<div OPEN>Select location<input type='radio'></div>",
      "<div OPEN>Get the app</div>",
    ])
      assert.deepEqual(
        setUp(opener(provider, inside), provider).pressed,
        [],
        `${provider} ${inside}`,
      );
});

/** JioMart confirms on its map only: after our row its list and its search give way to one. */
const listGoes = (provider: Provider) => ({
  after: (id: string, document: Document) => {
    const row = document.querySelector("#row");
    if (provider !== "jiomart" || id !== "row" || !row) return;
    document.querySelector("input")?.remove();
    row.outerHTML = '<div class="gm-style" box="20 300 300 60"></div>';
  },
});

test("BigBasket and JioMart confirm only a card that shows our place", () => {
  const sheet = (inside: string) =>
    `<div role="dialog" box="0 250 400 550" style="position:fixed;z-index:10;background-color:rgb(255, 255, 255)"><input type="text" placeholder="Search delivery location" box="20 260 300 30">${inside}</div>`;
  const row = (provider: Provider) =>
    `<div data-testid="location-suggestion" id="row" box="20 300 300 60">${provider === "bigbasket" ? "400001, Sample Area, Sample City, India" : "Sample Area, Sample City 400001"}</div>`;
  const card = (words: string) =>
    `<div box="20 400 300 100"><p data-later box="20 400 300 30">${words}</p><button type="button" id="confirm" box="20 450 200 40">Confirm Location</button></div>`;
  for (const provider of ["bigbasket", "jiomart"] as const) {
    const pressed = (words: string) =>
      setUp(
        guestAt(provider) + sheet(row(provider) + card(words)),
        provider,
        undefined,
        undefined,
        listGoes(provider),
      ).pressed;
    assert.deepEqual(
      pressed("Sample Area, Sample City 400001"),
      ["row", "confirm"],
      provider,
    );
    assert.deepEqual(pressed("Other Area, Sample City"), ["row"], provider);
  }
});

test("BigBasket and JioMart confirm our place under a map with a bubble on its middle", () => {
  const map = (words: string) =>
    `<div id="map" box="0 0 400 800" style="position:fixed;z-index:20;background-color:rgb(255, 255, 255)"><div class="gm-style" box="0 100 400 450"></div><p box="80 250 240 150" style="position:absolute;z-index:25">Your order will be delivered here</p><div box="0 560 400 230"><p box="20 600 360 80">${words}</p><button id="confirm" box="20 720 360 50">Confirm Location</button></div></div>`;
  const ours = "Sample Area, Sample City 400001";
  for (const provider of ["bigbasket", "jiomart"] as const)
    for (const [words, pressed] of [
      [ours, ["row", "confirm"]],
      ["Sample Area, Sample City", ["row"]],
      ["Other Area, Other City 400002", ["row"]],
      [`${ours}, not 400002`, ["row"]],
      [`${ours}. By going on you accept the terms`, ["row"]],
    ] as const)
      assert.deepEqual(
        setUp(listed(provider, ours), provider, undefined, undefined, {
          after: (id, document) => {
            if (id === "row")
              document.body.insertAdjacentHTML("beforeend", map(words));
          },
        }).pressed,
        pressed,
        `${provider} ${words}`,
      );
});

test("BigBasket's and JioMart's map: what its card asks, and what only looks like our card", () => {
  const ours = "Sample Area, Sample City 400001";
  const button = (attrs = "") =>
    `<button id="confirm" ${attrs} box="20 720 360 50">Confirm Location</button>`;
  const card = (words: string, inside = button()) =>
    `<div box="0 560 400 230"><p box="20 600 360 80">${words}</p>${inside}</div>`;
  const map = (inside: string, attrs = "") =>
    `<div ${attrs} box="0 0 400 800" style="position:fixed;z-index:20;background-color:rgb(255, 255, 255)"><div class="gm-style" box="0 100 400 450"><a box="360 530 30 15">Terms</a></div><p box="80 250 240 150" style="position:absolute;z-index:25">Your order will be delivered here</p>${inside}</div>`;
  const elsewhere = '<p box="20 600 360 80">Other Area, Other City</p>';
  for (const provider of ["bigbasket", "jiomart"] as const)
    for (const [name, page, presses] of [
      ["ours", map(card(ours)), true],
      ["marked as a dialog", map(card(ours), 'role="dialog"'), true],
      [
        "a label that repeats the button",
        map(card(ours, button('aria-label="Confirm Location"'))),
        true,
      ],
      [
        "a box around the button marked as one",
        map(card(ours, `<div role="button">${button()}</div>`)),
        true,
      ],
      ["a sign-in", map(card(`${ours}. Sign in to save it`)), false],
      ["a code", map(card(`${ours}. Enter OTP`)), false],
      ["a fee", map(card(`${ours}. Delivery fee \u20B940`)), false],
      ["an order", map(card(`${ours}. Continue order`)), false],
      [
        "a label that says something else",
        map(card(ours, button('aria-label="Pay now"'))),
        false,
      ],
      [
        "a tick box",
        map(card(ours, `<input type="checkbox">${button()}`)),
        false,
      ],
      [
        "terms beside the card",
        map(`${card(ours)}<p box="0 780 400 20">You accept the terms</p>`),
        false,
      ],
      [
        "our PIN only in the page's header",
        `<div box="0 0 400 800"><header box="0 0 400 60"><div ${headers[provider]} box="20 10 300 40">Deliver to 400001</div></header>${elsewhere}${button()}</div>`,
        false,
      ],
      [
        "our PIN only in a row of the list",
        map(
          `<div data-testid="location-suggestion" box="0 62 400 30">${ours}</div>${elsewhere}${button()}`,
        ),
        false,
      ],
    ] as const)
      assert.deepEqual(
        setUp(listed(provider, ours), provider, undefined, undefined, {
          after: (id, document) => {
            if (id === "row")
              document.body.innerHTML = guestAt(provider) + page;
          },
        }).pressed,
        presses ? ["row", "confirm"] : ["row"],
        `${provider} ${name}`,
      );
});

test("a page held still under the map is no sheet: its footer's terms don't stop our card", () => {
  const ours = "Sample Area, Sample City 400001";
  const held = "position:fixed";
  for (const provider of ["bigbasket", "jiomart"] as const) {
    const map =
      provider === "jiomart"
        ? '<div class="gm-style" box="0 60 400 480"></div>'
        : "";
    const page = `<header box="0 0 400 60">${guestAt(provider)}<div ${headers[provider]} box="20 10 300 40">Deliver to 400002</div></header><footer box="0 780 400 20">Terms and policy <input type="checkbox"></footer><div box="0 0 400 800" style="position:fixed;z-index:20;background-color:rgb(255, 255, 255)">${map}<div box="0 560 400 230"><p box="20 600 360 80">${ours}</p><button id="confirm" box="20 720 360 50">Confirm Location</button></div></div>`;
    for (const root of [false, true])
      assert.deepEqual(
        setUp(listed(provider, ours), provider, undefined, undefined, {
          after: (id, document) => {
            if (id !== "row") return;
            if (!root) document.body.setAttribute("style", held);
            document.body.innerHTML = root
              ? `<div box="0 0 400 800" style="${held}">${page}</div>`
              : page;
          },
        }).pressed,
        ["row", "confirm"],
        `${provider} ${root}`,
      );
  }
});

test("a header that shows our PIN ends nothing while the store still asks to confirm it", () => {
  for (const provider of ["bigbasket", "jiomart"] as const) {
    let looks = 0;
    const { pressed, state } = setUp(
      listed(provider, "Sample Area, Sample City 400001"),
      provider,
      undefined,
      undefined,
      {
        after: (id, document) => {
          if (id === "row") {
            looks = 1;
            document.body.innerHTML = `<header box="0 0 400 60">${guestAt(provider)}<div ${headers[provider]} box="20 10 300 40">Deliver to 400001</div></header><div id="map" box="0 60 400 740" style="position:fixed;z-index:20;background-color:rgb(255, 255, 255)">${provider === "jiomart" ? '<p box="80 250 240 40">Please place pin in exact location</p>' : ""}<p id="card" box="20 600 360 80">Loading</p><button id="confirm" box="20 720 360 50">Confirm Location</button></div>`;
          } else document.getElementById("map")?.remove();
        },
        look: (document) => {
          const card = document.getElementById("card");
          if (looks && ++looks > 5 && card)
            card.textContent = "Sample Area, Sample City 400001";
        },
      },
    );
    assert.deepEqual(pressed, ["row", "confirm"], provider);
    assert.equal(state, "synced", provider);
  }
});

test("no store's card is confirmed that agrees, orders or costs, or that shows another PIN", () => {
  const ours = "Sample Area, Sample City 400001";
  const card = (provider: Provider, words: string) =>
    listed(provider, ours).replace(
      /<\/div>$/,
      `<div box="20 400 300 100"><p data-later box="20 400 300 30">${words}</p><button type="button" id="confirm" box="20 450 200 40">Confirm location</button></div></div>`,
    );
  for (const provider of PROVIDERS_HERE) {
    for (const words of [ours, `Your order comes here: ${ours}`])
      assert.deepEqual(
        setUp(
          card(provider, words),
          provider,
          undefined,
          undefined,
          listGoes(provider),
        ).pressed,
        // Blinkit takes a row at once and Zepto has its own "Confirm Action": this button is on a saved address.
        ["blinkit", "zepto"].includes(provider)
          ? rowAt(provider)
          : rowAt(provider, "confirm"),
        `${provider} ${words}`,
      );
    for (const words of [
      `${ours}. By going on you accept the terms`,
      `${ours}. I agree to the policy`,
      `Pay \u20B9200 and order for ${ours}`,
      `${ours}. Tap to order`,
      `${ours}. Place your order`,
      `Buy for ${ours}`,
      `Checkout to ${ours}`,
      `Purchase for ${ours}`,
      "Other Area, Other City 400002",
      `${ours}, not 400002`,
    ]) {
      const result = setUp(
        card(provider, words),
        provider,
        undefined,
        undefined,
        listGoes(provider),
      );
      assert.deepEqual(result.pressed, rowAt(provider), `${provider} ${words}`);
      assert.equal(result.state, leftAlone(provider), `${provider} ${words}`);
    }
  }
});

test("a button that sends a form it stands outside of is never pressed", () => {
  const form = '<form id="f"></form>';
  const ours = "Sample Area, Sample City 400001";
  const button = (provider: Provider, attrs: string) =>
    form +
    listed(provider, ours).replace(
      /<div ((?:class|data-testid)="[^"]+" id="row"[^>]*)>(.*?)<\/div>/,
      `<button ${attrs} $1>$2</button>`,
    );
  for (const provider of PROVIDERS_HERE) {
    assert.deepEqual(
      setUp(button(provider, 'type="button" form="f"'), provider).pressed,
      rowAt(provider),
      provider,
    );
    assert.deepEqual(
      setUp(button(provider, 'form="f"'), provider).pressed,
      [],
      provider,
    );
    const opener = (attrs: string) =>
      `${form}<header box="0 0 400 60"><button ${attrs} box="20 10 300 40"><div ${headers[provider]} id="open" box="20 10 300 40">Select location</div></button></header>`;
    // The first press falls on the button around it, so only whether there is one counts.
    assert.notEqual(
      setUp(opener('type="button" form="f"'), provider).pressed.length,
      0,
      provider,
    );
    assert.deepEqual(setUp(opener('form="f"'), provider).pressed, [], provider);
  }
  const sheet = (inside: string) =>
    `${form}<div role="dialog" box="0 250 400 550" style="position:fixed;z-index:10;background-color:rgb(255, 255, 255)">${inside}</div>`;
  for (const [store, inside] of [
    [
      "jiomart",
      '<button form="f" id="step" box="20 500 300 40">Select manually</button>',
    ],
    [
      "instamart",
      '<input type="tel" placeholder="Enter pincode" box="20 300 300 40"><button form="f" id="step" box="20 500 300 40">Apply</button>',
    ],
  ] as const) {
    assert.deepEqual(setUp(sheet(inside), store).pressed, [], inside);
    assert.deepEqual(
      setUp(sheet(inside.replace('form="f"', 'type="button" form="f"')), store)
        .pressed,
      ["step"],
      inside,
    );
  }
});

test("more words of a check end the step on a page without products, at every store", () => {
  for (const provider of PROVIDERS_HERE)
    for (const words of [
      "Confirm you're not a bot",
      "I am not a robot",
      "Drag the slider to the right",
      "Checking your browser",
    ])
      assert.equal(
        looked(provider, `<p box="20 300 300 40">${words}</p>`),
        "captcha",
        `${provider} ${words}`,
      );
});

test("a word anywhere in the row leaves it unpressed, though the store marks only the address line", () => {
  const ours = "Sample Area, Sample City 400001";
  const around: [string, (line: string) => string][] = [
    ...["Order now", "You agree to the terms", "Edit", "Pay now"].flatMap(
      (words): [string, (line: string) => string][] => [
        [
          words,
          (line) =>
            `<div box="0 295 400 200">${line}<span box="20 400 300 30">${words}</span></div>`,
        ],
        [
          `${words}, a box further out`,
          (line) =>
            `<div box="0 295 400 200"><div box="0 295 400 200"><p box="20 370 300 20">Asha</p>${line}</div><span box="20 400 300 30">${words}</span></div>`,
        ],
        [
          `${words}, beside a tag`,
          (line) =>
            `<div box="0 295 400 200"><p box="20 370 300 20">Saved address</p>${line}<span box="20 400 300 30">${words}</span></div>`,
        ],
        [
          `${words}, as a label`,
          (line) =>
            `<div aria-label="${words}" box="0 295 400 200">${line}</div>`,
        ],
      ],
    ),
  ];
  const free: [string, (line: string) => string][] = [
    ["nothing", (line) => `<div box="0 295 400 200">${line}</div>`],
    [
      "a name and what the row does",
      (line) =>
        `<div box="0 295 400 200"><p box="20 370 300 20">Asha, Home</p>${line}<span box="20 400 300 30">Deliver here</span></div>`,
    ],
    [
      "another address that can be edited",
      (line) =>
        `<div box="0 295 400 200"><div box="0 295 400 70">${line}</div><div box="0 380 400 100"><p box="20 390 300 30">Other Area, Other City 400002</p><span box="20 430 300 30">Edit</span></div></div>`,
    ],
  ];
  for (const provider of PROVIDERS_HERE)
    for (const [cases, pressed] of [
      [around, []],
      [free, rowAt(provider)],
    ] as const)
      for (const [name, wrap] of cases)
        assert.deepEqual(
          setUp(
            listed(provider, ours).replace(
              /<div (?:class|data-testid)="[^"]+" id="row"[^>]*>.*?<\/div>/,
              wrap,
            ),
            provider,
          ).pressed,
          // At these stores "Home" beside it makes it one of the user's own.
          ["instamart", "jiomart", "zepto", "blinkit", "bigbasket"].includes(
            provider,
          ) && name.startsWith("a name")
            ? []
            : pressed,
          `${provider} ${name}`,
        );
  // Minutes' own list marks nothing, and what stands there before we type is the user's own.
  for (const cases of [around, free])
    for (const [name, wrap] of cases)
      assert.deepEqual(
        setUp(
          `<section box="0 200 400 500"><input placeholder="Search by area, street name, pin code" box="20 210 300 30"><p box="20 260 300 30">Saved addresses</p>${wrap(`<div id="row" box="20 300 300 60">${ours}</div>`)}</section>`,
          "flipkart-minutes",
          undefined,
          "/hyperlocal-preview-page",
        ).pressed,
        [],
        `Minutes' own list ${name}`,
      );
});

test("the sheet around a confirm or an Apply button speaks for it, too", () => {
  const ours = "Sample Area, Sample City 400001";
  const costly = [
    "Checkout. Total ₹200",
    "By confirming you agree to our terms",
    "Place your order",
    "Confirm your order",
    "Enter the code to pay",
  ];
  // BigBasket's window for the location, and then a sheet whose card shows our place.
  const mapped = (words: string) =>
    setUp(
      `<header box="0 0 400 60">${guestAt("bigbasket")}<div ${headers.bigbasket} box="20 10 300 40">Select Location</div></header><div id="ask" role="alertdialog" box="0 250 400 300" style="position:fixed;z-index:10;background-color:rgb(255, 255, 255)">Allow bigbasket to detect the current location of this device for quick browsing and checkout experience.<button type="button" id="allow" box="200 450 100 40">Allow</button></div>`,
      "bigbasket",
      undefined,
      "/",
      {
        target: { hasPoint: true, placed: true },
        navigator: standIn(),
        after: (id, document) => {
          if (id !== "allow") return;
          document.querySelector("#ask")?.remove();
          document.body.insertAdjacentHTML(
            "beforeend",
            `<div role="dialog" box="0 250 400 550" style="position:fixed;z-index:10;background-color:rgb(255, 255, 255)"><p box="20 260 300 30">${words}</p><div box="20 400 300 200"><p box="20 400 300 30">${ours}</p><button type="button" id="confirm" box="20 500 300 40">Confirm</button></div></div>`,
          );
        },
      },
    ).pressed.includes("confirm");
  assert.equal(mapped("Delivery location"), true);
  for (const words of [...costly, "Deliver to Other City 400002"])
    assert.equal(mapped(words), false, `confirm: ${words}`);
  const typed = (provider: Provider, words: string) =>
    setUp(
      `<header box="0 0 400 60"><div ${headers[provider]} box="20 10 300 40">Select location</div></header><div role="dialog" box="0 250 400 550" style="position:fixed;z-index:10;background-color:rgb(255, 255, 255)"><p box="20 260 300 30">${words}</p><input type="tel" placeholder="Enter pincode" box="20 300 300 40"><button type="button" id="apply" box="20 500 300 40">Apply</button></div>`,
      provider,
    ).pressed.includes("apply");
  // The place shown until now has another PIN: that holds nothing.
  assert.equal(typed("instamart", "Now: 400002"), true);
  for (const words of costly)
    assert.equal(typed("instamart", words), false, words);
  // These answer what is typed: no such button was seen there.
  for (const provider of [
    "bigbasket",
    "jiomart",
    "blinkit",
    "zepto",
  ] as const) {
    assert.equal(typed(provider, "Now: 400002"), false, provider);
  }
});

test("a moved page's header with our PIN beside a label is our place, beside other words it is not", () => {
  const moved = (provider: Provider, place: string) =>
    looked(
      provider,
      `<header box="0 0 400 60"><div ${headers[provider]} box="20 10 300 40">${place}</div></header>`,
      false,
      "/item/1",
      true,
    );
  for (const provider of PROVIDERS_HERE.filter((p) => p !== "instamart")) {
    // Blinkit's header has to name our area too. Without it nothing is confirmed, and the user is asked.
    const blinkit = provider === "blinkit";
    for (const place of ["Pincode: 122009", "Deliver to 122009 Change"])
      assert.equal(
        moved(provider, place),
        blinkit ? "unknown" : "synced",
        `${provider} ${place}`,
      );
    // Another sector than our Sector 5: BigBasket's line goes to the user as a question, too.
    assert.equal(
      moved(provider, "Sector 9, Gurugram 122009"),
      blinkit || provider === "bigbasket" ? "unknown" : "manual",
      `${provider} Sector 9`,
    );
    for (const place of [
      // A name and another area under our PIN look alike: the user says whether this is the place.
      "Deliver to Rahul - Gurugram 122009",
      "Deliver to Sohna Road - Gurugram 122009",
    ])
      assert.equal(
        moved(provider, place),
        blinkit ? "unknown" : "manual",
        `${provider} ${place}`,
      );
  }
});

/** BigBasket's location question as recorded, with what stands beside it. */
function question(options: {
  target?: object;
  navigator?: object;
  words?: string;
  button?: string;
  role?: string;
  around?: string;
}) {
  const real = test.mock.fn();
  const {
    words = "",
    button = "Allow",
    role = 'role="alertdialog"',
    around = "",
    navigator = standIn(),
  } = options;
  const result = setUp(
    `<div${around && ' role="dialog"'} box="0 200 400 400">${around}<div ${role} box="0 250 400 300" style="position:fixed;z-index:10;background-color:rgb(255, 255, 255)">Allow bigbasket to detect the current location of this device for quick browsing and checkout experience.${words}<button id="block" box="20 450 100 40">Block</button><button id="allow" box="200 450 100 40">${button}</button></div></div>`,
    "bigbasket",
    "Sample Area, Sample City",
    "/",
    {
      navigator,
      target: { hasPoint: true, placed: true, ...options.target },
    },
  );
  return { ...result, real };
}

test("before BigBasket's Allow is pressed, the app hears the share and the choice", () => {
  const { heard, pressed } = question({});
  assert.deepEqual(pressed, ["allow"]);
  assert.ok(heard.some((text) => text.startsWith("shared:")));
  assert.ok(heard.includes("choosing"));
});

test("BigBasket's Allow is pressed once, only within the user's limits", () => {
  assert.deepEqual(question({}).pressed, ["allow"]);
  const no: [string, Parameters<typeof question>[0]][] = [
    ["no place just set", { target: { placed: false } }],
    ["Done or a look", { target: { check: true } }],
    ["pressed before a reload", { target: { shared: "0" } }],
    ["no chosen point", { target: { hasPoint: false } }],
    [
      "the phone's position in place",
      { navigator: { geolocation: { getCurrentPosition: () => {} } } },
    ],
    ["no geolocation", { navigator: {} }],
    ["terms beside it", { words: "<p>By allowing you accept the terms</p>" }],
    ["notifications", { words: "<p>Get notifications about offers</p>" }],
    ["ordering", { words: "<p>Order faster</p>" }],
    ["an app", { words: "<p>Better on the app</p>" }],
    ["an address list", { words: savedList(savedHome) }],
    ["anything else", { words: "<p>Welcome</p>" }],
    ["a tick box", { words: '<input type="checkbox" aria-label="News">' }],
    ["a title", { words: '<span title="Accept our terms"></span>' }],
    ["a placeholder", { words: '<input placeholder="Get offers">' }],
    ["a value", { words: '<input type="button" value="Accept terms">' }],
    ["a tick box without words", { words: '<input type="checkbox">' }],
    [
      "words only the eye gets",
      { words: '<p aria-hidden="true">Turn on notifications</p>' },
    ],
    ["a frame", { words: '<iframe src="https://example.com/"></iframe>' }],
    ["a switch without words", { words: '<span role="switch"></span>' }],
    ["Yes", { button: "Yes" }],
    ["other words", { button: "Allow all" }],
    ["no dialog", { role: "" }],
    ["words in a dialog around it", { around: "<p>Turn on notifications</p>" }],
  ];
  for (const [why, options] of no)
    assert.deepEqual(question(options).pressed, [], why);
  // Not pressed means the user's to tap, at once.
  assert.equal(question({ target: { placed: false } }).state, "manual");
});

/** The slow look after the user's own pick: one header text for each look. */
function watched(
  provider: Provider,
  texts: string[],
  { path = "/", over = "" } = {},
) {
  const page = layout(
    `<header box="0 0 400 60"><div ${headers[provider]} box="20 10 300 40">Select location</div></header>${over}<input box="20 100 300 40" placeholder="Search"><button box="20 200 300 40">Select location</button>`,
  );
  const chip = page.document.querySelector("header div");
  assert.ok(chip);
  const posted: string[] = [];
  const touched = test.mock.fn();
  for (const type of ["click", "input", "change"])
    page.document.addEventListener(type, touched, true);
  const window = {
    ReactNativeWebView: { postMessage: (text: string) => posted.push(text) },
  };
  const timers: (() => void)[] = [];
  runInNewContext(locationScript, {
    ...page,
    window,
    top: window,
    location: {
      href: `https://example.com${path}`,
      origin: "https://example.com",
      pathname: path,
    },
    target: {
      provider,
      pin: "122009",
      locality: "Sector 5, Gurugram",
      url: "https://example.com/",
      origin: "https://example.com",
      paths: ["/"],
      token: "test",
      watch: true,
    },
    setTimeout: (fn: () => void) => timers.push(fn),
  });
  const after: number[] = [];
  for (const text of texts) {
    chip.textContent = text;
    timers.shift()?.();
    after.push(posted.length);
  }
  assert.equal(touched.mock.callCount(), 0, "the look pressed or typed");
  return {
    states: posted.map((text) => text.replace("thriftto-location:test:", "")),
    after,
  };
}

test("after a pick, Zepto's open list proves nothing, though no dialog marks it", () => {
  const proven = "Sector 5, Gurugram, Haryana 122009";
  assert.deepEqual(
    watched("zepto", [proven, proven, proven], {
      over: '<div data-testid="address-modal" box="0 320 400 480">Your places</div>',
    }).states,
    [],
  );
});

for (const provider of PROVIDERS)
  test(`after a pick, ${provider}'s own header proves the place without Done`, () => {
    const proven = "Sector 5, Gurugram, Haryana 122009";
    // Two looks alike, and then it has said so once.
    const picked = watched(provider, [
      "Select location",
      proven,
      proven,
      proven,
    ]);
    assert.deepEqual(picked.states, ["synced"]);
    assert.deepEqual(picked.after, [0, 0, 1, 1]);
    for (const texts of [
      [proven, "Tower B", proven, "Tower B"],
      ["Tower B", "Tower B", "Tower B"],
      [
        "Sector 9, Gurugram, Haryana 122018",
        "Sector 9, Gurugram, Haryana 122018",
      ],
    ])
      assert.deepEqual(watched(provider, texts).states, [], texts.join("|"));
    // A list still open, or a page where no place is chosen, is not read.
    assert.deepEqual(
      watched(provider, [proven, proven, proven], {
        over: '<div role="dialog" box="0 320 400 480"><input placeholder="Search for area"></div>',
      }).states,
      [],
    );
    assert.deepEqual(
      watched(provider, [proven, proven, proven], { path: "/item/1" }).states,
      [],
    );
  });

const overPage =
  'style="position:fixed;z-index:10;background-color:rgb(255, 255, 255)"';

test("a window that puts terms to the user is not answered at BigBasket, JioMart and Blinkit", () => {
  const over = `box="0 200 400 600" ${overPage}`;
  const p = (words: string) => `<p box="20 250 300 40">${words}</p>`;
  const button = (says: string) =>
    `<button type="button" id="on" box="20 400 200 40">${says}</button>`;
  const web = button("Continue with web");
  const manually = button("Select manually");
  const windows: [string, Provider, (words: string) => string][] = [
    // Its advert for the app, with the one way past it.
    [
      "bigbasket",
      "bigbasket",
      (words) =>
        `<div class="chakra-modal__content" ${over}>${p(words)}${web}</div>`,
    ],
    [
      "bigbasket, words outside its content",
      "bigbasket",
      (words) =>
        `<div role="dialog" ${over}><div class="chakra-modal__content" box="0 300 400 300">${web}</div>${p(words)}</div>`,
    ],
    [
      "bigbasket, words in the box around its marked content",
      "bigbasket",
      (words) =>
        `<div ${over}><section role="dialog" class="chakra-modal__content" box="0 300 400 300">${web}</section>${p(words)}</div>`,
    ],
    [
      "jiomart, marked",
      "jiomart",
      (words) => `<div role="dialog" ${over}>${p(words)}${manually}</div>`,
    ],
    [
      "jiomart, with a header of its own",
      "jiomart",
      (words) =>
        `<div role="dialog" ${over}><header>Your place</header>${p(words)}${manually}</div>`,
    ],
    [
      "jiomart, fixed only",
      "jiomart",
      (words) =>
        `<div ${over}>${p(words)}<div box="0 390 400 60">${manually}</div></div>`,
    ],
    [
      "jiomart, neither marked nor fixed",
      "jiomart",
      (words) =>
        `<div box="0 200 400 600">${p(words)}<div box="0 390 400 60">${manually}</div></div>`,
    ],
    [
      "jiomart, words in the outer of two dialogs",
      "jiomart",
      (words) =>
        `<div role="dialog" ${over}><div role="dialog" box="0 300 400 300">${manually}</div>${p(words)}</div>`,
    ],
    [
      "blinkit, its app offer",
      "blinkit",
      (words) =>
        `<div ${over}>${p("Download the app now")}${p(words)}${button("Continue on web")}</div>`,
    ],
    [
      "blinkit, its question",
      "blinkit",
      (words) =>
        `<div class="GetLocationModal__Wrapper" ${over}>${p(words)}${manually}</div>`,
    ],
  ];
  const wrong: string[] = [];
  for (const [why, provider, page] of windows) {
    const pressed = (words: string, beside = "") =>
      setUp(page(words) + beside, provider).pressed;
    // The page's own small print, and a bar about cookies beside the window, ask nothing here.
    // One without a mark is asked again while it stays open.
    for (const beside of [
      "",
      '<footer box="0 60 400 20">Terms, privacy and data policies. Signing up</footer>',
      `<div box="0 760 400 40" style="position:fixed;z-index:9;background-color:rgb(255, 255, 255)">We use cookies. Acceptance and cookie policies</div>`,
    ])
      assert.ok(
        pressed("Get the app for Better experience", beside).includes("on"),
        `${why}: ${beside}`,
      );
    for (const words of [
      "By continuing you agree to our Terms and Conditions",
      "By continuing you consent to our Privacy Policy",
      "By proceeding, T&amp;Cs apply",
      "T&amp;C apply",
      "TnC",
      "Terms apply",
      "By continuing, you acknowledge the T&amp;C and Privacy Notice",
      "You acknowledge this",
      "Conditions of use",
      "See our privacy notice",
      "By proceeding you go on with our rules",
      "Data policies",
      "Your continued use means acceptance",
      "By signing up you get offers",
    ])
      if (pressed(words).length) wrong.push(`${why}: ${words}`);
  }
  assert.deepEqual(wrong, []);
});

test("no card is confirmed beside words that put terms to the user", () => {
  const ours = "Sample Area, Sample City 400001";
  const pressed = (words: string, beside = "") =>
    setUp(
      beside +
        listed("bigbasket", ours).replace(
          /<\/div>$/,
          `<div box="20 400 300 100"><p data-later box="20 400 300 30">${words}</p><button type="button" id="confirm" box="20 450 200 40">Confirm location</button></div></div>`,
        ),
      "bigbasket",
    ).pressed;
  // The page's own small print beside the window asks nothing.
  for (const beside of [
    "",
    '<footer box="0 60 400 20">Terms, acceptance and policies</footer>',
    '<div box="0 760 400 40" style="position:fixed;z-index:9;background-color:rgb(255, 255, 255)">We use cookies. Cookie policies</div>',
  ])
    assert.deepEqual(pressed(ours, beside), ["row", "confirm"], beside);
  for (const words of [
    "T&amp;Cs apply",
    "T&amp;C apply",
    "You acknowledge this",
    "Conditions of use",
    "Privacy notice",
    "Data policies",
    "Your continued use means acceptance",
  ])
    assert.deepEqual(pressed(`${ours}. ${words}`), ["row"], words);
});

for (const provider of ["instamart", "zepto"] as const)
  test(`${provider}: a saved address that stood there stays the user's, whatever is drawn beside it after the typing`, () => {
    const flat = "12 Fifth Main, Sample Area, Sample City, Maharashtra 400001";
    const row = (id: string, lines: string[], top = 300) =>
      `<div data-testid="address-suggestion" id="${id}" box="20 ${top} 300 60">${lines.map((line, at) => `<p box="20 ${top + 20 * at} 300 20">${line}</p>`).join("")}</div>`;
    const area = "Sample Area";
    const pressed = (now: string, header = "Other Area", there = "") => {
      const page = setUp(
        `<header box="0 0 400 60"><div ${headers[provider]} id="open" box="20 10 300 40">${header}</div></header><div role="dialog" id="sheet" box="0 200 400 600" style="position:fixed;z-index:10;background-color:rgb(255, 255, 255)"><input id="field" type="text" placeholder="Search delivery location" box="20 210 300 30"><div id="list" box="0 240 400 500">${there}</div></div>`,
        provider,
        undefined,
        "/",
        {
          before: (_, document) => {
            const list = document.querySelector("#list");
            if (!document.querySelector("input")?.value || !list?.id) return;
            list.removeAttribute("id");
            list.innerHTML = now;
          },
        },
      );
      return page.pressed.filter((id) => id !== "open");
    };
    const saved = row("saved", [area, flat]);
    const ours = row("result", [area, "Sample City, Maharashtra 400001"], 500);
    assert.deepEqual(pressed(ours), ["result"]);
    for (const word of [
      "2.3 km",
      "2.3 kms",
      "500 m",
      "500 metres",
      "1 kilometre away",
      "Selected",
      "Default",
      // Words no list of ours knows: they weren't there before, the address was.
      "Currently selected",
      "Default address",
      "Selected address",
      "Nearest",
      "Recently used",
      "Delivering here",
      "500 mtrs",
      "2.3 km from you",
      "1 hr",
    ])
      for (const lines of [
        [area, `${word} · ${flat}`],
        [area, `${word} ${flat}`],
        [area, word, flat],
        [area, flat, word],
      ]) {
        const again = row("saved", lines);
        assert.deepEqual(pressed(again, undefined, saved), [], again);
        assert.deepEqual(pressed(again + ours, undefined, saved), [], again);
      }
    // The address stood there without the name that is drawn over it now, with our area in it and without.
    for (const address of [flat, "12 Fifth Main, Sample City 400001"]) {
      const bare = row("saved", [address]);
      const again = row("saved", [area, address]);
      assert.deepEqual(pressed(again, undefined, bare), [], address);
      assert.deepEqual(pressed(again + ours, undefined, bare), [], address);
    }
    // Our result shares only its area and city with an address that stood there: it is still pressed.
    assert.deepEqual(pressed(ours, undefined, row("saved", ["Asha", flat])), [
      "result",
    ]);
    // One line drawn as two.
    const one = row("saved", [`${area}, ${flat}`]);
    assert.deepEqual(pressed(saved, undefined, one), []);
    // The user's own address in the header, drawn in the list, too.
    const header = `<p>${area}</p><p>${flat.replace(" 400001", "")}</p>`;
    assert.deepEqual(pressed(saved, header), []);
  });

test("Instamart: our area with its sector in the header is no address of the user's, and our result is pressed", () => {
  const lines = (rest: string, top = 500) =>
    `<p box="20 ${top} 300 20">DLF Phase 5</p><p box="20 ${top + 20} 300 20">${rest}</p>`;
  const pressed = (header: string, rest: string) =>
    setUp(
      `<header box="0 0 400 60"><div ${headers.instamart} id="open" box="20 10 300 40">${header}</div></header>${searchWindow(`<div data-testid="location-suggestion" id="result" box="20 500 300 60">${lines(rest)}</div>`)}`,
      "instamart",
      "DLF Phase 5, Sector 43, Gurugram",
      "/",
      { target: { pin: "122002" } },
    ).pressed.filter((id) => id !== "open");
  const result = "Sector 43, Gurugram, Haryana 122002";
  for (const header of [
    "Sector 43, Gurugram, Haryana 122099",
    "Sector 43, Gurugram, Har…",
    "Sector 43, Gurugram, Haryana",
  ])
    assert.deepEqual(pressed(lines(header, 10), result), ["result"], header);
  // With a street it is the user's own address.
  const own = "12 Fifth Main, Sector 43, Gurugram, Haryana";
  assert.deepEqual(pressed(lines(own, 10), `${own} 122002`), []);
});

for (const provider of ["instamart", "zepto"] as const)
  test(`${provider}: our result with its sector is pressed, though the area alone stood there before`, () => {
    const row = (id: string, lines: string[], top: number) =>
      `<div data-testid="address-suggestion" id="${id}" box="20 ${top} 300 60">${lines.map((line, at) => `<p box="20 ${top + 20 * at} 300 20">${line}</p>`).join("")}</div>`;
    const area = "DLF Phase 1";
    const city = "Gurugram, Haryana, India";
    const pressed = (now: string, there: string, header = "Other Area") =>
      setUp(
        `<header box="0 0 400 60"><div ${headers[provider]} id="open" box="20 10 300 40">${header}</div></header>${searchWindow(`<div id="list" box="0 240 400 500">${there}</div>`)}`,
        provider,
        "DLF Phase 1, Sector 26, Gurugram",
        "/",
        {
          target: { pin: "122002" },
          before: (_, document) => {
            const list = document.querySelector("#list");
            if (!document.querySelector("input")?.value || !list?.id) return;
            list.removeAttribute("id");
            list.innerHTML = now;
          },
        },
      ).pressed.filter((id) => id !== "open");
    for (const lines of [
      [area, `Sector 26, ${city}`],
      [`${area}, Sector 26`, city],
      [`${area}, Sector 26, ${city}`],
    ]) {
      const ours = row("result", lines, 500);
      for (const there of [
        [area],
        [area, "Gurugram, Haryana"],
        ["Asha", `${area}, Gurugram`],
        ["DLF", city],
        ["Phase 1", city],
      ]) {
        const old = row("old", there, 300);
        const said = `${lines.join(" / ")} after ${there.join(" / ")}`;
        assert.deepEqual(pressed(ours, old), ["result"], said);
      }
      // The header's place of now.
      for (const header of [area, `<p>${area}</p><p>Gurugram, Haryana</p>`])
        assert.deepEqual(pressed(ours, "", header), ["result"], header);
    }
    // With a street it is the user's own address, whatever new word is drawn beside it.
    const flat = `12 Fifth Main, Sector 26, ${city}`;
    const saved = row("old", [area, flat], 300);
    for (const lines of [
      [area, flat],
      [area, `Nearest ${flat}`],
      [area, "Currently selected", flat],
    ])
      assert.deepEqual(pressed(row("old", lines, 300), saved), []);
  });

/** A window with a search field, and what stands in it once something is typed. */
const searchWindow = (inside: string, field = 'type="text"') =>
  `<div role="dialog" box="0 200 400 600" ${overPage}><input ${field} placeholder="Search delivery location" box="20 210 300 30">${inside}</div>`;
const flatOf = "12 Fifth Main, Sample Area, Sample City, Maharashtra 400001";

test("JioMart: when the PIN is typed, an address of the user's own is no search result", () => {
  // Typed without a city, the PIN is what is searched for.
  const pressed = (inside: string) =>
    setUp(searchWindow(inside), "jiomart", "Sample Area").pressed;
  const result =
    '<div class="AddressListModal__search-results" box="0 450 400 300"><div id="result" data-later class="AddressListModal__search-result-item" box="20 500 300 60"><p class="AddressListModal__search-result-title" box="20 500 300 20">400001</p><p class="AddressListModal__search-result-description" box="20 525 300 20">Sample City, Maharashtra</p></div></div>';
  assert.deepEqual(pressed(result), ["result"]);
  const row = (name: string, attrs = "") =>
    `<div role="option" id="own" ${attrs} box="20 300 300 60">${name && `<b>${name}</b>`}<p>${flatOf}</p></div>`;
  for (const [why, inside] of [
    [
      "under its heading",
      `<h3 box="20 250 300 20">Saved addresses</h3>${row("")}`,
    ],
    ["with a label, late", row("Home", "data-later")],
    // Drawn only after typing, so its heading alone tells it.
    ...[
      "Saved addresses",
      "Saved places",
      "Your addresses",
      "Your saved places",
      "My addresses",
      "Recent addresses",
      "Recently used",
      "Delivery addresses",
    ].flatMap((heading) =>
      ["", "Asha"].map((name) => [
        `late under "${heading}", "${name}"`,
        `<h3 data-later box="20 250 300 20">${heading}</h3>${row(name, "data-later")}`,
      ]),
    ),
    // It stood there before we typed.
    ...["", "Home", "Asha", "Hotel", "Friends and Family"].map((name) => [
      `there before, "${name}"`,
      row(name),
    ]),
  ] as [string, string][]) {
    assert.deepEqual(pressed(inside), [], why);
    // Beside a result it is never the one that is pressed.
    assert.ok(!pressed(inside + result).includes("own"), why);
  }
});

test("after a PIN is typed, no button is pressed at Blinkit, Zepto and JioMart, whatever stands beside it", () => {
  const wrong: string[] = [];
  const field =
    '<input type="tel" placeholder="Enter pincode" box="20 210 300 30">';
  for (const provider of ["blinkit", "zepto", "jiomart"] as const)
    for (const says of [
      "Confirm",
      "Confirm location",
      "Confirm address",
      "Submit",
      "Submit address",
      "Apply location",
      "Go",
      "Use this location",
      "Deliver here",
      // No record shows a button for the PIN alone either.
      "Apply",
      "Check",
      "Search",
    ]) {
      const button = `<button type="button" id="take" box="20 400 200 40">${says}</button>`;
      const inside = (own: string) =>
        `<div role="dialog" box="0 200 400 600" ${overPage}>${field}${own}${button}</div>`;
      for (const [why, page] of [
        ["nothing", inside("")],
        [
          "ours",
          inside(
            `<h3 box="20 250 300 20">Saved addresses</h3><div box="20 300 300 60"><b>Home</b> ${flatOf}</div>`,
          ),
        ],
        [
          "a label",
          inside(
            '<div box="20 300 300 60"><b box="20 300 300 20">Home</b><p box="20 325 300 20">Other Area</p></div>',
          ),
        ],
        [
          "an address without a digit",
          inside(
            '<p box="20 300 300 20">Asha</p><p box="20 325 300 20">Rose Villa, Other Area</p>',
          ),
        ],
        [
          "a name alone",
          inside('<p box="20 300 300 20">Friends and Family</p>'),
        ],
        [
          "a card outside the field's box",
          `<div box="0 60 400 100"><p box="20 70 300 20">Home, 12 Fifth Main, Other Area</p></div><div box="0 200 400 600">${field}${button}</div>`,
        ],
      ] as const) {
        const { pressed, state } = setUp(page, provider);
        if (pressed.length) wrong.push(`${provider}, ${says}, ${why}`);
        if (state === "synced")
          wrong.push(`${provider}, ${says}, ${why}: synced`);
      }
    }
  assert.deepEqual(wrong, []);
});

test('after our own row at Zepto, no button but its own "Confirm Action" is pressed', () => {
  const wrong: string[] = [];
  const p = (words: string, y = 300) => `<p box="20 ${y} 300 20">${words}</p>`;
  for (const button of [
    "Confirm location",
    "Use this location",
    "Deliver here",
  ])
    for (const [why, card] of [
      ["our place alone", p("Sample Area, Sample City 400001")],
      ["nothing yet", ""],
      [
        "under its heading",
        `<h3 box="20 250 300 20">Saved addresses</h3>${p(flatOf)}`,
      ],
      ["with a label", p("Home") + p(flatOf, 325)],
      ["a name of its own", p("Asha") + p(flatOf, 325)],
      [
        "a name of its own, elsewhere",
        p("Asha") + p("12 Fifth Main, Other Area, Other City", 325),
      ],
    ] as const) {
      const { pressed, state } = setUp(
        listed("zepto", "Sample Area, Sample City 400001"),
        "zepto",
        undefined,
        undefined,
        {
          // The sheet the store puts in the list's place once our row is pressed.
          after: (id, document) => {
            if (id !== "row") return;
            document.querySelector("[role=dialog]")?.remove();
            document.body.insertAdjacentHTML(
              "beforeend",
              `<div role="dialog" box="0 200 400 600" ${overPage}>${card}<button type="button" id="take" box="20 400 200 40">${button}</button></div>`,
            );
          },
        },
      );
      // "manual" is the app's "Finish location".
      if (pressed.join() !== "row" || state !== "manual")
        wrong.push(`${button}, ${why}: ${pressed} ${state}`);
    }
  assert.deepEqual(wrong, []);
});

for (const provider of ["instamart", "zepto"] as const)
  test(`${provider}: an address of the user's own that is drawn late, under a name of its own, is no search result`, () => {
    const row = (name: string, address: string, top = 300, id = "row") =>
      `<div id="${id}" data-testid="location-suggestion" box="20 ${top} 300 60"><b box="20 ${top} 300 20">${name}</b><p box="20 ${top + 25} 300 20">${address}</p></div>`;
    const pressed = (inside: string) =>
      setUp(searchWindow(inside), provider).pressed;
    assert.deepEqual(
      pressed(row("Sample Area", "Sample City, Maharashtra 400001")),
      ["row"],
    );
    const ours = row(
      "Sample Area",
      "Sample City, Maharashtra 400001",
      400,
      "result",
    );
    const address = "Sample Area, Sample City, Maharashtra 400001";
    for (const label of ["Home", "Friends and Family", "Hotel", "Asha"])
      for (const [how, own] of [
        ["in the row", row(label, flatOf)],
        ["over our area", row(label, address)],
        [
          "beside the marked line",
          `<div box="20 270 300 90"><b box="20 270 300 20">${label}</b><div id="row" data-testid="location-suggestion" box="20 300 300 60">${address}</div></div>`,
        ],
      ] as const) {
        assert.deepEqual(pressed(own), [], `${label} ${how}`);
        // The row beside it may be a saved one, too, whatever its name. "Home" was always known to be no result.
        assert.deepEqual(
          pressed(own + ours),
          label === "Home" ? ["result"] : [],
          `${label} ${how}`,
        );
      }
    // Under a heading of the list, alone and as one of several.
    const own = row("Sample Area", flatOf);
    const other = row("Asha", flatOf, 500);
    for (const heading of [
      "Your addresses",
      "Your addresses (2)",
      "My addresses",
      "Recent addresses",
      "Recently used",
      "Saved places",
      "Delivery addresses",
      "Address book",
    ])
      for (const list of [own, own + other])
        assert.deepEqual(
          pressed(`<h3 box="20 250 300 20">${heading}</h3>${list}`),
          [],
          `${heading} ${list}`,
        );
    assert.deepEqual(pressed(own + other), [], "without a heading");
    // How far away it is before its name, and the typed letters marked in it, make it no other row.
    for (const name of [
      '<i box="20 300 300 20">2.3 km</i><b box="20 300 300 20">Sample Area</b>',
      '<b box="20 300 300 20">Sample Area</b><i box="20 300 300 20">2.3 km</i>',
      '<b box="20 300 300 20"><mark>Sample</mark> Area</b>',
    ])
      assert.deepEqual(
        pressed(
          row("Sample Area", "Sample City, Maharashtra 400001").replace(
            '<b box="20 300 300 20">Sample Area</b>',
            name,
          ),
        ),
        ["row"],
        name,
      );
  });

test("JioMart's question that opens as a dialog from the header is answered with 'Select manually'", () => {
  const white = "position:fixed;background-color:rgb(255, 255, 255);z-index:10";
  const ask = (mark: string) =>
    `<div ${mark} id="ask" box="0 300 400 500" style="${white}"><h2 box="20 310 300 30">Select your location</h2><p box="20 350 300 30">Please enable location permission</p><button id="mine" box="20 400 300 40">Use my location</button><button id="manual" box="20 460 300 40">Select manually</button></div>`;
  const picker = `<div role="dialog" id="picker" box="0 60 400 740" style="${white}"><p box="20 70 300 30">Select delivery location</p><input type="text" placeholder="Search for area, landmark or pincode" box="20 110 360 40"></div>`;
  // Without the mark the question is answered, so this is about the mark alone.
  for (const mark of ["", 'role="dialog"']) {
    const { pressed } = setUp(
      `<header box="0 0 400 60"><div ${headers.jiomart} id="open" box="20 10 300 40">Delivery to: Other City 400001</div></header><main box="0 60 400 740"><p box="20 700 300 30">Milk ₹30</p></main>`,
      "jiomart",
      "DLF Phase 1, Gurugram",
      undefined,
      {
        target: { pin: "122002" },
        after: (id, document) => {
          if (id === "open")
            document.body.insertAdjacentHTML("beforeend", ask(mark));
          if (id !== "manual") return;
          document.querySelector("#ask")?.remove();
          document.body.insertAdjacentHTML("beforeend", picker);
        },
      },
    );
    assert.deepEqual(pressed.slice(0, 2), ["open", "manual"], mark);
  }
});
