import { PROVIDERS, type Provider, type ReviewItem } from "./capture.ts";
import { connectionState, type StoreResult } from "./search.ts";

type Reply = (result: string, status: string, reason?: string) => void;
export type TestAdd = { provider: Provider; key: string; reply: Reply };

type Actions = {
  busy: boolean;
  count: number;
  pin: (value: string) => boolean;
  reset: () => Promise<boolean>;
  confirmed: (provider: Provider) => number;
  query: string;
  offers: ReviewItem[];
  connected: readonly Provider[];
  search: (
    provider: Provider,
    q: string,
    verify: boolean,
    done: (result: StoreResult) => void,
  ) => void;
  add: (item: ReviewItem, reply: Reply) => void;
  cart: (provider: Provider) => string;
  label: (
    provider: Provider,
    state: ReturnType<typeof connectionState>,
  ) => string;
};

function request(raw: string, session: string) {
  if (
    raw.length > 512 ||
    !/^(?:exp:\/\/127\.0\.0\.1:8081\/--\/dev\/e2e|thriftto:\/\/\/?dev\/e2e)\?[^#]+$/.test(
      raw,
    )
  )
    return;
  let params: URLSearchParams;
  try {
    params = new URLSearchParams(raw.slice(raw.indexOf("?") + 1));
  } catch {
    return;
  }
  if (
    !session ||
    params.getAll("token").length !== 1 ||
    params.get("token") !== session
  )
    return;
  params.delete("token");
  const action = params.get("action");
  if (action === "pin") {
    const pin = params.get("pin");
    if (params.size !== 2 || !pin || !/^[1-9]\d{5}$/.test(pin)) return;
    return { action, provider: undefined, pin } as const;
  }
  for (const key of params.keys())
    if (
      !["action", "provider", "q", "pick"].includes(key) ||
      params.getAll(key).length !== 1
    )
      return;
  const provider = PROVIDERS.find((id) => id === params.get("provider"));
  if (action === "reset" && (!params.has("provider") || provider))
    return { action, provider } as const;
  const q = (params.get("q") ?? "milk").trim();
  const pick = params.get("pick") ?? "1";
  if (
    !provider ||
    !/^[a-z][a-z0-9 &'-]{0,59}$/i.test(q) ||
    /\d{4}/.test(q) ||
    !/^[1-9]\d?$/.test(pick)
  )
    return;
  if (
    action === "status" ||
    action === "search" ||
    action === "add" ||
    action === "cart"
  )
    return { action, provider, q, pick: Number(pick) } as const;
}

const productWords = new Set(
  "amul taaza gold mother dairy full cream toned double homogenised homogenized pasteurised pasteurized fresh cow buffalo milk organic standardised standardized slim trim good life nandini heritage country delight farm farms aavin gokul verka jersey sudha vita nestle everyday lactose free uht tetra pack pouch bottle carton curd dahi paneer cheese butter ghee eggs egg white brown bread wheat whole multigrain atta rice basmati oil cooking sunflower salt sugar tomato potato onion banana apple products premium classic pure natural masala tea coffee powder lite low fat high protein a2 of and with in ml l litre liter g kg gm pcs".split(
    " ",
  ),
);
function summary(item: ReviewItem) {
  const name = item.label
    .split(/\s+/)
    .slice(0, 14)
    .map((token) =>
      productWords.has(token.toLowerCase()) ||
      /^\d{1,3}(?:ml|g|kg|l)$/.test(token)
        ? token
        : "…",
    )
    .join(" ");
  const money = (value?: string) =>
    value && /^\d{1,5}(?:\.\d{1,2})?$/.test(value) ? value : null;
  return {
    name,
    pack: /^(?:\d{1,3}(?:\.\d{1,2})?\s*(?:ml|litres?|liters?|l|g|gm|kg|pcs?|units?|pieces?|pack|nos?))$/i.test(
      item.pack,
    )
      ? item.pack
      : "…",
    price: money(item.priceInr),
    mrp: money(item.mrpInr),
    inStock: item.available,
  };
}

export function drive(raw: string, session: string, app: Actions) {
  if (typeof __DEV__ === "undefined" || !__DEV__) return;
  const cmd = request(raw, session);
  if (!cmd) return;
  const { action, provider } = cmd;
  function log(status: string, detail: object = {}) {
    console.log(
      "[thriftto-e2e] " +
        JSON.stringify({
          action,
          provider,
          status,
          localCartCountBefore: app.count,
          ...detail,
        }),
    );
  }
  if (app.busy) return log("busy");
  if (action === "pin") return log(app.pin(cmd.pin) ? "confirmed" : "blocked");
  if (action === "reset")
    return app
      .reset()
      .then((saved) =>
        log(saved ? "reset" : "save_failed", { localCartCount: 0 }),
      );
  const { q, pick } = cmd;
  if (action === "cart")
    return log("handoff", {
      path: new URL(app.cart(provider)).pathname,
      target:
        provider === "blinkit" || provider === "amazon-now" ? "drawer" : "cart",
    });
  if (action === "add") {
    const item = app.offers.filter((row) => row.provider === provider)[
      pick - 1
    ];
    if (!item || q !== app.query) return log("search_first");
    if (!app.connected.includes(provider)) return log("connect_first");
    return app.add(item, (result, status, reason) =>
      log(status, {
        pick,
        diagnostic: reason,
        confirmedStoreCount:
          app.confirmed(provider) + (status === "added" ? 1 : 0),
        result: result.replace(/\d{6,}/g, "…"),
      }),
    );
  }
  app.search(
    provider,
    action === "status" ? "milk" : q,
    action === "status",
    (result) => {
      const items = result.status === "found" ? result.items : [];
      const state = connectionState(result);
      const metrics =
        / · (\d{1,5}) ms · (\d{1,3}) cards · (none|missingProductId|parserError|searchIncomplete|notProduct|hostMismatch|priceUnitUnknown|priceAmbiguous|availabilityUnknown|quickServiceUnknown|packUnknown|not captured|candidate rejected|not parsed|no response)(?: · |$)/.exec(
          result.diagnostic ?? "",
        );
      log(result.status, {
        state,
        account:
          state === "login" ? "price-gate" : (result.session ?? "unknown"),
        label: app.label(provider, state),
        count: items.length,
        inStock: items.filter((row) => row.available).length,
        offers: items.slice(0, 3).map(summary),
        diagnostic: {
          reason: result.status === "attention" ? result.reason : metrics?.[3],
          elapsedMs: metrics ? Number(metrics[1]) : undefined,
          cards: metrics ? Number(metrics[2]) : undefined,
        },
      });
    },
  );
}
