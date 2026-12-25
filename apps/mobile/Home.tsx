import {
  Image,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import { mediaUrl, PROVIDERS, type Provider, STORES } from "./capture";
import { groceries, type RecentItem } from "./products";
import { type Connections, openStoreCount } from "./search";
import { radius, space, type as t } from "./tokens";
import { Button, palette as c, Icon, StoreMark } from "./ui";

const COLUMNS = 4;
const GAP = space.l;

function Divider() {
  return <View style={s.divider} />;
}

function Section({
  title,
  detail,
  action,
}: {
  title: string;
  detail?: string;
  action?: { label: string; accessibilityLabel: string; onPress: () => void };
}) {
  return (
    <View style={s.section}>
      <View style={s.grow}>
        <Text accessibilityRole="header" style={s.title}>
          {title}
        </Text>
        {detail ? <Text style={s.detail}>{detail}</Text> : null}
      </View>
      {action && (
        <Button
          accessibilityLabel={action.accessibilityLabel}
          onPress={action.onPress}
          style={s.link}
        >
          <Text style={s.linkText}>{action.label}</Text>
          <Icon name="next" size={14} color={c.ivory} />
        </Button>
      )}
    </View>
  );
}

function StoreStrip({
  states,
  connected,
  count,
  unconfirmed,
  manage,
}: {
  states: Connections;
  connected: readonly Provider[];
  count: number;
  unconfirmed: readonly Provider[];
  manage: () => void;
}) {
  // The tile grows with the text, so that no word of a store's name is cut.
  const { fontScale } = useWindowDimensions();
  const width = Math.round(60 * Math.max(1, fontScale));
  const order = [
    ...connected,
    ...PROVIDERS.filter((provider) => !connected.includes(provider)),
  ];
  return (
    <>
      <Section
        title="Your stores"
        detail={`${count} of ${openStoreCount(states)} connected`}
        {...(count < openStoreCount(states)
          ? {
              action: {
                label: "Connect more",
                accessibilityLabel: "Connect more stores",
                onPress: manage,
              },
            }
          : {})}
      />
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={s.stores}
      >
        {order.map((provider) => {
          const state = states[provider];
          const on = state === "connected";
          const ticked = on && !unconfirmed.includes(provider);
          const attention = state === "address" || state === "retry";
          return (
            <Button
              key={provider}
              accessibilityLabel={
                on && !ticked
                  ? STORES[provider].name
                  : `${STORES[provider].name}, ${typeof state === "object" ? `closed · opens ${state.opens}` : on ? "connected" : attention ? "needs attention" : "not connected"}`
              }
              onPress={manage}
              style={[s.store, { width }]}
            >
              <View style={!on && !attention && s.off}>
                <StoreMark provider={provider} size={52} />
              </View>
              {(ticked || attention) && (
                <View
                  style={[
                    s.status,
                    // At the corner of the 52-point mark, however wide the tile is.
                    { right: (width - 60) / 2 },
                    { backgroundColor: on ? c.green : c.amber },
                  ]}
                >
                  {on ? (
                    <Icon name="check" size={12} color={c.onGreen} />
                  ) : (
                    <Text allowFontScaling={false} style={s.alert}>
                      !
                    </Text>
                  )}
                </View>
              )}
              <Text numberOfLines={2} style={[s.storeName, !on && s.muted]}>
                {STORES[provider].name}
              </Text>
              {typeof state === "object" && (
                <Text style={[s.storeName, s.muted]}>Opens {state.opens}</Text>
              )}
            </Button>
          );
        })}
      </ScrollView>
    </>
  );
}

function FirstRun({ manage }: { manage: () => void }) {
  return (
    <View style={s.intro}>
      <View style={s.marks}>
        {PROVIDERS.map((provider) => (
          <StoreMark key={provider} provider={provider} small />
        ))}
      </View>
      <Text style={s.introBody}>
        {PROVIDERS.map((provider) => STORES[provider].name).join(", ")}
      </Text>
      <Text accessibilityRole="header" style={s.introTitle}>
        Compare your grocery apps in one search
      </Text>
      <Text style={s.introBody}>
        Connect the stores you already use. thriftto checks each one for your
        PIN and shows the lowest price.
      </Text>
      <Button
        accessibilityLabel="Connect stores"
        onPress={manage}
        style={s.primary}
      >
        <Text style={s.primaryText}>Connect stores</Text>
      </Button>
    </View>
  );
}

export function Home({
  width,
  states,
  connected,
  count,
  unconfirmed = [],
  recent,
  search,
  focus,
  manage,
}: {
  width: number;
  states: Connections;
  connected: readonly Provider[];
  /** How many of them have their place confirmed. */
  count: number;
  /** Only a place that is confirmed now has a tick. */
  unconfirmed?: readonly Provider[];
  recent: readonly RecentItem[];
  search: (query: string) => void;
  focus: () => void;
  manage: () => void;
}) {
  const tile = Math.floor((width - GAP * (COLUMNS - 1)) / COLUMNS);
  return (
    <View style={s.home}>
      {connected.length ? (
        <StoreStrip
          states={states}
          connected={connected}
          count={count}
          unconfirmed={unconfirmed}
          manage={manage}
        />
      ) : (
        <FirstRun manage={manage} />
      )}
      {recent.length > 0 && (
        <>
          <Divider />
          <Section title="Buy again" detail="From your cart" />
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={s.rail}
          >
            {recent.map((item) => {
              const uri = mediaUrl(item.provider, item.imageUrl);
              return (
                <Button
                  key={`${item.label}:${item.pack}`}
                  accessibilityLabel={`Search for ${item.label}, ${item.pack}`}
                  onPress={() => search(item.label)}
                  style={s.again}
                >
                  <View style={s.againPhoto}>
                    {uri ? (
                      <Image
                        source={{ uri }}
                        style={s.againImage}
                        resizeMode="contain"
                        accessibilityIgnoresInvertColors
                      />
                    ) : (
                      <Icon name="bag" size={28} color={c.blank} />
                    )}
                  </View>
                  <Text numberOfLines={2} style={s.againName}>
                    {item.label}
                  </Text>
                  <Text style={s.againPack}>{item.pack}</Text>
                </Button>
              );
            })}
          </ScrollView>
        </>
      )}
      <Divider />
      <Section title="Shop by category" />
      <View style={s.grid}>
        {groceries.map(({ name, short: label, image }) => (
          <Button
            key={name}
            accessibilityLabel={`Search for ${name}`}
            onPress={() => search(name.toLowerCase())}
            style={[s.category, { width: tile }]}
          >
            <View style={s.categoryPhoto}>
              <Image
                source={image}
                style={s.categoryImage}
                resizeMode="contain"
                accessibilityIgnoresInvertColors
              />
            </View>
            <Text numberOfLines={1} style={s.categoryName}>
              {label}
            </Text>
          </Button>
        ))}
        <Button
          accessibilityLabel="Search for something else"
          onPress={focus}
          style={[s.category, { width: tile }]}
        >
          <View style={s.categoryPhoto}>
            <Icon name="search" size={26} color={c.muted} />
          </View>
          <Text numberOfLines={1} style={s.categoryName}>
            More
          </Text>
        </Button>
      </View>
      <Divider />
    </View>
  );
}

const s = StyleSheet.create({
  home: { paddingTop: space.s },
  // Sized by its words, so large text sends the action to the next line instead of squeezing them.
  grow: { flexGrow: 1, flexShrink: 1, minWidth: 0 },
  section: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "flex-end",
    gap: space.s,
    marginTop: space.l,
    marginBottom: space.m,
  },
  divider: {
    height: space.s,
    marginHorizontal: -space.m,
    marginTop: space.xl,
    backgroundColor: c.band,
  },
  title: { ...t.title, color: c.ivory },
  detail: { ...t.caption, color: c.muted },
  link: { gap: 2, minHeight: 32, minWidth: 0, paddingLeft: space.s },
  linkText: { ...t.label, color: c.ivory },
  stores: { gap: space.m, paddingRight: space.l },
  store: {
    borderRadius: 0,
    width: 60,
    minWidth: 60,
    gap: 6,
    flexDirection: "column",
    justifyContent: "flex-start",
  },
  off: { opacity: 0.45 },
  status: {
    position: "absolute",
    top: 36,
    right: 0,
    width: 18,
    height: 18,
    borderRadius: 9,
    borderWidth: 2,
    borderColor: c.ink,
    alignItems: "center",
    justifyContent: "center",
  },
  alert: { fontSize: 11, lineHeight: 14, fontWeight: "700", color: c.onGreen },
  storeName: { ...t.micro, color: c.ivory, textAlign: "center" },
  muted: { color: c.muted },
  intro: {
    marginTop: space.l,
    padding: space.l,
    gap: space.s,
    borderRadius: radius.l,
    backgroundColor: c.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: c.border,
  },
  marks: { flexDirection: "row", gap: 6, marginBottom: space.s },
  introTitle: { ...t.heading, color: c.ivory },
  introBody: { ...t.meta, color: c.muted },
  primary: {
    marginTop: space.s,
    minHeight: 48,
    borderRadius: radius.m,
    backgroundColor: c.green,
  },
  primaryText: { ...t.bodyStrong, color: c.onGreen },
  rail: { gap: space.m, paddingRight: space.l },
  again: {
    borderRadius: 0,
    width: 96,
    minWidth: 96,
    flexDirection: "column",
    alignItems: "flex-start",
    justifyContent: "flex-start",
    gap: 2,
  },
  againPhoto: {
    width: 96,
    height: 96,
    marginBottom: space.xs,
    borderRadius: radius.m,
    backgroundColor: c.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: c.border,
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
  },
  againImage: { width: 80, height: 80 },
  againName: { ...t.caption, fontWeight: "600", color: c.ivory, width: "100%" },
  againPack: { ...t.caption, color: c.muted, width: "100%" },
  grid: {
    flexDirection: "row",
    flexWrap: "wrap",
    columnGap: GAP,
    rowGap: space.xl,
  },
  category: {
    borderRadius: 0,
    flexDirection: "column",
    justifyContent: "flex-start",
    gap: space.s,
    minWidth: 0,
  },
  categoryPhoto: {
    width: "100%",
    aspectRatio: 1,
    borderRadius: radius.m,
    backgroundColor: c.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: c.border,
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
  },
  categoryImage: { width: "68%", height: "68%" },
  categoryName: { ...t.label, color: c.ivory, textAlign: "center" },
});
