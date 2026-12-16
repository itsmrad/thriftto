export const indianPin = /^[1-9][0-9]{5}$/;
export type Area = {
  pin: string;
  point?: Coordinates;
  locality?: string;
  label?: string;
  unit?: string;
};

export function restoreArea(raw: string | null): Area | undefined {
  if (!raw) return;
  if (indianPin.test(raw)) return { pin: raw };
  try {
    const area = JSON.parse(raw);
    if (typeof area?.pin !== "string" || !indianPin.test(area.pin)) return;
    const result: Area = { pin: area.pin };
    const point = indiaPoint(area.point);
    if (point) result.point = point;
    for (const key of ["locality", "label", "unit"] as const) {
      const text = area[key];
      if (typeof text === "string" && text.trim() && text.length <= 80)
        result[key] = text.trim();
    }
    return result;
  } catch {
    return;
  }
}

export function pinArea(input: string): { pin: string } | string {
  const pin = input.trim();
  return indianPin.test(pin) ? { pin } : "Enter six digits, starting with 1–9.";
}

export type Coordinates = { latitude: number; longitude: number };
export function indiaPoint(value: unknown): Coordinates | undefined {
  if (!value || typeof value !== "object") return;
  const { latitude, longitude } = value as Coordinates;
  if (
    Number.isFinite(latitude) &&
    Number.isFinite(longitude) &&
    latitude >= 6 &&
    latitude <= 38 &&
    longitude >= 68 &&
    longitude <= 98
  )
    return { latitude, longitude };
}
type Address = { isoCountryCode: string | null; postalCode: string | null };
type Device = {
  foreground: () => boolean;
  enabled: () => Promise<boolean>;
  permit: () => Promise<boolean>;
  position: () => Promise<{ coords: Coordinates }>;
  geocode: (point: Coordinates) => Promise<Address[]>;
};

type Result = { error: string } | { pin: string };

export function detectPin(device: Device, done: (result: Result) => void) {
  let active = true;
  let timer: ReturnType<typeof setTimeout> | undefined;
  function cancel() {
    active = false;
    if (timer !== undefined) clearTimeout(timer);
  }
  function finish(result: Result) {
    if (!active) return;
    cancel();
    done(result);
  }
  function canContinue() {
    if (!active) return false;
    if (device.foreground()) return true;
    finish({ error: "Lookup interrupted. Try again or enter a PIN." });
    return false;
  }

  async function lookup() {
    if (!(await device.enabled()))
      return finish({
        error: "Location services are off. Enter a PIN instead.",
      });
    if (!canContinue()) return;
    if (!(await device.permit()))
      return finish({ error: "Location access denied. Enter a PIN instead." });
    if (!canContinue()) return;
    timer = setTimeout(
      () => finish({ error: "Location timed out. Try again or enter a PIN." }),
      20000,
    );
    const {
      coords: { latitude, longitude },
    } = await device.position();
    if (!canContinue()) return;
    const addresses = await device.geocode({ latitude, longitude });
    if (!canContinue()) return;
    const pin = addresses[0]?.postalCode;
    if (
      typeof pin !== "string" ||
      !indianPin.test(pin) ||
      !addresses.every(
        (address) =>
          address.isoCountryCode === "IN" && address.postalCode === pin,
      )
    )
      return finish({
        error: "Couldn’t identify a single Indian PIN. Enter it manually.",
      });
    finish({ pin });
  }
  void lookup().catch(() =>
    finish({ error: "Location unavailable. Try again or enter a PIN." }),
  );
  return cancel;
}
