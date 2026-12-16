import type { Provider } from "./capture.ts";
import { indianPin } from "./location.ts";

export function canSwitchPin(
  cart: readonly { added: number; uncertain?: boolean }[],
) {
  return cart.every((line) => line.added === 0 && !line.uncertain);
}

export function pinCheck(pin: string, connected: readonly Provider[]) {
  const checked = new Set<Provider>();
  let used = false;
  function ready() {
    return (
      !used &&
      indianPin.test(pin) &&
      connected.length > 0 &&
      connected.every((store) => checked.has(store))
    );
  }
  return {
    ready,
    toggle(store: Provider) {
      if (!used && connected.includes(store) && !checked.delete(store))
        checked.add(store);
      return [...checked];
    },
    consume() {
      if (!ready()) return false;
      used = true;
      return true;
    },
  };
}
