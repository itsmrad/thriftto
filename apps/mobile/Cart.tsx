import AsyncStorage from "@react-native-async-storage/async-storage";
import { useEffect, useRef, useState } from "react";
import { Image, StyleSheet, Text, View } from "react-native";
import { type Provider, STORES } from "./capture";
import {
  type AddResult,
  CART_KEY,
  type CartItem,
  CHECKOUT_PAGES,
  clearStore,
  type Outcome,
  parseCart,
  recordAdds,
  sections,
  setQuantity,
  startCheckout,
  updatePrice,
} from "./cart";
import { price } from "./products";
import { HiddenPages, type Visible } from "./Stores";
import { ATTENTION_TEXT, type Job } from "./search";
import { nextOrder, type OrderSession } from "./shopping";
import {
  Button,
  palette as c,
  design,
  Icon,
  Sheet,
  Skeleton,
  StoreMark,
} from "./ui";

export function useCart() {
  const [cart, setCart] = useState<CartItem[]>([]);
  useEffect(() => {
    void AsyncStorage.getItem(CART_KEY)
      .then((raw) => setCart(parseCart(raw)))
      .catch(() => setCart([]));
  }, []);
  function update(change: (current: CartItem[]) => CartItem[]) {
    setCart((current) => {
      const next = change(current);
      void AsyncStorage.setItem(CART_KEY, JSON.stringify(next)).catch(
        () => undefined,
      );
      return next;
    });
  }
  return { cart, update };
}

function outcomeText(item: CartItem, result: AddResult | undefined) {
  if (!result) return "Not added: thriftto stopped before this item.";
  switch (result.status) {
    case "added":
      return `Added ${result.added} to your cart.`;
    case "price_changed":
      return `Price is now ${price(Math.round(Number(result.priceInr) * 100))}, was ${price(Math.round(Number(item.priceInr) * 100))}.${result.added ? ` Added ${result.added}.` : " Not added."}`;
    case "attention":
      return `Stopped: ${ATTENTION_TEXT[result.reason]}.`;
    case "failed":
      return {
        no_button: "Not added: couldn’t find the Add button.",
        not_confirmed: `Couldn’t confirm the add${result.added ? ` after ${result.added}` : ""}. Check it on the store.`,
        price_unreadable: "Not added: couldn’t read the price.",
        timed_out: "Not added: the page didn’t load in time.",
      }[result.reason];
  }
}

