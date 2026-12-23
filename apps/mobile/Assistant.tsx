import {
  Fragment,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { Keyboard, StyleSheet, Text, TextInput, View } from "react-native";
import { PROVIDERS, type Provider, type ReviewItem, STORES } from "./capture";
import { type CartItem, type Drops, paise } from "./cart";
import {
  compareList,
  type Line,
  latestLines,
  parseList,
  resolveLine,
  selection,
  unresolvedQuery,
  withoutDropped,
} from "./list";
import { price } from "./products";
import { HiddenPages } from "./Stores";
import {
  ATTENTION_TEXT,
  fitting,
  type Job,
  onFirstPage,
  PRODUCTION_PARALLEL,
  replied,
  startSearch,
} from "./search";
import {
  anotherPlace,
  leftOut,
  NONE_CONFIRMED,
  noneConfirmed,
  notCompared,
  relevance,
  UNCONFIRMED,
} from "./shopping";
import { radius, space, type } from "./tokens";
import {
  Button,
  palette as c,
  design,
  Icon,
  Sheet,
  scheme,
  useQuoteTime,
} from "./ui";
import type { Ask } from "./useAssistant";

type Props = {
  ask: Ask | undefined;
  cart: CartItem[];
  connected: readonly Provider[];
  /** Connected, but on another place, so nothing is searched there. */
  elsewhere?: readonly Provider[];
  /** Those of `elsewhere` whose page only didn't prove the place. */
  unproved?: readonly Provider[];
  unconfirmed: readonly Provider[];
  /** Unconfirmed only until their place is read again, so nothing found there is dropped yet. */
  rechecking?: readonly Provider[];
  /** Not read yet since the app was opened. Nothing of them counts or is shown before that. */
  waking?: readonly Provider[];
  /** Those of `waking` whose place is being read or set now. A search waits for them. */
  reading?: readonly Provider[];
  /** Has the places of all of `waking` read. */
  wake?: () => void;
};

const examples = [
  "2 L milk, 1 dozen eggs, atta 5kg, bread",
  "500 ml doodh, 1 kg pyaaz",
];
export function Assistant({
  consent,
  pin,
  ask,
  cart,
  connected,
  elsewhere = [],
  unproved,
  unconfirmed,
  rechecking = [],
  waking = [],
  reading = [],
  wake,
  add,
  answered,
  asked,
  drops = {},
  moved,
  reduced,
  searching,
  working,
}: Props & {
  consent?: React.ReactNode;
  pin: string | undefined;
  add: (lines: Line[]) => boolean;
  answered: Parameters<typeof startSearch>[0]["update"];
  asked?: (providers: readonly Provider[]) => void;
  drops?: Drops;
  moved?: (provider: Provider) => void;
  reduced: boolean;
  searching: boolean;
  working: (on: boolean) => void;
}) {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState("");
  const [held, setLines] = useState<Line[]>([]);
  const lines = withoutDropped(held, drops);
  const [busy, setBusy] = useState("");
  const [message, setMessage] = useState("");
  const [jobs, setJobs] = useState<readonly Job[]>([]);
  /** A search that waits for the stores' places. */
  const [waiting, setWaiting] = useState<{
    index: number;
    line: Line;
    query: string;
  }>();
  const run = useRef<ReturnType<typeof startSearch>>(undefined);
  const pending = useRef<AbortController>(undefined);
  const scope = `${pin}:${connected.join(",")}:${unconfirmed.filter((p) => !rechecking.includes(p)).join(",")}`;
  const activeScope = useRef(scope);
  useLayoutEffect(() => {
    if (activeScope.current === scope) return;
    activeScope.current = scope;
    if (run.current) {
      run.current.cancel();
      run.current = undefined;
      setBusy("");
      setJobs([]);
    }
    setLines((current) =>
      current.map(({ items, chosen, answered, ...line }) => line),
    );
  }, [scope]);
  useEffect(
    () => () => {
      run.current?.cancel();
      pending.current?.abort();
    },
    [],
  );
  const now = useQuoteTime();
  const { stores, unread, plan } = compareList(
    lines,
    connected.filter((provider) => !waking.includes(provider)),
    unconfirmed,
    now,
    pin,
  );
  const none = noneConfirmed(
    connected,
    unconfirmed.filter((provider) => !waking.includes(provider)),
  );
  const unsure = (provider: Provider) =>
    !none && unconfirmed.includes(provider);
  const offered = (item: ReviewItem) =>
    item.available && !waking.includes(item.provider);
  const current = latestLines(lines);
  // compareList() lists the complete stores first.
  const partial = stores.findIndex((store) => store.missing.length);
  const matched = current.filter((line) => line.chosen);
  // Until a line has been searched, nothing is known about any store.
  const searched = current.some((line) => line.items);
  const valid = selection(matched, cart, pin, now);
  const ready = matched.length > 0;
  const addLabel =
    matched.length === lines.length
      ? "Add chosen items to cart"
      : `Add ${matched.length} of ${lines.length} lines to cart`;
  const searchPin = !busy && !searching && connected.length ? pin : undefined;
  const title = ask ? "Ask thriftto" : "Paste a list";
  function edit(text: string) {
    setValue(text);
    setLines([]);
    setMessage("");
  }
  function preview() {
    Keyboard.dismiss();
    if (value.length > 2000)
      return setMessage("Use up to 2,000 characters at a time.");
    const list = parseList(value);
    if (!list.length || list.length > 20)
      return setMessage("Enter 1 to 20 groceries at a time.");
    setMessage("");
    setLines(list);
  }
  function replace(index: number, ...next: Line[]) {
    setLines((current) => [
      ...current.slice(0, index),
      ...next,
      ...current.slice(index + 1),
    ]);
  }
  async function clarify(index: number, line: Line) {
    const query = unresolvedQuery(line);
    if (!ask || !query) return;
    setBusy("Reading your request…");
    const controller = new AbortController();
    pending.current = controller;
    const answer = await ask({ task: "basket", query }, controller.signal);
    if (controller.signal.aborted) return;
    const resolved = resolveLine(line, answer);
    if (!resolved[0]?.intent || lines.length + resolved.length > 21)
      setMessage("Couldn’t read that line. Edit it and preview again.");
    else {
      replace(index, ...resolved);
      setMessage("");
    }
    setBusy("");
  }
  const targetsOf = (line: Line) =>
    connected.filter((p) => !line.store || p === line.store);
  function askSearch(index: number, line: Line, query: string) {
    if (!line.intent || !searchPin) return;
    if (!targetsOf(line).some((p) => waking.includes(p)))
      return search(index, line, query);
    setMessage("");
    setBusy("Checking your area…");
    wake?.();
    setWaiting({ index, line, query });
  }
  const placesRead = useEffectEvent(() => {
    if (!waiting) return;
    setWaiting(undefined);
    setBusy("");
    search(waiting.index, waiting.line, waiting.query);
  });
  const waits =
    !!waiting && targetsOf(waiting.line).some((p) => reading.includes(p));
  useEffect(() => {
    if (waiting && !waits) placesRead();
  }, [waiting, waits]);
  function search(index: number, line: Line, query: string) {
    // Also one that stopped before its place was read. That is read next, and nothing of it is shown before.
    const stores = targetsOf(line);
    if (!pin || !stores.length) return;
    setBusy(`Searching for ${query}…`);
    setMessage("");
    const heard: Provider[] = [];
    const refused: string[] = [];
    const score = relevance(query);
    const starting = onFirstPage(stores, (started) => asked?.(started));
    run.current = startSearch({
      parallel: PRODUCTION_PARALLEL,
      pin,
      query,
      connected: stores,
      mount: (active) => {
        starting(active);
        setJobs(active);
        working(active.length > 0);
      },
      ...(moved && { moved }),
      update: (provider, result) => {
        if (replied(fitting(result, score))) heard.push(provider);
        answered(provider, result);
        if (result.status === "attention")
          refused.push(
            `${STORES[provider].name}: ${ATTENTION_TEXT[result.reason]}.`,
          );
      },
      done: (items) => {
        run.current = undefined;
        replace(index, {
          id: line.id,
          source: line.source,
          ...(line.store ? { store: line.store } : {}),
          ...(line.intent ? { intent: line.intent } : {}),
          answered: heard,
          items: items.filter(score).sort((a, b) => score(b) - score(a)),
        });
        setBusy("");
        setMessage(refused.join(" "));
      },
    });
  }
  function close() {
    setWaiting(undefined);
    run.current?.cancel();
    pending.current?.abort();
    setOpen(false);
    setBusy("");
    edit("");
  }
  return (
    <>
      <Button
        style={s.entry}
        accessibilityLabel={ask ? "Ask thriftto or paste a list" : title}
        onPress={() => {
          Keyboard.dismiss();
          edit("");
          setOpen(true);
        }}
      >
        <Icon name="bag" size={18} color={c.ivory} />
        <Text style={s.entryText}>
          {ask ? "Ask thriftto or paste a list" : "Paste a shopping list"}
        </Text>
        <Icon name="next" size={16} color={c.muted} />
      </Button>
      {consent}
      {open && !consent && (
        <Sheet
          title={title}
          closeLabel="Close shopping list"
          close={close}
          reduced={reduced}
          background={<HiddenPages jobs={jobs} report={run.current?.event} />}
        >
          <Text style={s.note}>
            Paste a list or type groceries separated by commas or new lines.
            Items use auto-adjust unless you name a store, like “milk on Zepto”.
            Keep personal details out.
            {ask ? " Only lines you ask AI to read are sent for parsing." : ""}
          </Text>
          <TextInput
            multiline
            editable={!busy}
            value={value}
            onChangeText={edit}
            accessibilityLabel="Shopping list"
            autoComplete="off"
            textContentType="none"
            placeholder="Type or paste groceries"
            placeholderTextColor={c.placeholder}
            style={s.input}
            keyboardAppearance={scheme}
            selectionColor={c.selection}
            cursorColor={c.ivory}
            selectionHandleColor={c.ivory}
          />
          {!lines.length &&
            (ask
              ? [
                  ...examples,
                  "Milk, bread and eggs for 2 people for 3 days under ₹400",
                ]
              : examples
            ).map((example) => (
              <Button
                key={example}
                disabled={!!busy}
                accessibilityLabel={`Try ${example}`}
                style={s.chip}
                onPress={() => edit(example)}
              >
                <Text style={s.link}>{example}</Text>
              </Button>
            ))}
          {!lines.length && (
            <Button
              disabled={!!busy}
              accessibilityLabel="Preview list"
              style={s.primary}
              onPress={preview}
            >
              <Text style={s.dark}>Preview list</Text>
            </Button>
          )}
          {!pin && (
            <Text style={s.note}>
              Set your delivery PIN on home to search stores.
            </Text>
          )}
          {(!connected.length || !!elsewhere.length) && (
            <Text style={s.note}>
              {elsewhere.length
                ? `${elsewhere.map((p) => anotherPlace(p, unproved)).join(". ")}.`
                : "Connect stores on home to search your list."}
            </Text>
          )}
          {!!(busy || message) && (
            <Text accessibilityLiveRegion="polite" style={s.body}>
              {busy || message}
            </Text>
          )}
          {none && !!lines.length && (
            <Text style={s.note}>{NONE_CONFIRMED}</Text>
          )}
          {current.map((line, index) => {
            const { intent, items, chosen, source, store } = line;
            const targets = store
              ? connected.filter((p) => p === store)
              : connected;
            const query = intent
              ? `${intent.query} ${intent.packHint ?? ""}`.trim()
              : source;
            const name = intent ? `${intent.qty} × ${query}` : source;
            return (
              <View style={s.card} key={line.id}>
                <Text style={s.title}>{name}</Text>
                {intent && (
                  <Text style={s.note}>
                    {!store
                      ? "Auto-adjust"
                      : elsewhere.includes(store)
                        ? anotherPlace(store, unproved)
                        : `${targets.length ? "Pinned to" : "Connect"} ${STORES[store].name}`}
                  </Text>
                )}
                {intent ? (
                  <Button
                    style={s.chip}
                    disabled={!searchPin || !targets.length}
                    accessibilityLabel={`Search stores for ${name}`}
                    onPress={() => {
                      Keyboard.dismiss();
                      askSearch(index, line, query);
                    }}
                  >
                    <Text style={s.link}>
                      {searching
                        ? "Wait for current search"
                        : store
                          ? `Search ${STORES[store].name}`
                          : `Search ${connected.length} stores`}
                    </Text>
                  </Button>
                ) : ask && unresolvedQuery(line) ? (
                  <Button
                    disabled={!!busy}
                    accessibilityLabel={`Ask thriftto to read ${source}`}
                    onPress={() => clarify(index, line)}
                  >
                    <Text style={s.link}>Ask thriftto to read this line</Text>
                  </Button>
                ) : (
                  <Text style={s.note}>
                    Needs editing. Try a name with a size or count.
                  </Text>
                )}
                {items && !items.some(offered) && (
                  <Text style={s.note}>
                    No available offers found. Check your stores or edit the
                    list.
                  </Text>
                )}
                {items
                  ?.filter(
                    (i) => offered(i) && (!store || i.provider === store),
                  )
                  .map((item) => {
                    const label = `${item.label}${item.variant && item.variant !== item.label ? ` · ${item.variant}` : ""} · ${item.pack} · ${STORES[item.provider].name} · ${price(paise(item.priceInr))} each${unsure(item.provider) ? ` · ${UNCONFIRMED}` : ""}`;
                    return (
                      <Button
                        key={`${item.provider}:${item.id}`}
                        disabled={!!busy}
                        accessibilityLabel={label}
                        accessibilityState={{ selected: item === chosen }}
                        style={s.chip}
                        onPress={() =>
                          replace(index, { ...line, chosen: item })
                        }
                      >
                        <Text style={chosen === item ? s.link : s.body}>
                          {chosen === item ? "✓ " : ""}
                          {label}
                        </Text>
                      </Button>
                    );
                  })}
              </View>
            );
          })}
          {!!lines.length && (
            <>
              {searched && (
                <>
                  <Text style={s.title}>Complete baskets</Text>
                  <Text style={s.note}>
                    Choose a product and check the actual pack for each line.
                    Totals use the packs you choose and include estimated fees,
                    before unknown charges. The store confirms the final price.
                  </Text>
                  {partial === 0 && current.every((line) => line.items) && (
                    <Text style={s.note}>
                      No store checked so far has all your items.
                    </Text>
                  )}
                  {stores.map(({ provider, missing, total }, index) => (
                    <Fragment key={provider}>
                      {index === partial && (
                        <Text style={s.title}>Stores missing items</Text>
                      )}
                      <View style={s.card}>
                        <Text style={s.body}>
                          {STORES[provider].name} ·{" "}
                          {missing.length
                            ? `${lines.length - missing.length} of ${lines.length} ${lines.length === 1 ? "item" : "items"}`
                            : `${lines.length}/${lines.length} available`}
                          {total !== null
                            ? ` · ${price(total)}`
                            : missing.length
                              ? ""
                              : " · fees not known"}
                        </Text>
                        {unsure(provider) && (
                          <Text style={s.note}>{UNCONFIRMED}</Text>
                        )}
                        {!!missing.length && (
                          <Text style={s.note}>
                            Missing or not checked at the same branch:{" "}
                            {missing.join(", ")}
                          </Text>
                        )}
                      </View>
                    </Fragment>
                  ))}
                </>
              )}
              {plan?.best && plan.best.totalPaise !== null ? (
                <View style={s.card}>
                  <Text style={s.title}>
                    Possible plan · {price(plan.best.totalPaise)}
                    {plan.best.orders.every((o) => o.feeState === "read")
                      ? ""
                      : " · estimated"}
                  </Text>
                  {[
                    plan.lowest,
                    leftOut(
                      plan.left,
                      PROVIDERS.filter((provider) =>
                        lines.every((line) =>
                          line.answered?.includes(provider),
                        ),
                      ),
                    ),
                    ...plan.best.orders.map((o) => o.minimumNote),
                  ].map(
                    (note) =>
                      note && (
                        <Text key={note} style={s.note}>
                          {note}
                        </Text>
                      ),
                  )}
                  {plan.best.assignments.map(({ item, offer }) => (
                    <Text key={item.key} style={s.body}>
                      {item.quantity} × {item.label} · {offer.pack} →{" "}
                      {STORES[offer.provider].name}
                    </Text>
                  ))}
                </View>
              ) : (
                // The plan card says this itself, so only one of the two does.
                !!unread.length && (
                  <Text style={s.note}>{notCompared(unread)}</Text>
                )
              )}
              {ready && !valid && (
                <Text style={s.note}>
                  Check price freshness, store branch, delivery PIN and
                  quantities (up to 10 per item).
                </Text>
              )}
              <Button
                disabled={!!busy || !ready || !valid}
                accessibilityLabel={addLabel}
                style={s.primary}
                onPress={() => {
                  if (add(matched)) close();
                }}
              >
                <Text style={s.dark}>{addLabel}</Text>
              </Button>
            </>
          )}
        </Sheet>
      )}
    </>
  );
}
const s = StyleSheet.create({
  entry: {
    flexDirection: "row",
    gap: 10,
    alignItems: "center",
    minHeight: 44,
    marginTop: space.m,
    paddingHorizontal: space.m,
    backgroundColor: c.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: c.border,
    borderRadius: radius.m,
  },
  entryText: { ...type.label, color: c.ivory, flex: 1 },
  card: {
    backgroundColor: c.surface,
    padding: 14,
    gap: 10,
    borderRadius: design.card,
  },
  title: { color: c.ivory, fontSize: design.body, fontWeight: "700" },
  body: { color: c.ivory, fontSize: design.body },
  note: { color: c.muted, fontSize: 15, lineHeight: 21 },
  input: {
    backgroundColor: c.raised,
    borderRadius: design.field,
    minHeight: 100,
    padding: 18,
    fontSize: design.body,
    color: c.ivory,
    textAlignVertical: "top",
  },
  chip: {
    borderRadius: design.chip,
    paddingHorizontal: 14,
    paddingVertical: 6,
    backgroundColor: c.raised,
  },
  link: { ...design.buttonText, color: c.mint },
  primary: { backgroundColor: c.mint, borderRadius: design.action },
  dark: { ...design.buttonText, color: c.ink },
});
