import type { ReactNode } from "react";
import { StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { PROVIDERS, type Provider, STORES } from "./capture";
import { Action, Chip, Row, Warning } from "./kit/parts";
import { ProductImage } from "./ProductImage";
import { groceries, type RecentItem } from "./products";
import { type Connections, openStoreCount } from "./search";
import { radius, space, type as t } from "./tokens";
import { Button, palette as c, Icon, StoreMark } from "./ui";

const RECENT = 4;
const MARK = 48;
/** The narrowest a store's name still reads in, at normal text size. */
const STORE = 64;

const needsYou = (state: Connections[Provider]) =>
  state === "address" || state === "retry";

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
  states,
  manage,
}: {
  states: Connections;
  manage: () => void;
}) {
  const names = PROVIDERS.filter((provider) => needsYou(states[provider])).map(
    (provider) => STORES[provider].name,
  );
  if (!names.length) return null;
  return (
    <Row
      title={
        names.length > 2
          ? `${names.length} stores need attention`
          : `${names.join(" and ")} ${names.length > 1 ? "need" : "needs"} attention`
      }
      lead={<Warning size={space.xl} />}
      end={<Icon name="next" size={space.l} color={c.muted} />}
      onPress={manage}
      last
    />
  );
}

function Stores({
  width,
  states,
  connected,
  unconfirmed,
  manage,
}: {
  width: number;
  states: Connections;
  connected: readonly Provider[];
  unconfirmed: readonly Provider[];
  manage: () => void;
}) {
  const { fontScale } = useWindowDimensions();
  const columns = Math.max(
    2,
    Math.floor((width + space.m) / (STORE * fontScale + space.m)),
  );
  const cell = Math.floor((width - space.m * (columns - 1)) / columns);
  const open = openStoreCount(states);
  const order = [
    ...connected,
    ...PROVIDERS.filter((provider) => !connected.includes(provider)),
  ];
  return (
    <Section
      title="Your stores"
      detail={`${connected.length} of ${open} connected`}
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
          const on = state === "connected";
          const ticked = on && !unconfirmed.includes(provider);
          const attention = needsYou(state);
          const closed = typeof state === "object";
          return (
            <Button
              key={provider}
              accessibilityLabel={
                on && !ticked
                  ? name
                  : `${name}, ${closed ? `closed · opens ${state.opens}` : on ? "connected" : attention ? "needs attention" : "not connected"}`
              }
              onPress={manage}
              style={[s.store, { width: cell }]}
            >
              <View>
                <StoreMark provider={provider} size={MARK} />
                {!closed && (ticked || !on) && (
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
              <Text style={[s.storeName, !on && s.muted]}>
                {closed ? `${name}\nOpens ${state.opens}` : name}
              </Text>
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
  recent: readonly RecentItem[];
  search: (query: string) => void;
  focus: () => void;
  manage: () => void;
}) {
  const left = recent.slice(0, RECENT);
  return (
    <View style={s.home}>
      <Attention states={states} manage={manage} />
      {!connected.length && <FirstRun manage={manage} />}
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
                end={<Icon name="next" size={space.l} color={c.muted} />}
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
      {connected.length > 0 && (
        <Stores
          width={width}
          states={states}
          connected={connected}
          unconfirmed={unconfirmed}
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
  muted: { color: c.muted },
  marks: { flexDirection: "row", flexWrap: "wrap", gap: space.s },
  introTitle: { ...t.heading, color: c.ivory },
  introBody: { ...t.body, color: c.muted },
});
