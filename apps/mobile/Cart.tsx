import AsyncStorage from "@react-native-async-storage/async-storage";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { Image, Linking, StyleSheet, Text, View } from "react-native";
import { FEE_NOTICE, startRecheck } from "./basket";
import { type Provider, type ReviewItem, STORES } from "./capture";
import {
  type AddResult,
  CART_KEY,
  type CartItem,
  CHECKOUT_PAGES,
  clearStore,
  needsReview,
  type Outcome,
  PIN_KEY,
  paise,
  parseCart,
  restoredPin,
  setPinned,
  setQuantity,
  startCheckout,
  updatePrice,
} from "./cart";
import type { TestAdd } from "./dev-e2e";
import { price } from "./products";
import { quoteAge, support, unitPrice } from "./quotes";
import { HiddenPages, type Visible } from "./Stores";
import { PinConfirmation } from "./SwitchPin";
import { ATTENTION_TEXT, type Job, PRODUCTION_PARALLEL } from "./search";
import {
  autoAdjust,
  basketAdvice,
  cartSummary,
  currentPrice,
  nextOrder,
  type OrderSession,
} from "./shopping";
import {
  Button,
  palette as c,
  design,
  Icon,
  Sheet,
  Skeleton,
  StoreMark,
  useQuoteTime,
} from "./ui";
import { type Ask, useExplanation } from "./useAssistant";

export function useCart() {
  const [ready, setReady] = useState(false);
  const [savedPin, setSavedPin] = useState<string>();
  const [cart, setCart] = useState<CartItem[]>([]);
  const latest = useRef(cart);
  const writes = useRef(Promise.resolve(true));
  useEffect(() => {
    void Promise.all([
      AsyncStorage.getItem(CART_KEY),
      AsyncStorage.getItem(PIN_KEY).catch(() => null),
    ])
      .then(([raw, saved]) => {
        latest.current = parseCart(raw);
        setSavedPin(restoredPin(latest.current, saved));
        setCart(latest.current);
      })
      .catch(() => setCart([]))
      .finally(() => setReady(true));
  }, []);
  function update(change: (current: CartItem[]) => CartItem[]) {
    const next = change(latest.current);
    latest.current = next;
    setCart(next);
    writes.current = writes.current.then(() =>
      AsyncStorage.setItem(CART_KEY, JSON.stringify(next)).then(
        () => true,
        () => false,
      ),
    );
    return writes.current;
  }
  function savePin(pin: string) {
    setSavedPin(pin);
    writes.current = writes.current.then(() =>
      AsyncStorage.setItem(PIN_KEY, pin).then(
        () => true,
        () => false,
      ),
    );
  }
  return { cart, update, ready, savedPin, savePin };
}

function outcomeText(item: CartItem, result: AddResult | undefined) {
  if (!result) return `Add this item on ${STORES[item.provider].name}.`;
  switch (result.status) {
    case "progress":
    case "added":
      return result.status === "added" && result.readback
        ? `${result.added} added on ${STORES[item.provider].name}.`
        : "Quantity not confirmed.";
    case "price_changed":
      return `Price changed from ${price(paise(item.priceInr))} to ${price(paise(result.priceInr))}.`;
    case "attention":
      if (result.reason === "location")
        return `Set your delivery location on ${STORES[item.provider].name}.`;
      return `Stopped: ${ATTENTION_TEXT[result.reason]}.`;
    case "failed":
      return {
        not_deliverable: "Flipkart Minutes: not deliverable to this location.",
        quantity_limit: "Flipkart Minutes: quantity limit reached.",
        no_button: "Not added: couldn’t find the Add button.",
        not_confirmed:
          result.observed === undefined
            ? "Quantity not confirmed."
            : result.observed === item.quantity
              ? `Already in your ${STORES[item.provider].name} cart.`
              : `${STORES[item.provider].name} shows ${result.observed}. You chose ${item.quantity}.`,
        price_unreadable: "Not added: couldn’t read the price.",
        timed_out: "Quantity not confirmed.",
      }[result.reason];
  }
}

