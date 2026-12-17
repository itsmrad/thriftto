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