export function CartSheet({
  orders,
  setOrders,
  cart,
  update,
  connected,
  open,
  close,
  reduced,
}: {
  orders: OrderSession | undefined;
  setOrders: (next: OrderSession | undefined) => void;
  cart: CartItem[];
  update: (change: (current: CartItem[]) => CartItem[]) => void;
  connected: readonly Provider[];
  open: (page: Visible) => void;
  close: () => void;
  reduced: boolean;
}) {
  const [jobs, setJobs] = useState<readonly Job[]>([]);
  const run = useRef<ReturnType<typeof startCheckout>>(undefined);
  const [running, setRunning] = useState<{
    provider: Provider;
    done: number;
    total: number;
  }>();
  const [review, setReview] = useState<{
    provider: Provider;
    outcomes: Outcome[];
  }>();
  const [message, setMessage] = useState("");
  const stores = sections(cart);
  const active = orders?.providers[orders.index];
  const following = orders && nextOrder(orders, cart);
  const orderTitle =
    orders && active
      ? `Order ${orders.index + 1} of ${orders.providers.length}: ${STORES[active].name}`
      : undefined;
  useEffect(() => () => run.current?.cancel(), []);

  function checkout(provider: Provider) {
    setMessage("");
    if (!connected.includes(provider)) {
      setMessage(`Connect ${STORES[provider].name} first.`);
      return;
    }
    const pending = cart.filter(
      (entry) => entry.provider === provider && entry.quantity > entry.added,
    );
    if (!pending.length) return proceed(provider);
    setRunning({ provider, done: 0, total: pending.length });
    run.current = startCheckout({
      provider,
      cart,
      connected,
      mount: setJobs,
      update: (item, result) => {
        update((current) => recordAdds(current, [{ item, result }]));
        setRunning((state) => state && { ...state, done: state.done + 1 });
      },
      done: (outcomes) => {
        run.current = undefined;
        setRunning(undefined);
        if (outcomes.every(({ result }) => result?.status === "added"))
          return proceed(provider);
        setReview({ provider, outcomes });
      },
    });
  }

  function proceed(provider: Provider) {
    setReview(undefined);
    open({
      provider,
      uri: CHECKOUT_PAGES[provider].url,
      mode: "checkout",
      ...(orderTitle ? { orderTitle } : {}),
    });
  }

  const blocked = review?.outcomes.find(
    ({ result }) => result?.status === "attention",
  )?.result;

  return (
    <Sheet
      title={
        review
          ? `Before ${STORES[review.provider].name}`
          : (orderTitle ?? "Your cart")
      }
      closeLabel="Close cart"
      close={() => {
        run.current?.cancel();
        close();
      }}
      reduced={reduced}
      background={
        <HiddenPages
          jobs={jobs}
          report={(id, event) => run.current?.event(id, event)}
        />
      }
    >
      {message ? (
        <Text accessibilityRole="alert" style={s.warn}>
          {message}
        </Text>
      ) : null}
      {running && (
        <View accessibilityLiveRegion="polite" style={s.card}>
          <Text style={s.name}>
            Adding to your {STORES[running.provider].name} cart…{" "}
            {Math.min(running.done + 1, running.total)} of {running.total}
          </Text>
          <Text style={s.note}>
            thriftto taps Add on each product page, the same way you would.
          </Text>
          <Skeleton />
          <Button
            accessibilityLabel="Stop adding items"
            onPress={() => {
              run.current?.cancel();
              run.current = undefined;
              setRunning(undefined);
            }}
            style={s.left}
          >
            <Text style={s.action}>Stop</Text>
          </Button>
        </View>
      )}
      {review && (
        <View style={s.card}>
          <Text style={s.note}>
            Some items need a look before you go to{" "}
            {STORES[review.provider].name}.
          </Text>
          {review.outcomes.map(({ item, result }) => (
            <View key={item.key} style={s.outcome}>
              <Text style={s.name}>{item.label}</Text>
              <Text style={[s.note, result?.status !== "added" && s.warn]}>
                {outcomeText(item, result)}
              </Text>
              {result?.status === "price_changed" && (
                <Button
                  accessibilityLabel={`Use the new price for ${item.label}`}
                  onPress={() =>
                    update((current) =>
                      updatePrice(current, item.key, result.priceInr),
                    )
                  }
                  style={s.left}
                >
                  <Text style={s.action}>Use the new price</Text>
                </Button>
              )}
            </View>
          ))}
          {blocked?.status === "attention" && (
            <Button
              accessibilityLabel={`Open ${STORES[review.provider].name} to fix`}
              onPress={() => {
                const target = review.provider;
                setReview(undefined);
                open({ provider: target, uri: blocked.url, mode: "fix" });
              }}
              style={s.left}
            >
              <Text style={s.action}>
                Open {STORES[review.provider].name} to fix
              </Text>
            </Button>
          )}
          <Button
            accessibilityLabel={`Continue to ${STORES[review.provider].name}`}
            onPress={() => proceed(review.provider)}
            style={s.primary}
          >
            <Text style={s.primaryLabel}>
              Continue to {STORES[review.provider].name}
            </Text>
          </Button>
          <Button
            accessibilityLabel="Edit cart"
            onPress={() => setReview(undefined)}
            style={s.left}
          >
            <Text style={s.action}>Edit cart</Text>
          </Button>
        </View>
      )}
      {!cart.length && (
        <View style={s.card}>
          <Icon name="bag" size={32} color={c.mint} />
          <Text accessibilityRole="header" style={s.store}>
            Your cart is empty
          </Text>
          <Text style={s.note}>Add items from your search results.</Text>
        </View>
      )}
      {!review && !running && stores.length > 1 && !orders && (
        <Button
          accessibilityLabel={`Review ${stores.length} orders one at a time`}
          style={s.primary}
          onPress={() => {
            setMessage("");
            setOrders({
              providers: stores.map((store) => store.provider),
              index: 0,
            });
          }}
        >
          <Text style={s.primaryLabel}>Review {stores.length} orders</Text>
          <Icon name="arrow" color={c.ink} />
        </Button>
      )}
      {orders && active && !review && (
        <View style={s.card}>
          <View style={s.storeRow}>
            {orders.providers.map((provider, index) => (
              <View
                key={provider}
                style={[s.progress, index <= orders.index && s.filled]}
              />
            ))}
          </View>
          <Text style={s.note}>
            Check each store’s cart and complete payment yourself. thriftto
            never places an order or pays.
          </Text>
          <Button
            disabled={!!running}
            accessibilityLabel="Return to all stores"
            style={s.left}
            onPress={() => {
              setOrders(undefined);
              setMessage("");
            }}
          >
            <Text style={s.action}>Back to all stores</Text>
          </Button>
        </View>
      )}
      {stores
        .filter((store) => !active || active === store.provider)
        .map(({ provider, items, subtotalPaise }) => {
          const name = STORES[provider].name;
          return (
            <View key={provider} style={s.card}>
              <View style={s.storeRow}>
                <StoreMark provider={provider} />
                <Text accessibilityRole="header" style={s.store}>
                  {name}
                </Text>
              </View>
              {items.map((item) => (
                <View key={item.key} style={s.item}>
                  {item.imageUrl ? (
                    <Image
                      source={{ uri: item.imageUrl }}
                      style={s.image}
                      accessibilityIgnoresInvertColors
                    />
                  ) : null}
                  <View style={s.grow}>
                    <Text style={s.name}>{item.label}</Text>
                    <Text style={s.note}>
                      {item.pack} ·{" "}
                      {price(Math.round(Number(item.priceInr) * 100))}
                    </Text>
                    {item.added > 0 && (
                      <Text style={s.note}>
                        {item.added} already in your {name} cart
                        {item.quantity < item.added
                          ? ". Remove the extra on the store."
                          : ""}
                      </Text>
                    )}
                    <View style={s.stepper}>
                      <Button
                        accessibilityLabel={`Remove one ${item.label}`}
                        disabled={!!running}
                        onPress={() => {
                          if (
                            orders &&
                            item.quantity === 1 &&
                            items.length === 1
                          )
                            setOrders(following);
                          update((current) =>
                            setQuantity(current, item.key, item.quantity - 1),
                          );
                        }}
                        style={s.step}
                      >
                        <Text style={s.stepLabel}>−</Text>
                      </Button>
                      <Text
                        accessibilityLabel={`Quantity ${item.quantity}`}
                        style={s.quantity}
                      >
                        {item.quantity}
                      </Text>
                      <Button
                        accessibilityLabel={`Add one ${item.label}`}
                        disabled={!!running || item.quantity >= 10}
                        onPress={() =>
                          update((current) =>
                            setQuantity(current, item.key, item.quantity + 1),
                          )
                        }
                        style={s.step}
                      >
                        <Text style={s.stepLabel}>+</Text>
                      </Button>
                    </View>
                  </View>
                </View>
              ))}
              <View style={s.total}>
                <Text style={s.name}>Item subtotal</Text>
                <Text style={s.subtotal}>{price(subtotalPaise)}</Text>
              </View>
              <Text style={s.note}>Delivery and fees shown at the store.</Text>
              <Button
                accessibilityLabel={`Checkout on ${name}`}
                disabled={!!running}
                onPress={() => checkout(provider)}
                style={s.primary}
              >
                <Text style={s.primaryLabel}>Checkout on {name}</Text>
              </Button>
              <Button
                accessibilityLabel={`Mark ${name} order done and clear it`}
                disabled={!!running}
                onPress={() => {
                  update((current) => clearStore(current, provider));
                  if (orders) {
                    setMessage("");
                    setOrders(following);
                  }
                }}
                style={s.left}
              >
                <Text style={s.action}>
                  {following
                    ? "Mark done · Next store"
                    : orders
                      ? "Mark done · Finish"
                      : "Mark done"}
                </Text>
              </Button>
            </View>
          );
        })}
    </Sheet>
  );
}