export function checkoutPage(provider: Provider): Visible {
  return { provider, uri: CHECKOUT_PAGES[provider].url, mode: "checkout" };
}

export function CartSheet({
  testAdd,
  ask,
  handoff,
  choosePin,
  offers,
  setOffers,
  orders,
  setOrders,
  cart,
  update,
  connected,
  open,
  close,
  reduced,
}: {
  testAdd?: TestAdd | undefined;
  ask: Ask | undefined;
  choosePin: () => void;
  handoff: Provider | undefined;
  orders: OrderSession | undefined;
  offers: readonly ReviewItem[];
  setOffers: (next: ReviewItem[]) => void;
  setOrders: (next: OrderSession | undefined) => void;
  cart: CartItem[];
  update: (change: (current: CartItem[]) => CartItem[]) => Promise<boolean>;
  connected: readonly Provider[];
  open: (page: Visible) => void;
  close: () => void;
  reduced: boolean;
}) {
  const pin = cart[0]?.pin;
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
  const [refreshing, setRefreshing] = useState<string>();
  const [approval, setApproval] = useState<
    { item: CartItem } | { provider: Provider }
  >();
  const busy = !!running || !!refreshing;
  const now = useQuoteTime();
  const expired = cart.some((item) => !currentPrice(item, pin, now));
  const { stores, items: itemsTotal, fees, from } = cartSummary(cart);
  const { suggestion, stale } =
    busy || orders || review || cart.some(needsReview)
      ? { suggestion: undefined, stale: [] as string[] }
      : basketAdvice(cart, offers, connected, now);
  const proposed = suggestion && cartSummary(suggestion.next);
  const plan =
    busy || orders || review || expired
      ? undefined
      : autoAdjust(cart, offers, connected, now);
  const explanation = useExplanation(
    ask,
    proposed?.total,
    suggestion?.savingsPaise,
    proposed?.stores.length ?? 0,
  );
  const active = orders?.providers[orders.index];
  const following = orders && nextOrder(orders, cart);
  const orderTitle =
    orders && active
      ? `Order ${orders.index + 1} of ${orders.providers.length}: ${STORES[active].name}`
      : undefined;
  useEffect(() => () => run.current?.cancel(), []);

  function refresh(item: CartItem) {
    if (run.current || !connected.length || !pin) return;
    setMessage("");
    setRefreshing(item.key);
    run.current = startRecheck({
      parallel: PRODUCTION_PARALLEL,
      pin,
      cart: [item],
      connected,
      mount: setJobs,
      update: () => {},
      done: (items) => {
        run.current = undefined;
        setRefreshing(undefined);
        const matches = (offer: ReviewItem) =>
          offer.label.toLowerCase() === item.label.toLowerCase() &&
          offer.pack.toLowerCase().replace(/\s/g, "") ===
            item.pack.toLowerCase().replace(/\s/g, "");
        const fresh = items.filter(
          (offer) =>
            matches(offer) &&
            offer.pin === pin &&
            offer.variant === item.variant &&
            (offer.provider !== item.provider ||
              offer.storeId === item.storeId),
        );
        const current = fresh.find(
          (offer) =>
            offer.provider === item.provider &&
            offer.productId === item.productId,
        );
        if (!current?.available || !currentPrice(current, pin, new Date()))
          setMessage(
            `Couldn’t confirm the same branch, pack and variant of ${item.label} on ${STORES[item.provider].name}. The saved price hasn’t changed.`,
          );
        else {
          setOffers([...offers.filter((offer) => !matches(offer)), ...fresh]);
          update((cart) =>
            cart.map((entry) =>
              entry.key === item.key
                ? {
                    ...entry,
                    priceInr: current.priceInr,
                    observedAt: current.observedAt,
                  }
                : entry,
            ),
          );
        }
      },
    });
  }

  const runTest = useEffectEvent((step: TestAdd) => {
    checkout(step.provider, step);
  });
  useEffect(() => {
    if (typeof __DEV__ !== "undefined" && __DEV__ && testAdd) runTest(testAdd);
  }, [testAdd]);

  function checkout(provider: Provider, step?: TestAdd) {
    if (!pin || cart.some((item) => item.pin !== pin)) {
      if (step)
        return step.reply(
          "Confirm one PIN for all items before checkout.",
          "blocked",
        );
      setMessage("Confirm one PIN for all items before checkout.");
      return;
    }
    if (run.current) return;
    setMessage("");
    if (!connected.includes(provider)) {
      if (step)
        return step.reply(`Connect ${STORES[provider].name} first.`, "blocked");
      setMessage(`Connect ${STORES[provider].name} first.`);
      return;
    }
    const pending = cart.filter(
      (entry) =>
        entry.provider === provider &&
        !needsReview(entry) &&
        (!step || (step.key === entry.key && entry.quantity === 1)),
    );
    if (!pending.length)
      return step
        ? step.reply("Quantity not confirmed.", "blocked")
        : proceed(provider);
    const first = pending.find((item) => currentPrice(item, pin, new Date()));
    if (!first) {
      step?.reply("Refresh a price before adding this item.", "blocked");
      setMessage("Refresh a price before adding this item.");
      return;
    }
    setRunning({ provider, done: 0, total: 1 });
    let mounting: Job | undefined;
    let reservation: CartItem | undefined;
    run.current = startCheckout({
      provider,
      offers,
      cart: [first],
      connected,
      mount: (active) => {
        const job = active[0];
        mounting = job;
        setJobs([]);
        if (!job) return;
        let reserved = false;
        void update((current) =>
          current.map((entry) => {
            if (entry !== first) return entry;
            reserved = true;
            reservation = { ...entry, uncertain: true };
            return reservation;
          }),
        ).then((saved) => {
          if (mounting !== job) return;
          if (reserved && saved) setJobs(active);
          else {
            run.current?.cancel();
            run.current = undefined;
            setRunning(undefined);
            const error =
              "Stopped before adding: couldn’t save cart progress. Check the store.";
            setMessage(error);
            step?.reply(error, "blocked");
          }
        });
      },
      update: (_, result) => {
        if (result.status !== "progress")
          setRunning((state) => state && { ...state, done: state.done + 1 });
      },
      done: (outcomes) => {
        const result = outcomes[0]?.result;
        if (
          result?.status === "added" &&
          result.readback &&
          reservation &&
          result.added === first.quantity - first.added
        ) {
          void update((current) =>
            current.map((entry) => {
              if (entry !== reservation) return entry;
              const { uncertain: _, ...confirmed } = entry;
              return { ...confirmed, added: entry.quantity };
            }),
          );
        }
        run.current = undefined;
        setRunning(undefined);
        step?.reply(
          outcomeText(first, result),
          result?.status === "added" && !result.readback
            ? "uncertain"
            : (result?.status ?? "uncertain"),
          result && "reason" in result ? result.reason : undefined,
        );
        setReview({
          provider,
          outcomes: [
            ...outcomes,
            ...pending
              .filter((item) => item !== first)
              .map((item) => ({ item, result: undefined })),
          ],
        });
      },
    });
  }

  function proceed(provider: Provider) {
    setReview(undefined);
    open({
      ...checkoutPage(provider),
      ...(orderTitle ? { orderTitle } : {}),
    });
  }

  const blocked = review?.outcomes.find(
    ({ result }) => result?.status === "attention",
  )?.result;

  if (approval && pin)
    return (
      <Sheet
        title="Confirm delivery"
        closeLabel="Back to cart"
        close={() => setApproval(undefined)}
        reduced={reduced}
      >
        <PinConfirmation
          pin={pin}
          connected={"item" in approval ? connected : [approval.provider]}
          action={
            "item" in approval
              ? "Refresh prices"
              : `Review on ${STORES[approval.provider].name}`
          }
          onConfirm={() => {
            setApproval(undefined);
            if ("item" in approval) refresh(approval.item);
            else checkout(approval.provider);
          }}
        />
      </Sheet>
    );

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
      background={<HiddenPages jobs={jobs} report={run.current?.event} />}
    >
      {cart.length > 0 && (
        <View style={s.location}>
          <Icon name="pin" color={c.mint} />
          <View style={s.grow}>
            <Text style={s.name}>
              {pin ? `Delivery PIN ${pin}` : "Confirm your delivery PIN"}
            </Text>
            <Text style={s.note}>
              Set the same delivery location on every store before checkout.
            </Text>
          </View>
          {!busy && !review && (
            <Button
              accessibilityLabel="Choose delivery PIN"
              onPress={choosePin}
            >
              <Text style={s.action}>{pin ? "Change" : "Set PIN"}</Text>
            </Button>
          )}
        </View>
      )}
      {handoff &&
        cart.some((item) => item.provider === handoff) &&
        !review &&
        !running && (
          <View style={s.card}>
            <Text accessibilityRole="header" style={s.name}>
              When {STORES[handoff].name} delivers
            </Text>
            <Text style={s.note}>
              • Check item count, variants and seals.{"\n"}• Read expiry and
              best-before dates.{"\n"}• Compare printed MRP with what you paid.
              {"\n"}• Report missing or damaged items to the store.
            </Text>
            <Button
              accessibilityLabel={`Open ${STORES[handoff].name} help`}
              style={s.apply}
              onPress={() =>
                void Linking.openURL(support[handoff]).catch(() =>
                  setMessage(
                    "Couldn’t open help. Use the store’s Help section.",
                  ),
                )
              }
            >
              <Text style={s.action}>Open {STORES[handoff].name} help</Text>
              <Icon name="arrow" color={c.mint} />
            </Button>
          </View>
        )}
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
          {review.outcomes.map(({ item, result }) => (
            <View key={item.key} style={s.outcome}>
              <Text style={s.name}>
                {item.label} · {item.pack} × {item.quantity}
              </Text>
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
      {pin && !review && !running && !orders && cart.length > 0 && (
        <View style={s.panel}>
          <View style={s.summary}>
            <Text style={s.name}>
              {expired ? "Refresh stale prices" : "Estimated total"}
            </Text>
            <Text style={s.amount}>
              {expired ? "—" : `From ${price(from)}`}
            </Text>
          </View>
          {!expired && (
            <Text style={s.note}>
              {price(itemsTotal)} items ·{" "}
              {fees === null ? "Fees —" : `${price(fees)} delivery & fees`}
            </Text>
          )}
          <Text style={s.note}>Other fees: unknown, shown at store.</Text>
          <Text style={s.note}>Nov 2026 fees · {FEE_NOTICE}</Text>
          {plan?.split && (
            <View
              accessible
              accessibilityLabel={`${
                plan.savesPaise !== null && plan.savesPaise > 0
                  ? `Auto-adjust saves you ${price(plan.savesPaise)}. `
                  : ""
              }${plan.single ? `All from ${STORES[plan.single.provider].name}: ${price(plan.single.totalPaise)}. ` : ""}Auto-adjusted in ${plan.split.orders.length} orders: ${price(plan.split.totalPaise)}, estimated.`}
              style={s.auto}
            >
              <Text style={s.save}>
                {plan.savesPaise !== null && plan.savesPaise > 0
                  ? `Auto-adjust saves you ${price(plan.savesPaise)}`
                  : plan.savesPaise !== null && plan.savesPaise < 0
                    ? `Pinned items cost ${price(-plan.savesPaise)} more`
                    : "Best price for your whole cart"}
              </Text>
              <View style={s.summary}>
                <Text style={s.note}>
                  {plan.single
                    ? `All from ${STORES[plan.single.provider].name}`
                    : "No single store has everything"}
                </Text>
                <Text
                  style={[
                    s.note,
                    plan.savesPaise !== null && plan.savesPaise > 0 && s.struck,
                  ]}
                >
                  {plan.single ? price(plan.single.totalPaise) : "—"}
                </Text>
              </View>
              <View style={s.summary}>
                <Text style={s.name}>
                  Auto-adjusted in {plan.split.orders.length}{" "}
                  {plan.split.orders.length === 1 ? "order" : "orders"}
                </Text>
                <Text style={s.best}>{price(plan.split.totalPaise)}</Text>
              </View>
              <View style={s.split}>
                {plan.split.orders.map((order) => (
                  <View key={order.provider} style={s.splitRow}>
                    <StoreMark small provider={order.provider} />
                    <Text style={[s.note, s.grow]}>
                      {STORES[order.provider].name} · {price(order.itemsPaise)}{" "}
                      +{" "}
                      {order.feesPaise === null
                        ? "fees unknown"
                        : `${price(order.feesPaise)} est. fees`}
                    </Text>
                  </View>
                ))}
              </View>
              {plan.nudges.map((nudge) => (
                <Text key={nudge} style={s.nudge}>
                  {nudge}
                </Text>
              ))}
            </View>
          )}
          {suggestion && !busy && (
            <View style={s.suggestion}>
              <Text style={s.save}>
                Apply auto-adjust · {price(suggestion.savingsPaise)} less than
                your cart now, before unknown fees
              </Text>
              <Text style={s.explanation}>{suggestion.description}</Text>
              {explanation.value ? (
                <Text style={s.explanation}>{explanation.value}</Text>
              ) : (
                ask && (
                  <Button
                    accessibilityLabel="Ask thriftto to explain this plan"
                    disabled={explanation.busy}
                    onPress={explanation.start}
                  >
                    <Text style={s.action}>
                      {explanation.busy
                        ? "Explaining…"
                        : "Ask thriftto to explain this plan"}
                    </Text>
                  </Button>
                )
              )}
              <Button
                accessibilityLabel={`Apply suggestion. ${suggestion.description}`}
                style={s.apply}
                onPress={() => {
                  const { suggestion: fresh } = basketAdvice(
                    cart,
                    offers,
                    connected,
                    new Date(),
                  );
                  if (!fresh || fresh.description !== suggestion.description) {
                    setMessage(
                      "Prices expired. Search again for current offers.",
                    );
                    return;
                  }
                  update((current) =>
                    current === cart ? fresh.next : current,
                  );
                  setMessage("");
                }}
              >
                <Text style={s.action}>Apply</Text>
                <Icon name="arrow" color={c.mint} size={18} />
              </Button>
            </View>
          )}
        </View>
      )}
      {pin && !review && !busy && stores.length > 1 && !orders && (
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
        .map(({ provider, items, subtotalPaise, lines, from, threshold }) => {
          const name = STORES[provider].name;
          const pending = items.filter((item) => !needsReview(item));
          const locked = !pending.length;
          const ready = pending.some((item) => currentPrice(item, pin, now));
          const outdated = items.some((item) => !currentPrice(item, pin, now));
          const progress = threshold
            ? Math.min(100, Math.floor((subtotalPaise * 100) / threshold))
            : 0;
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
                    <Text style={s.note}>
                      {unitPrice(item.pack, paise(item.priceInr))?.label}
                    </Text>
                    <Text
                      style={currentPrice(item, pin, now) ? s.note : s.warn}
                    >
                      {quoteAge(item.observedAt, now).label}
                    </Text>
                    <Button
                      accessibilityLabel={
                        item.pinned
                          ? `${item.label}, ${item.pack}, pinned to ${name}. Switch to auto-adjust`
                          : `${item.label}, ${item.pack}, auto-adjust. Pin to ${name}`
                      }
                      accessibilityRole="switch"
                      accessibilityState={{ checked: !!item.pinned }}
                      disabled={busy || needsReview(item)}
                      onPress={() =>
                        update((current) =>
                          setPinned(current, item.key, !item.pinned),
                        )
                      }
                      style={[s.left, s.pin]}
                    >
                      <Icon
                        name={item.pinned ? "pin" : "check"}
                        size={14}
                        color={c.mint}
                      />
                      <Text style={s.action}>
                        {item.pinned ? `Pinned to ${name}` : "Auto-adjust"}
                      </Text>
                    </Button>
                    {item.uncertain && !busy ? (
                      <>
                        {!review && (
                          <Text style={s.note}>Quantity not confirmed.</Text>
                        )}
                        <Button
                          accessibilityLabel={`Fix ${item.label} on ${name}`}
                          onPress={() =>
                            open({
                              provider: item.provider,
                              uri: item.productUrl,
                              mode: "buy",
                            })
                          }
                          style={s.left}
                        >
                          <Text style={s.action}>Fix on {name}</Text>
                        </Button>
                        <Button
                          accessibilityLabel={`Mark ${item.label}, ${item.pack}, as added on ${name}`}
                          onPress={() => {
                            void update((current) =>
                              current.map((entry) => {
                                if (entry !== item || !entry.uncertain)
                                  return entry;
                                const { uncertain: _, ...confirmed } = entry;
                                return { ...confirmed, added: entry.quantity };
                              }),
                            );
                            setReview(undefined);
                          }}
                          style={s.left}
                        >
                          <Text style={s.action}>Mark as added</Text>
                        </Button>
                      </>
                    ) : (
                      item.added > 0 && (
                        <Text style={s.note}>
                          {item.added} added on {name}
                          {item.quantity < item.added
                            ? ". Remove the extra on the store."
                            : ""}
                        </Text>
                      )
                    )}
                    <View style={s.stepper}>
                      <Button
                        accessibilityLabel={`Remove one ${item.label}, ${item.pack}, ${name}`}
                        disabled={busy || needsReview(item)}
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
                        accessibilityLiveRegion="polite"
                        accessibilityLabel={`${item.label}, ${item.pack}, ${name}, quantity ${item.quantity}`}
                        style={s.quantity}
                      >
                        {item.quantity}
                      </Text>
                      <Button
                        accessibilityLabel={`Add one ${item.label}, ${item.pack}, ${name}`}
                        disabled={
                          busy || needsReview(item) || item.quantity >= 10
                        }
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
                    {pin &&
                      (!orders || outdated) &&
                      (!review || !currentPrice(item, pin, now)) &&
                      connected.length > 0 && (
                        <Button
                          accessibilityLabel={`Refresh prices for ${item.label}, ${item.pack}, once per connected store`}
                          disabled={busy}
                          style={s.left}
                          onPress={() => {
                            setReview(undefined);
                            setApproval({ item });
                          }}
                        >
                          <Text style={s.action}>
                            {refreshing === item.key
                              ? "Checking stores…"
                              : !currentPrice(item, pin, now)
                                ? "Refresh price"
                                : stale.includes(item.key)
                                  ? "Prices expired · Refresh"
                                  : "Refresh prices"}
                          </Text>
                        </Button>
                      )}
                  </View>
                </View>
              ))}
              <View style={s.total}>
                <Text style={s.name}>Item subtotal</Text>
                <Text style={s.subtotal}>
                  {outdated ? "—" : price(subtotalPaise)}
                </Text>
              </View>
              {!outdated && (
                <>
                  {Object.entries({
                    Delivery: lines.delivery,
                    Handling: lines.handling,
                    "Small cart": lines.smallCart,
                    "Other fees": lines.other,
                  }).map(([label, value]) => (
                    <View key={label} style={s.summary}>
                      <Text style={s.note}>{label}</Text>
                      <Text style={s.note}>
                        {value === null
                          ? "Unknown, shown at store"
                          : price(value)}
                      </Text>
                    </View>
                  ))}
                  <View style={s.summary}>
                    <Text style={s.name}>Store estimate</Text>
                    <Text style={s.name}>From {price(from)}</Text>
                  </View>
                </>
              )}
              {!outdated && threshold !== null && threshold > 0 && (
                <View style={s.delivery}>
                  <Text style={s.note}>
                    {subtotalPaise >= threshold
                      ? `Free delivery threshold reached on ${name}`
                      : `${price(threshold - subtotalPaise)} more for free delivery on ${name}`}
                  </Text>
                  <View
                    accessibilityRole="progressbar"
                    accessibilityLabel={`Free delivery on ${name}`}
                    accessibilityValue={{ min: 0, max: 100, now: progress }}
                    style={s.track}
                  >
                    <View
                      style={[s.filled, { height: 6, width: `${progress}%` }]}
                    />
                  </View>
                </View>
              )}
              {!outdated && (
                <Text style={s.note}>Nov 2026 fees · {FEE_NOTICE}</Text>
              )}
              <Button
                accessibilityLabel={
                  locked ? `Check cart on ${name}` : `Checkout on ${name}`
                }
                disabled={busy || !pin || (!locked && !ready)}
                onPress={() =>
                  locked ? proceed(provider) : setApproval({ provider })
                }
                style={s.primary}
              >
                <Text style={s.primaryLabel}>
                  {locked ? "Check cart" : "Checkout"} on {name}
                </Text>
              </Button>
              {!locked && items.some(needsReview) && (
                <Button
                  accessibilityLabel={`Check cart on ${name}`}
                  disabled={busy}
                  onPress={() => proceed(provider)}
                  style={s.left}
                >
                  <Text style={s.action}>Check cart on {name}</Text>
                </Button>
              )}
              {!items.some(needsReview) && (
                <Button
                  accessibilityLabel={`Mark ${name} order done and clear it`}
                  disabled={busy}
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
              )}
            </View>
          );
        })}
    </Sheet>
  );
}

