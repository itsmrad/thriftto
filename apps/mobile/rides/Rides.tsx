/**
 * The Rides tab: one trip typed once, then its fares. The person refreshes; nothing does it by
 * itself. The app keeps the tab mounted while another one is shown.
 */
import { useEffect, useState } from "react";
import {
  AppState,
  BackHandler,
  KeyboardAvoidingView,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import type {
  RidePlace,
  RideTrip,
} from "../../../packages/capture/src/rides/answer.ts";
import { numerals, radius, space, type } from "../tokens";
import { Button, palette as c, design } from "../ui";
import { madeUp } from "./build.ts";
import { CompanyPage } from "./CompanyPage.tsx";
import { CompanyRead } from "./CompanyRead.tsx";
import { type Company, companies, screenWords } from "./companies.ts";
import {
  CHECK,
  comparable,
  fareText,
  lowest,
  type Row,
  readAt,
  runs,
  type Status,
  sortRows,
  WORDS,
} from "./fares.ts";
import { rests } from "./loads.ts";
import { PlaceField } from "./PlaceField.tsx";
import { placeLine } from "./places.ts";
import { useWindow } from "./window.ts";

/** All of one reading ends by then. Longer than the page script's own limit. */
export const READ_LIMIT_MS = 25_000;
/** Fares read longer ago would pass for today's. */
export const OLD_MS = 30 * 60_000;

type Search = { n: number; trip: RideTrip };
type Statuses = Record<string, Status>;

/** What is still being read ends here. Taking its page away also drops a late answer. */
const end = (state: "slow" | "stopped") => (before: Statuses) =>
  Object.fromEntries(
    Object.entries(before).map(([id, status]) => [
      id,
      status.state === "loading" ? { state } : status,
    ]),
  );

/** Nothing of a reading stays once its fares are old, so no "Lowest shown" either. */
const unlessOld = (before: Statuses): Statuses =>
  Object.values(before).some(
    (status) =>
      status.state === "fares" && Math.abs(Date.now() - status.at) > OLD_MS,
  )
    ? {}
    : before;

/** `active`: this tab is the one shown. Else no window of ours is open and nothing loads. */
export function Rides({ active }: { active: boolean }) {
  const [all] = useState(companies);
  const [pickup, setPickup] = useState<RidePlace>();
  const [drop, setDrop] = useState<RidePlace>();
  const [search, setSearch] = useState<Search>();
  const [statuses, setStatuses] = useState<Statuses>({});
  const [page, setPage] = useState<Company>();
  /** The fare whose tap opened the page. */
  const [tapped, setTapped] = useState<Row>();

  const { title, button } = screenWords(all);
  const same = !!pickup && !!drop && placeLine(pickup) === placeLine(drop);

  /** Another pickup or drop: what was read is for another trip. */
  function change(set: typeof setPickup, place: RidePlace | undefined) {
    set(place);
    setSearch(undefined);
    setPage(undefined);
  }
  function ask() {
    if (!pickup || !drop || same) return;
    // After a refusal or a check, and at the limit, CompanyRead loads nothing and says why.
    setStatuses(
      Object.fromEntries(
        all
          .filter((company) => company.reads)
          .map((company) => [company.id, { state: "loading" }]),
      ),
    );
    setSearch((last) => ({ n: (last?.n ?? 0) + 1, trip: { pickup, drop } }));
  }

  const rows: Row[] = [];
  if (search)
    for (const company of all) {
      const status = statuses[company.id];
      if (status?.state === "fares")
        for (const fare of status.fares)
          rows.push({
            key: `${company.id}:${fare.id}`,
            company: company.id,
            fare,
            at: status.at,
            check: status.check,
          });
    }
  const loading =
    !!search &&
    all.some((company) => statuses[company.id]?.state === "loading");
  const cheapest = loading ? undefined : lowest(rows);
  /** Fares, or why there are none, are on the screen. */
  const asked = !!search && Object.keys(statuses).length > 0;
  const reading = active && loading;
  const { there, onShow } = useWindow(reading);
  const stop = () => setStatuses(end("stopped"));
  useEffect(() => {
    if (!reading) return;
    const timer = setTimeout(() => setStatuses(end("slow")), READ_LIMIT_MS);
    return () => clearTimeout(timer);
  }, [reading]);
  useEffect(() => {
    if (!active) setStatuses(end("stopped"));
  }, [active]);
  // Back to this tab, or to the app with it open. Nothing loads for it: the person asks again.
  useEffect(() => {
    if (!active) return;
    const drop = () => setStatuses(unlessOld);
    drop();
    const back = AppState.addEventListener("change", (next) => {
      if (next === "active") drop();
    });
    return () => back.remove();
  }, [active]);
  // Android's Back over an open page. While our window covers it, the window gets it.
  useEffect(() => {
    if (!active || !page) return;
    const back = BackHandler.addEventListener("hardwareBackPress", () => {
      setPage(undefined);
      return true;
    });
    return () => back.remove();
  }, [active, page]);
  const byId = (id: string) => all.find((company) => company.id === id);

  return (
    <SafeAreaView edges={["top", "left", "right"]} style={s.screen}>
      {/* Below our window, never in it: a key would reach the page. */}
      {there &&
        search &&
        all.map((company) =>
          company.url && statuses[company.id]?.state === "loading" ? (
            <CompanyRead
              key={`${company.id}:${search.n}`}
              id={company.id}
              trip={search.trip}
              url={company.url(search.trip)}
              script={company.script}
              done={(status) =>
                setStatuses((before) => ({
                  ...before,
                  [company.id]: status,
                }))
              }
            />
          ) : null,
        )}
      {page?.url && search ? (
        <CompanyPage
          key={page.url(search.trip)}
          id={page.id}
          name={page.name}
          url={page.url(search.trip)}
          trip={search.trip}
          row={tapped}
          active={active}
          leave={() => setPage(undefined)}
        />
      ) : (
        <KeyboardAvoidingView style={s.screen} behavior={design.keyboard}>
          <Text accessibilityRole="header" style={s.heading}>
            {title}
          </Text>
          <ScrollView
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={s.content}
          >
            {madeUp && (
              <Text style={s.test}>
                Test build: made-up places and companies. Nothing here is real.
              </Text>
            )}
            <View style={s.card}>
              <PlaceField
                label="Pickup"
                value={pickup}
                active={active}
                choose={(place) => change(setPickup, place)}
              />
              <View style={s.divider} />
              <PlaceField
                label="Drop"
                value={drop}
                active={active}
                choose={(place) => change(setDrop, place)}
              />
            </View>
            {same && (
              <Text style={s.note}>Pickup and drop are the same place.</Text>
            )}
            {pickup && drop && !same && (
              <Button
                accessibilityLabel={asked ? "Refresh fares" : button}
                disabled={loading}
                onPress={ask}
                style={asked ? s.secondary : s.primary}
              >
                <Text style={asked ? s.secondaryText : s.primaryText}>
                  {asked ? "Refresh fares" : button}
                </Text>
              </Button>
            )}
            {asked && (
              <View>
                {runs(sortRows(rows)).map((run) => {
                  const company = byId(run[0].company);
                  const status = statuses[run[0].company];
                  return (
                    <View key={run[0].key} style={s.run}>
                      {run.map((row) => (
                        <FareRow
                          key={row.key}
                          name={company?.name ?? ""}
                          row={row}
                          cheapest={row.key === cheapest}
                          open={() => {
                            setTapped(row);
                            setPage(company);
                          }}
                        />
                      ))}
                      {status?.state === "fares" && (
                        <View accessible>
                          <Text style={s.address}>
                            {company?.name}'s pickup: {status.pickup}
                          </Text>
                          <Text style={s.address}>
                            {company?.name}'s drop: {status.drop}
                          </Text>
                        </View>
                      )}
                    </View>
                  );
                })}
                {all.map((company) => {
                  const status = company.reads
                    ? statuses[company.id]
                    : undefined;
                  if (status?.state === "fares") return null;
                  const words = status ? WORDS[status.state] : company.note;
                  const opens =
                    !!company.url &&
                    !rests(status) &&
                    status?.state !== "limit" &&
                    status?.state !== "loading";
                  const body = (
                    <View key="body" style={s.grow}>
                      <Text style={s.name}>{company.name}</Text>
                      <Text style={s.under}>{words}</Text>
                      {opens && (
                        <Text style={s.changeText}>
                          Open {company.name}'s page
                        </Text>
                      )}
                    </View>
                  );
                  return opens ? (
                    <Button
                      key={company.id}
                      accessibilityLabel={`${company.name}. ${words} Open its page`}
                      onPress={() => {
                        setTapped(undefined);
                        setPage(company);
                      }}
                      style={s.row}
                    >
                      {body}
                    </Button>
                  ) : (
                    <View key={company.id} accessible style={s.row}>
                      {body}
                    </View>
                  );
                })}
                {comparable(rows) && !loading && !cheapest && (
                  <Text style={s.note}>
                    The lowest fares overlap, so thriftto doesn't say which is
                    cheaper.
                  </Text>
                )}
              </View>
            )}
          </ScrollView>
        </KeyboardAvoidingView>
      )}
      {reading && (
        <Modal
          transparent
          // An iPhone takes away what lies under a full-screen window, and the pages lie there.
          presentationStyle="overFullScreen"
          statusBarTranslucent
          navigationBarTranslucent
          animationType="none"
          onShow={onShow}
          onRequestClose={stop}
        >
          <SafeAreaView style={s.shade}>
            <View accessibilityViewIsModal style={s.sheet}>
              <Text accessibilityRole="header" style={s.name}>
                Reading fares from{" "}
                {all
                  .filter(({ id }) => statuses[id]?.state === "loading")
                  .map(({ name }) => name)
                  .join(", ")}
                …
              </Text>
              <Text style={s.under}>
                At most 25 seconds. No ride is booked.
              </Text>
              <Button
                accessibilityLabel="Stop reading fares"
                onPress={stop}
                style={s.secondary}
              >
                <Text style={s.secondaryText}>Stop</Text>
              </Button>
            </View>
          </SafeAreaView>
        </Modal>
      )}
    </SafeAreaView>
  );
}

function FareRow({
  name,
  row,
  cheapest,
  open,
}: {
  name: string;
  row: Row;
  cheapest: boolean;
  open: () => void;
}) {
  const { vehicle, waitMin, fare } = row.fare;
  const words = [
    vehicle,
    waitMin === null ? "" : `${waitMin} min wait`,
    cheapest ? "Lowest shown" : "",
  ]
    .filter(Boolean)
    .join(" · ");
  const amount = fare ? fareText(fare) : "Fare not read";
  const check = row.check && fare ? CHECK : "";
  return (
    <Button
      accessibilityLabel={`${name}, ${words}, ${amount}, ${check && `${check}, `}${readAt(row.at)}. Open its page`}
      onPress={open}
      style={s.fareRow}
    >
      <View style={s.grow}>
        <Text style={s.name}>{name}</Text>
        <Text style={s.under}>{words}</Text>
        {!!check && <Text style={s.check}>{check}</Text>}
      </View>
      <View style={s.end}>
        <Text style={fare ? s.fare : s.under}>{amount}</Text>
        <Text style={s.under}>{readAt(row.at)}</Text>
      </View>
    </Button>
  );
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: c.ink },
  grow: { flex: 1, minWidth: 0 },
  heading: {
    ...type.heading,
    color: c.ivory,
    paddingHorizontal: space.l,
    paddingVertical: space.s,
  },
  content: { padding: space.l, paddingTop: space.s, gap: space.m },
  test: { ...type.meta, color: c.amber },
  card: {
    gap: space.m,
    padding: space.l,
    borderRadius: radius.l,
    backgroundColor: c.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: c.border,
  },
  divider: { height: StyleSheet.hairlineWidth, backgroundColor: c.border },
  note: { ...type.meta, color: c.muted, paddingTop: space.s },
  primary: {
    minHeight: 52,
    borderRadius: radius.m,
    backgroundColor: c.green,
  },
  primaryText: { ...type.bodyStrong, color: c.onGreen },
  secondary: {
    minHeight: 48,
    borderRadius: radius.m,
    backgroundColor: c.raised,
  },
  secondaryText: { ...type.bodyStrong, color: c.ivory },
  row: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.s,
    paddingVertical: space.m,
    borderRadius: 0,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: c.border,
  },
  name: { ...type.bodyStrong, color: c.ivory },
  under: { ...type.meta, color: c.muted },
  /** One company's rows, then the page's own two addresses for them. */
  run: {
    paddingBottom: space.m,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: c.border,
  },
  fareRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.s,
    paddingVertical: space.m,
    borderRadius: 0,
  },
  address: { ...type.meta, color: c.muted },
  check: { ...type.meta, color: c.amber },
  changeText: {
    ...type.label,
    color: c.ivory,
    textDecorationLine: "underline",
    paddingTop: space.xs,
  },
  shade: {
    flex: 1,
    justifyContent: "flex-end",
    backgroundColor: "#000000A3",
  },
  sheet: {
    gap: space.m,
    margin: space.l,
    padding: space.l,
    borderRadius: radius.l,
    backgroundColor: c.surface,
  },
  end: { alignItems: "flex-end" },
  fare: { ...type.price, ...numerals, color: c.ivory },
});
