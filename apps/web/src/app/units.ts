const rupees = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
});
export const money = (paise: number) => rupees.format(paise / 100);

export function unitPrice(pack: string, pricePaise: number) {
  const parts =
    /^(?:(\d+)\s*[x×]\s*)?(\d+(?:\.\d+)?)\s*(kg|g|gm|grams?|ml|l|ltr|litres?|liters?|pcs?|pieces?|eggs?)(?:\s*[x×]\s*(\d+))?$/i.exec(
      pack.trim(),
    );
  if (!parts || (parts[1] && parts[4])) return;
  const unit = parts[3]?.toLowerCase() ?? "";
  const piece = /^(pc|piece|egg)/.test(unit);
  const size = Number(parts[2]);
  if (piece && !Number.isInteger(size)) return;
  const count = Number(parts[1] ?? parts[4] ?? 1);
  const total =
    size * count * (unit === "kg" || unit.startsWith("l") ? 1000 : 1);
  if (!total || total > Number.MAX_SAFE_INTEGER) return;
  const basis = piece
    ? "piece"
    : unit === "kg" || unit.startsWith("g")
      ? "100 g"
      : "100 ml";
  const paise = (pricePaise * (piece ? 1 : 100)) / total;
  return {
    basis,
    paise,
    text: `${paise < 1 ? "<₹0.01" : money(paise)} / ${basis}`,
  };
}

export function seen(time: string, now: number) {
  const minutes = Math.floor((now - Date.parse(time)) / 60000);
  if (minutes < 0) return "Time unavailable";
  if (!minutes) return "Seen just now";
  if (minutes < 60) return `Seen ${minutes} min ago`;
  if (minutes < 1440) return `Seen ${Math.floor(minutes / 60)} hr ago`;
  return `Seen ${Math.floor(minutes / 1440)} d ago`;
}

/** A price's age in words. Past 15 minutes, or when it isn't fresh, it says that the price is old. */
export function priceAge(time: string, now: number, fresh = true) {
  const text = seen(time, now);
  return fresh && now - Date.parse(time) <= 900_000
    ? text
    : `Price is old, ${text.toLowerCase()}`;
}