const s = StyleSheet.create({
  location: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 6,
    marginBottom: 8,
  },
  panel: {
    backgroundColor: c.surface,
    padding: 16,
    borderRadius: design.card,
    gap: 5,
  },
  summary: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    flexWrap: "wrap",
  },
  amount: {
    fontSize: 28,
    letterSpacing: -0.8,
    fontWeight: "700",
    fontVariant: ["tabular-nums"],
    color: c.ivory,
  },
  suggestion: {
    marginTop: 10,
    padding: 14,
    backgroundColor: c.tinted,
    borderRadius: design.offer,
    gap: 8,
    borderWidth: 1,
    borderColor: "#558F71",
  },
  auto: {
    marginTop: 10,
    padding: 16,
    borderRadius: 16,
    gap: 8,
    backgroundColor: c.greenSoft,
    borderWidth: 1,
    borderColor: c.green,
  },
  struck: { textDecorationLine: "line-through", fontVariant: ["tabular-nums"] },
  best: {
    color: c.green,
    fontSize: 20,
    fontWeight: "800",
    fontVariant: ["tabular-nums"],
  },
  split: { gap: 6 },
  splitRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  nudge: { color: c.green, fontSize: 14, fontWeight: "600" },
  pin: { gap: 6, minHeight: 36 },
  save: {
    fontSize: 20,
    fontWeight: "700",
    color: c.mint,
    fontVariant: ["tabular-nums"],
  },
  explanation: { fontSize: 15, lineHeight: 21, color: c.ivory },
  apply: { backgroundColor: c.ink, gap: 8 },
  delivery: { gap: 8 },
  track: {
    height: 6,
    borderRadius: 4,
    backgroundColor: c.border,
    overflow: "hidden",
  },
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
    gap: 8,
    minHeight: 52,
    backgroundColor: c.mint,
    borderRadius: design.action,
    paddingHorizontal: 18,
    marginTop: 6,
  },
  primaryLabel: { ...design.buttonText, color: c.ink },
  left: { alignSelf: "flex-start" },
});