const s = StyleSheet.create({
  progress: { flex: 1, height: 5, borderRadius: 5, backgroundColor: c.border },
  filled: { backgroundColor: c.mint },
  grow: { flex: 1 },
  note: { color: c.muted, fontSize: 14, lineHeight: 20, marginTop: 2 },
  warn: { color: c.warning, fontSize: 14, marginTop: 2 },
  action: { color: c.mint, fontWeight: "600", fontSize: 15, flexShrink: 1 },
  name: { color: c.ivory, fontWeight: "600", fontSize: design.body },
  card: {
    gap: 10,
    padding: 16,
    borderRadius: design.card,
    backgroundColor: c.surface,
    borderWidth: 1,
    borderColor: c.border,
  },
  outcome: {
    paddingVertical: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderColor: c.border,
  },
  storeRow: { flexDirection: "row", gap: 12, alignItems: "center" },
  store: { color: c.ivory, fontSize: 20, fontWeight: "700", flexShrink: 1 },
  item: {
    flexDirection: "row",
    gap: 12,
    paddingTop: 16,
    borderTopWidth: 1,
    borderColor: c.border,
  },
  image: {
    width: 64,
    height: 64,
    borderRadius: 12,
    backgroundColor: c.surface,
  },
  stepper: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    marginTop: 10,
    flexWrap: "wrap",
  },
  step: { backgroundColor: c.ink, borderRadius: design.action },
  stepLabel: { color: c.mint, fontSize: 20, fontWeight: "600" },
  quantity: { color: c.ivory, fontSize: 16, minWidth: 28, textAlign: "center" },
  total: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    flexWrap: "wrap",
    borderTopWidth: 1,
    borderColor: c.border,
    paddingTop: 14,
    marginTop: 6,
  },
  subtotal: {
    color: c.ivory,
    fontSize: 24,
    fontWeight: "700",
    fontVariant: ["tabular-nums"],
  },
  primary: {
    minHeight: 52,
    backgroundColor: c.mint,
    borderRadius: design.action,
    paddingHorizontal: 18,
    marginTop: 6,
  },
  primaryLabel: { ...design.buttonText, color: c.ink },
  left: { alignSelf: "flex-start" },
});
