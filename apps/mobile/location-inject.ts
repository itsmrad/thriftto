import type { Provider } from "./capture";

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
  const text = words(el.innerText);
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
  function finish(state: string) {
    (
      window as Window & {
        ReactNativeWebView?: { postMessage: (value: string) => void };
      }
    ).ReactNativeWebView?.postMessage(
      `thriftto-location:${target.token}:${state}`,
    );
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
    const chip = chips.length === 1 ? chips[0] : undefined;
    const dialogs = visible(
      '[role=dialog],[aria-modal=true],dialog[open],[data-testid="address-bottom-sheet"],[data-testid="location-picker"]',
    );
    if (visible('[data-testid*="map" i],.gm-style,.mapboxgl-map').length)
      return finish("manual");
    const fields = visible(
      "input:not([type]),input[type=text],input[type=search]",
    ).filter(
      (el) =>
        /\b(?:location|locality|area|address|landmark)\b/i.test(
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
    if (closed && chip && matches(chip)) return finish("synced");
    if (target.check)
      return finish(closed && !chips.length ? "unknown" : "manual");
    if (!opened && closed) {
      const controls = chip
        ? [chip]
        : visible('button,[role="button"],header [aria-label]').filter(
            (el) =>
              /^(?:(?:select|choose|set|change|enter|add|update) (?:your )?(?:delivery )?(?:location|address|pin ?code)|deliver to|delivery location)$/i.test(
                (el.getAttribute("aria-label") || el.textContent || "").trim(),
              ) && !el.closest("a,form"),
          );
      if (controls.length === 1 && controls[0]) {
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
      const rows = saved
        ? savedRows
        : visible(
            '[role=listbox] [role=option],[data-testid="location-suggestion"],[data-testid="address-suggestion"],[class*="LocationSearchList__LocationListItem"]',
          );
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
        buttons[0].click();
      }
    }
    setTimeout(step, 300);
  }
  step();
}
sync();
