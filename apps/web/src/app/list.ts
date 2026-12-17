export type Item = {
  pin: string;
  sku: string;
  name: string;
  observedAt: string;
  offer: string;
};
export type Entry = Item & { quantity: number };

export function changeList(
  items: Entry[],
  item: Item,
  delta: 1 | -1,
  now: number,
) {
  const pin = items[0]?.pin;
  if (pin && item.pin !== pin)
    return `Your list is for PIN ${pin}. Search again to switch to ${item.pin} first.`;
  const age = now - Date.parse(item.observedAt);
  if (delta > 0 && !(age >= 0 && age <= 900_000))
    return "This price is out of date. Search again to refresh it.";
  if (!items.some((row) => row.sku === item.sku))
    return delta > 0 ? [...items, { ...item, quantity: 1 }] : items;
  return items
    .map((row) =>
      row.sku === item.sku
        ? { ...(delta > 0 ? item : row), quantity: row.quantity + delta }
        : row,
    )
    .filter((row) => row.quantity > 0);
}
