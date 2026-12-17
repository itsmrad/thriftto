import {
  candidate,
  mediaUrl,
  type PageRead,
  packText,
  paiseToInr,
  parseInr,
  productName,
  textField,
} from "@thriftto/capture";

export const listings = {
  blinkit: ["POST", "/v1/layout/search"],
  zepto: ["GET", "/_/api/v1/search"],
  bigbasket: ["GET", "/listing-svc/v2/products"],
  jiomart: ["GET", "/ext/vertex/application/api/v1.0/products"],
} as const;
export type ListingStore = keyof typeof listings;

function field(value: unknown, path: string): unknown {
  let node = value;
  for (const key of path.split(".")) {
    if (!node || typeof node !== "object" || !Object.hasOwn(node, key)) return;
    node = (node as Record<string, unknown>)[key];
  }
  return node;
}

function many(value: unknown, key: string): unknown[] {
  const rows = field(value, key);
  return Array.isArray(rows) ? rows.slice(0, 100) : [];
}

function products(store: ListingStore, data: unknown): unknown[] {
  switch (store) {
    case "blinkit":
      return many(data, "response.snippets").map((row) => field(row, "data"));
    case "zepto":
      return many(data, "layout")
        .flatMap((row) => many(row, "data.resolver.data.items"))
        .map((row) => field(row, "productResponse"));
    case "bigbasket":
      return many(data, "tabs").flatMap((tab) =>
        many(tab, "product_info.products"),
      );
    case "jiomart":
      return many(data, "items");
  }
}

function offer(store: ListingStore, row: unknown) {
  const get = (path: string) => field(row, path);
  if (
    get("isSponsored") === true ||
    get("is_sponsored") === true ||
    get("is_ad") === true
  )
    return;
  let id: unknown;
  let label: string | undefined;
  let brand: string | undefined;
  let pack: string | undefined;
  let priceInr: string | undefined;
  let mrpInr: string | undefined;
  let image: unknown;
  let available: unknown;
  let eta = get("eta");
  switch (store) {
    case "blinkit": {
      const item = get("atc_action.add_to_cart.cart_item");
      id =
        get("product_id") ??
        get("meta.product_id") ??
        field(item, "product_id");
      label = textField(get("name.text") ?? get("display_name.text"));
      brand = textField(get("brand_name.text") ?? field(item, "brand"));
      pack = packText(field(item, "unit") ?? get("unit.text"));
      priceInr = parseInr(get("normal_price.text") ?? field(item, "price"));
      mrpInr = parseInr(get("mrp.text") ?? field(item, "mrp"));
      image = get("image.url") ?? field(item, "image_url");
      const stock = get("inventory") ?? field(item, "inventory");
      if (typeof stock === "number") available = stock > 0;
      eta = get("eta_tag.title.text") ?? eta;
      break;
    }
    case "zepto": {
      id = get("productVariant.id");
      label = textField(get("product.name"));
      brand = textField(get("product.brand"));
      pack = packText(get("productVariant.formattedPacksize"));
      priceInr = paiseToInr(
        get("discountedSellingPrice") ?? get("sellingPrice"),
      );
      mrpInr = paiseToInr(get("mrp") ?? get("productVariant.mrp"));
      const path = get("productVariant.images.0.path");
      image =
        typeof path === "string" && /^cms\/product_variant\/[\w.-]+$/.test(path)
          ? `https://cdn.zeptonow.com/production/${path}`
          : get("productVariant.images.0.url");
      const out = get("outOfStock");
      if (typeof out === "boolean") available = !out;
      break;
    }
    case "bigbasket":
      id = get("id");
      brand = textField(get("brand.name"));
      label = textField(get("desc"));
      pack = packText(get("w"));
      priceInr = parseInr(get("pricing.discount.prim_price.sp"));
      mrpInr = parseInr(get("pricing.discount.mrp"));
      image = get("images.0.m") ?? get("images.0.s");
      if (get("availability.not_for_sale") === true) available = false;
      else if (get("availability.avail_status") === "001") available = true;
      break;
    case "jiomart":
      id = get("uid");
      label = textField(get("name"));
      brand = textField(get("brand.name"));
      pack = packText(get("net-quantity-unit")) ?? packText(label);
      if (get("price.effective.min") !== get("price.effective.max")) return;
      priceInr = parseInr(get("price.effective.min"));
      mrpInr = parseInr(get("price.marked.min"));
      image = get("medias.0.url");
      if (get("in_stock_variant") === true) available = true;
      break;
  }
  if (
    !priceInr ||
    !label ||
    !productName(label) ||
    (typeof id !== "string" && typeof id !== "number")
  )
    return;
  const productId = String(id);
  if (
    store === "zepto"
      ? !/^[a-f0-9-]{36}$/.test(productId)
      : !/^\d{1,12}$/.test(productId)
  )
    return;
  const minutes =
    typeof eta === "string" && /^(\d{1,3})\s*min(?:ute)?s?$/i.exec(eta);
  const etaMinutes = minutes ? Number(minutes[1]) : undefined;
  const imageUrl = mediaUrl(store, image);
  return {
    store,
    productId,
    label,
    priceInr,
    ...(pack && { pack }),
    ...(brand && productName(brand) && { brand }),
    ...(imageUrl && { imageUrl }),
    ...(etaMinutes && { etaMinutes }),
    ...(mrpInr && Number(mrpInr) >= Number(priceInr) && { mrpInr }),
    ...(typeof available === "boolean" && { available }),
  };
}

