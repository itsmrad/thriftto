import type { Provider } from "./capture";
import { redact } from "./location-trace";

type Target = {
  provider: Provider;
  pin: string;
  locality: string;
  url: string;
  token: string;
  check: boolean;
};
declare const target: Target;

const headers: Record<Provider, string> = {
  blinkit: '[class*="LocationBar__Container"]',
  zepto: '[class*="_location-eta"],[data-testid="user-address"]',
  instamart:
    '[data-testid="address-selector"],[data-testid="delivery-location"],[data-testid="address-bar"]',
  bigbasket: '[class*="AddressDropdown"],[data-testid="addressDropdown"]',
  jiomart: ".DeliverySection__addressCntAndDropdown",
  "amazon-now":
    '[data-testid="address-selection"],[data-testid="delivery-address"],#nav-global-location-popover-link',
  "flipkart-minutes":
    '[data-testid="delivery-pincode"],[data-testid="address-selector"]',
};

function visible(selector: string, root: Element | Document = document) {
  return Array.from(root.querySelectorAll<HTMLElement>(selector)).filter(
    (el) => {
      if (
        el.closest(
          "[hidden],[disabled],[inert],[aria-hidden=true],[aria-disabled=true]",
        )
      )
        return false;
      const box = el.getBoundingClientRect();
      return (
        box.width > 0 &&
        box.height > 0 &&
        el.contains(
          document.elementFromPoint(
            box.left + box.width / 2,
            box.top + box.height / 2,
          ),
        )
      );
    },
  );
}

function words(value: string) {
  return value
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, " ")
    .trim();
}
function matches(el: HTMLElement, saved = false) {
  // biome-ignore lint/performance/useDomNodeTextContent: Hidden addresses are not location evidence.
  const text = words(`${el.innerText} ${el.getAttribute("aria-label") ?? ""}`);
  const pins = text.match(/\b\d{6}\b/g);
  if (pins) return pins.every((pin) => pin === target.pin);
  return (
    !saved &&
    !!words(target.locality) &&
    ` ${text} `.includes(` ${words(target.locality)} `)
  );
}

