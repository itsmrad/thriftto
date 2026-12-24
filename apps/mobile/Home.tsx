import type { ReactNode } from "react";
import { StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { PROVIDERS, type Provider, STORES } from "./capture";
import { Action, Chip, Row, Warning } from "./kit/parts";
import { ProductImage } from "./ProductImage";
import { groceries, type RecentItem } from "./products";
import {
  ATTENTION_TEXT,
  type Connections,
  connectionState,
  INSTAMART_BUSY,
  instamartRefused,
  openStoreCount,
  type Stops,
} from "./search";
import { UNCONFIRMED } from "./shopping";
import { radius, space, type as t } from "./tokens";
import { Button, palette as c, Icon, StoreMark } from "./ui";

const RECENT = 4;
const MARK = 48;
/** The narrowest that cuts no word of a store's name, at normal text size. */
const STORE = 64;

/** What a store stopped at, in the store list's words. */
function stopText(provider: Provider, stop: Stops[Provider]) {
  if (stop?.status !== "attention") return "";
  return instamartRefused(provider, stop)
    ? INSTAMART_BUSY
    : ATTENTION_TEXT[stop.reason];
}

const names = (stores: readonly Provider[]) =>
  stores.map((provider) => STORES[provider].name);

function Section({
  title,
  detail,
  action,
  children,
}: {
  title: string;
  detail?: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <View style={s.section}>
      <View style={s.head}>
        <View style={s.grow}>
          <Text accessibilityRole="header" style={s.title}>
            {title}
          </Text>
          {detail ? <Text style={s.detail}>{detail}</Text> : null}
        </View>
        {action}
      </View>
      {children}
    </View>
  );
}

/** What a store needs comes first: without it its prices are missing. */
function Attention({
  needs,
  states,
  stops,
  manage,
}: {
  needs: readonly Provider[];
  states: Connections;
  stops: Stops;
  manage: () => void;
}) {
  const [first] = needs;
  if (!first) return null;
  const signIn = needs.filter((provider) => {
    const stop = stops[provider];
    return stop
      ? connectionState(stop) === "login"
      : states[provider] === "login";
  });
  const listed = (stores: readonly Provider[]) =>
    stores.length > 2 ? `${stores.length} stores` : names(stores).join(" and ");
  return (
    <Row
      title={`${listed(needs)} ${needs.length > 1 ? "need" : "needs"} attention`}
      detail={
        signIn.length
          ? `Sign in to ${listed(signIn)}`
          : needs.length === 1
            ? stopText(first, stops[first])
            : ""
      }
      lead={<Warning size={space.xl} />}
      onPress={manage}
      last
    />
  );
}

function Stores({
  width,
  states,
  connected,
  needs,
  syncing,
  unticked,
  unconfirmed,
  stops,
  manage,
}: {
  width: number;
  states: Connections;
  connected: readonly Provider[];
  needs: readonly Provider[];
  syncing: readonly Provider[];
  /** Connected, but their place isn't confirmed now. */
  unticked: readonly Provider[];
  /** Those of `unticked` with nothing else to say: read since the start, and not being set. */
  unconfirmed: readonly Provider[];
  stops: Stops;
  manage: () => void;
}) {
  // A cell grows with the text, so that no word of a store's name is cut.
  const least = STORE * Math.max(1, useWindowDimensions().fontScale);
  const columns = Math.max(
    1,
    Math.floor((width + space.m) / (least + space.m)),
  );
  const alone = columns === 1;
  const cell = Math.floor((width - space.m * (columns - 1)) / columns);
  const open = openStoreCount(states);
  const order = [
    ...connected,
    ...PROVIDERS.filter((provider) => !connected.includes(provider)),
  ];
  return (
    <Section
      title="Your stores"
      detail={`${connected.length} of ${open} connected${unconfirmed.length ? `. ${UNCONFIRMED}: ${names(unconfirmed).join(", ")}` : ""}`}
      action={
        connected.length < open && (
          <Button
            accessibilityLabel="Connect stores"
            onPress={manage}
            style={s.link}
          >
            <Text style={s.linkText}>Connect stores</Text>
          </Button>
        )
      }
    >
      <View style={s.stores}>
        {order.map((provider) => {
          const state = states[provider];
          const { name } = STORES[provider];
          const on = connected.includes(provider);
          const attention = needs.includes(provider);
          const closed = typeof state === "object";
          const waits = syncing.includes(provider);
          const ticked =
            on && !attention && !waits && !unticked.includes(provider);
          const stop = attention && stopText(provider, stops[provider]);
          const said = closed
            ? `closed · opens ${state.opens}`
            : attention
              ? `needs attention${stop ? `. ${stop}` : ""}`
              : waits
                ? "syncing"
                : ticked
                  ? "connected"
                  : !on
                    ? "not connected"
                    : unconfirmed.includes(provider)
                      ? "location not confirmed"
                      : undefined;
          const note = closed
            ? `Opens ${state.opens}`
            : waits
              ? "Syncing…"
              : undefined;
          return (
            <Button
              key={provider}
              accessibilityLabel={said ? `${name}, ${said}` : name}
              // Not read yet since the start: heard as connected, without a word on its place.
              accessibilityValue={said ? undefined : { text: "connected" }}
              onPress={manage}
              style={[s.store, { width: cell }, alone && s.line]}
            >
              <View>
                <StoreMark provider={provider} size={MARK} />
                {(ticked || attention || !(on || note)) && (
                  <View style={[s.sign, ticked && s.ticked]}>
                    {attention ? (
                      <Warning size={space.l} />
                    ) : (
                      <Icon
                        name={ticked ? "check" : "plus"}
                        size={space.m}
                        color={ticked ? c.onGreen : c.ivory}
                      />
                    )}
                  </View>
                )}
              </View>
              <View style={s.words}>
                <Text style={[s.storeName, !on && s.muted, alone && s.beside]}>
                  {name}
                </Text>
                {note && (
                  <Text style={[s.storeName, s.muted, alone && s.beside]}>
                    {note}
                  </Text>
                )}
              </View>
            </Button>
          );
        })}
      </View>
    </Section>
  );
}

function FirstRun({ manage }: { manage: () => void }) {
  return (
    <View style={s.section}>
      <View style={s.marks}>
        {PROVIDERS.map((provider) => (
          <StoreMark key={provider} provider={provider} small />
        ))}
      </View>
      <Text style={s.introBody}>{names(PROVIDERS).join(", ")}</Text>
      <Text accessibilityRole="header" style={s.introTitle}>
        Compare your grocery apps in one search
      </Text>
      <Text style={s.introBody}>
        Connect the stores you already use. thriftto checks each one for your
        PIN and shows the lowest price.
      </Text>
      <Action kind="main" label="Connect stores" onPress={manage} />
    </View>
  );
}

export function Home({
  width,
  states,
  connected,
  unconfirmed = [],
  waking = [],
  elsewhere = [],
  pending = [],
  stops = {},
  recent,
  search,
  focus,
  manage,
}: {
  width: number;
  states: Connections;
  connected: readonly Provider[];
  /** Only a place that is confirmed now has a tick. */
  unconfirmed?: readonly Provider[];
  /** Those of `unconfirmed` not read yet since the start. Nothing is wrong with them. */
  waking?: readonly Provider[];
  /** Their page showed another place. */
  elsewhere?: readonly Provider[];
  /** Their place is being set, or about to be. */
  pending?: readonly Provider[];
  /** Last asked for a sign-in or a check, or refused, at a search too. The store may still be connected. */
  stops?: Stops;
  recent: readonly RecentItem[];
  search: (query: string) => void;
  focus: () => void;
  manage: () => void;
}) {
  const left = recent.slice(0, RECENT);
  const syncing = pending.filter(
    (provider) => typeof states[provider] !== "object",
  );
  // A store that was never set up is only "not connected". One being set needs nothing yet, connected or not.
  const needs = PROVIDERS.filter(
    (provider) =>
      !syncing.includes(provider) &&
      (connected.includes(provider)
        ? elsewhere.includes(provider) || !!stops[provider]
        : typeof states[provider] === "string"),
  );
  const started = connected.length + syncing.length > 0;
  return (
    <View style={s.home}>
      <Attention needs={needs} states={states} stops={stops} manage={manage} />
      {!started && <FirstRun manage={manage} />}
      {left.length > 0 && (
        <Section title="Where you left off">
          <View>
            {left.map((item, index) => (
              <Row
                key={`${item.label}:${item.pack}`}
                title={item.label}
                detail={item.pack}
                spoken={`Search for ${item.label}, ${item.pack}`}
                lead={
                  <ProductImage uri={item.imageUrl} provider={item.provider} />
                }
                onPress={() => search(item.label)}
                last={index === left.length - 1}
              />
            ))}
          </View>
        </Section>
      )}
      <Section title="Common groceries">
        <View style={s.chips}>
          {groceries.map(({ name }) => (
            <Chip
              key={name}
              label={name}
              spoken={`Search for ${name}`}
              onPress={() => search(name.toLowerCase())}
            />
          ))}
          <Chip
            icon="search"
            label="Something else"
            spoken="Search for something else"
            onPress={focus}
          />
        </View>
      </Section>
      {started && (
        <Stores
          width={width}
          states={states}
          connected={connected}
          needs={needs}
          syncing={syncing}
          unticked={unconfirmed}
          unconfirmed={connected.filter(
            (provider) =>
              unconfirmed.includes(provider) &&
              !waking.includes(provider) &&
              !needs.includes(provider) &&
              !syncing.includes(provider),
          )}
          stops={stops}
          manage={manage}
        />
      )}
    </View>
  );
}

const s = StyleSheet.create({
  home: { gap: space.xl, paddingTop: space.m, paddingBottom: space.xl },
  section: { gap: space.m },
  head: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    columnGap: space.s,
  },
  // Sized by its words, so large text sends the action to the next line instead of squeezing them.
  grow: { flexGrow: 1, flexShrink: 1, minWidth: 0 },
  title: { ...t.heading, color: c.ivory },
  detail: { ...t.meta, color: c.muted },
  link: { borderRadius: 0 },
  linkText: {
    ...t.label,
    color: c.ivory,
    textDecorationLine: "underline",
  },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: space.s },
  stores: {
    flexDirection: "row",
    flexWrap: "wrap",
    columnGap: space.m,
    rowGap: space.l,
  },
  store: {
    borderRadius: 0,
    flexDirection: "column",
    justifyContent: "flex-start",
    // Lets the sign stand over the mark's corner.
    overflow: "visible",
    gap: space.s,
  },
  // With the largest text a store has the whole width, its name beside its mark.
  line: { flexDirection: "row", gap: space.m },
  words: { flexShrink: 1 },
  sign: {
    position: "absolute",
    right: -space.s,
    bottom: -space.xs,
    width: space.xl,
    height: space.xl,
    borderRadius: radius.pill,
    borderWidth: 2,
    borderColor: c.ink,
    backgroundColor: c.tile,
    alignItems: "center",
    justifyContent: "center",
  },
  ticked: { backgroundColor: c.green },
  storeName: { ...t.caption, color: c.ivory, textAlign: "center" },
  beside: { textAlign: "left" },
  muted: { color: c.muted },
  marks: { flexDirection: "row", flexWrap: "wrap", gap: space.s },
  introTitle: { ...t.heading, color: c.ivory },
  introBody: { ...t.body, color: c.muted },
});