type Listing = NonNullable<ReturnType<typeof offer>>;
export type ListingMap = ReadonlyMap<string, Listing>;

export function listingRows(store: ListingStore, data: unknown) {
  const rows = new Map<string, Listing>();
  const page = field(data, "props.pageProps") ?? data;
  for (const row of products(store, page).slice(0, 100)) {
    const item = offer(store, row);
    if (item) rows.set(item.productId, item);
  }
  return rows;
}

export function applyListing(report: PageRead, rows: ListingMap) {
  report.candidates = report.candidates.filter((card) => {
    const item = rows.get(card.productId);
    if (!item || item.store !== card.provider) return true;
    if (Number(item.priceInr) !== Number(card.priceInr)) {
      report.flags.unshift({
        code: "priceAmbiguous",
        detail: "Listing and rendered price differ",
      });
      return false;
    }
    if (item.pack && packText(card.pack) !== item.pack) return true;
    card.priceInr = item.priceInr;
    if (!card.searchOnly && item.pack) {
      card.label = item.label;
      card.pack = item.pack;
    }
    if (item.available === false) card.available = false;
    if (item.imageUrl && !card.imageUrl) card.imageUrl = item.imageUrl;
    if (item.mrpInr) card.mrpInr = item.mrpInr;
    if (item.brand) card.brand = item.brand;
    if (item.etaMinutes) card.etaMinutes = item.etaMinutes;
    return true;
  });
}

export function listingOnly(rows: ListingMap, url: URL) {
  const result = [];
  for (const item of rows.values()) {
    const { store, productId, pack, available, label, priceInr } = item;
    if (!pack || available === undefined) continue;
    const productUrl =
      store === "blinkit" &&
      url.hostname === "blinkit.com" &&
      /^\/s\/?$/.test(url.pathname)
        ? `https://blinkit.com/prn/item/prid/${productId}`
        : store === "zepto" &&
            url.hostname === "www.zepto.com" &&
            url.pathname === "/search"
          ? `https://www.zepto.com/pn/item/pvid/${productId}`
          : undefined;
    if (!productUrl) continue;
    const row = candidate({
      provider: store,
      productId,
      productUrl,
      label,
      variant: label,
      pack,
      priceInr,
      available,
      confidence: "embedded",
    });
    if (row) result.push(row);
    if (result.length === 40) break;
  }
  return result;
}