function sync() {
  const saved =
    target.provider === "amazon-now" || target.provider === "flipkart-minutes";
  const header = `${headers[target.provider]},[data-testid="location-selector"],header [aria-label="Delivery location"]`;
  let opened = false;
  let retried = false;
  let typed = false;
  let selected = false;
  let confirmed = false;
  let stable: HTMLElement | undefined;
  let interrupted = false;
  document.addEventListener(
    "pointerdown",
    () => {
      interrupted = true;
    },
    { once: true, capture: true },
  );
  let ticks = 0;
  let previous = "";
  function post(state: string) {
    (
      window as Window & {
        ReactNativeWebView?: { postMessage: (value: string) => void };
      }
    ).ReactNativeWebView?.postMessage(
      `thriftto-location:${target.token}:${state}`,
    );
  }
  let trace = (step: string, _chosen?: number) => {
    if (__DEV__) post(`trace:${JSON.stringify({ step })}`);
  };
  function finish(state: string) {
    if (__DEV__) trace(state);
    post(state);
  }
  function step() {
    if (window !== top || location.href !== target.url) return;
    if (
      interrupted ||
      ++ticks > 36 ||
      document.querySelector(
        'iframe[src*="captcha"],iframe[src*="challenge"],[id*="captcha" i]',
      )
    )
      return finish("manual");
    if (
      visible(
        "input[type=password],input[autocomplete=one-time-code],input[type=tel]",
      ).length
    )
      return finish("login");
    const chips = visible(header);
    const specific = chips.length > 0;
    if (saved && !chips.length) {
      const delivery = visible(
        'header,[role=banner],#navbar,#nav-main,[aria-label^="Deliver to" i],#glow-ingress-block,#nav-global-location-data-modal-action,[data-testid*="header" i]',
      ).filter((el) => {
        // biome-ignore lint/performance/useDomNodeTextContent: Read rendered delivery labels only.
        const text = `${el.innerText} ${el.getAttribute("aria-label") ?? ""}`;
        return /\bdeliver\s+to\b.{0,110}\b\d{6}\b/is.test(text);
      });
      const leaf = delivery.filter(
        (el) => !delivery.some((other) => other !== el && el.contains(other)),
      );
      if (leaf.length === 1 && leaf[0]) chips.push(leaf[0]);
    }
    const chip = chips.length === 1 ? chips[0] : undefined;
    const dialogs = visible(
      '[role=dialog],[aria-modal=true],dialog[open],[data-testid="address-bottom-sheet"],[data-testid="location-picker"]',
    );
    const fields = visible(
      "input:not([type]),input[type=text],input[type=search]",
    ).filter(
      (el) =>
        /\b(?:location|locality|area|address|landmark|neighbou?rhood|society|apartment)\b/i.test(
          ["placeholder", "aria-label", "data-testid"]
            .map((attr) => el.getAttribute(attr))
            .join(" "),
        ) &&
        !el.closest(
          'form[action*="login"],[autocomplete="street-address"],[autocomplete="address-line1"]',
        ),
    );
    const field = fields[0] as HTMLInputElement | undefined;
    const savedRows = visible(
      '[data-testid="saved-address"],[data-testid="saved-address-option"],[role=dialog] [role=radio]',
    );
    const closed = !dialogs.length && !field && !savedRows.length;
    const matched = !!chip && matches(chip);
    const rows = saved
      ? savedRows
      : visible(
          '[role=listbox] [role=option],[role=dialog] [role=option],[data-testid="location-suggestion"],[data-testid="address-suggestion"],[class*="LocationSearchList__LocationListItem"],.pac-item,[aria-label*="location suggestion" i]',
        );
    if (__DEV__) {
      trace = (step, chosen) => {
        const key = [
          step,
          !!field,
          !!dialogs.length,
          rows.length,
          matched,
        ].join(":");
        if (previous === key) return;
        previous = key;
        const summary = (root?: HTMLElement) =>
          root
            ? [root, ...visible("button,input,[role],[aria-label]", root)]
                .slice(0, 20)
                .map((el) => ({
                  tag: redact(el.tagName, target.pin),
                  role: redact(el.getAttribute("role"), target.pin),
                  aria: redact(el.getAttribute("aria-label"), target.pin),
                  button: el.matches("button,[role=button]")
                    ? redact(el.textContent, target.pin)
                    : "",
                }))
            : [];
        const data = {
          step,
          picker: !closed,
          input: !!field,
          suggestions: rows.length,
          chosen,
          headerMatch: matched,
          header: summary(
            chip ??
              visible('header,[role=banner],nav,[data-testid*="header" i]')[0],
          ),
          pickerNodes: summary(
            dialogs[0] ??
              field?.parentElement ??
              savedRows[0]?.parentElement ??
              undefined,
          ),
        };
        post(`trace:${JSON.stringify(data)}`);
      };
      if (!previous) trace("inspect");
    }
    if (visible('[data-testid*="map" i],.gm-style,.mapboxgl-map').length)
      return finish("manual");
    if (closed && matched) return finish("synced");
    if (target.check || (closed && ticks > 32))
      return finish(
        closed &&
          !chips.some((el) =>
            /\b\d{6}\b/.test(
              `${el.textContent} ${el.getAttribute("aria-label") ?? ""}`,
            ),
          )
          ? "unknown"
          : "manual",
      );
    if (opened && !retried && !typed && !selected && closed && ticks >= 16) {
      opened = false;
      retried = true;
    }
    if (!opened && closed && !selected && !typed) {
      const controls =
        chip && specific
          ? [chip]
          : visible(
              'button,[role="button"],header [aria-label],[aria-label*="location" i],[aria-label*="address" i]',
            ).filter(
              (el) =>
                /^(?:(?:select|choose|set|change|enter|add|update|switch) (?:your )?(?:delivery )?(?:location|address|pin ?code)|deliver to|delivery (?:location|address)|location selector)$/i.test(
                  (
                    el.getAttribute("aria-label") ||
                    el.textContent ||
                    ""
                  ).trim(),
                ) && !el.closest("a,form"),
            );
      if (controls.length === 1 && controls[0]) {
        if (__DEV__) trace("open");
        opened = true;
        controls[0].click();
      }
    } else if (
      !saved &&
      !typed &&
      fields.length === 1 &&
      field &&
      !field.readOnly
    ) {
      typed = true;
      if (__DEV__) trace("type");
      field.focus();
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      )?.set?.call(field, target.locality);
      field.dispatchEvent(new Event("input", { bubbles: true }));
    } else if (
      !selected &&
      (saved || (typed && field?.value === target.locality))
    ) {
      if (__DEV__ && !stable) trace("suggestions");
      const choices = rows.filter((row) => matches(row, saved));
      if (choices.length > 1) return finish("manual");
      const choice = choices[0];
      if (choice && choice === stable) {
        if (
          choice.closest("a,form") ||
          choice.querySelector("button,a,[role=button]") ||
          /\b(edit|delete|remove|add new)\b/i.test(choice.textContent ?? "")
        )
          return finish("manual");
        selected = true;
        if (__DEV__) trace("choose", rows.indexOf(choice));
        choice.click();
      }
      stable = choice;
    } else if (selected && !confirmed && dialogs.length === 1 && dialogs[0]) {
      const buttons = visible(
        "button[type=button],[role=button]",
        dialogs[0],
      ).filter(
        (el) =>
          /^(confirm location|use this location|deliver here)$/i.test(
            el.textContent?.trim() ?? "",
          ) && !el.closest("form,a"),
      );
      if (buttons.length === 1 && buttons[0]) {
        confirmed = true;
        if (__DEV__) trace("confirm");
        buttons[0].click();
      }
    }
    setTimeout(step, 300);
  }
  step();
}
sync();
