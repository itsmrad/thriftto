import { useEffect, useRef } from "react";
import {
  AccessibilityInfo,
  type HostInstance,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import { type Provider, STORES } from "./capture";
import { asksUser, type Header, placeOf } from "./confirm-area";
import type { Area } from "./location";
import {
  anotherPlace,
  BY_YOU,
  byMapText,
  byYouAt,
  UNCONFIRMED,
} from "./shopping";
import { Button, palette as c, design } from "./ui";

/** Its text, what a screen reader says, and what it does. */
type Action = [text: string, label: string, act: () => void];
type Row = {
  lines: string[];
  /** The store's own words. */
  shown?: string;
  main?: Action;
  actions: Action[];
};

/** What a store shows as its place, and the user's own answer to it. Part of the store's row. */
export function ConfirmArea({
  provider,
  area,
  header,
  byYou,
  byMap,
  differs,
  elsewhere,
  looking,
  asking,
  asks,
  ask,
  confirm,
  takeBack,
  open,
  editLocation,
}: {
  provider: Provider;
  area: Area | undefined;
  /** Null: read, but not clear. Undefined: not read since the start or the last visit. */
  header: Header | null | undefined;
  /** The user's yes counts at the moment. */
  byYou: boolean;
  /** That yes was the store's map's, not the user's. */
  byMap?: boolean;
  /** It ended because the store shows something else now. */
  differs: boolean;
  /** Its page showed another place, so its prices count nowhere. */
  elsewhere: boolean;
  looking: boolean;
  asking: boolean;
  /** The list was opened for this question, so it is asked as if "Check" was tapped. */
  asks: boolean;
  ask: () => void;
  confirm: () => void;
  takeBack: () => void;
  open: () => void;
  editLocation: () => void;
}) {
  const large = useWindowDimensions().fontScale > 1.4;
  const name = STORES[provider].name;
  const said = useRef<HostInstance>(null);
  // Only the user's own tap moves a screen reader to the new line, and it says it once.
  const tapped = useRef<"question" | "answer">(undefined);
  function focus() {
    if (said.current)
      AccessibilityInfo.sendAccessibilityEvent(said.current, "focus");
  }
  // biome-ignore lint/correctness/useExhaustiveDependencies: It runs when the answer to the tap shows.
  useEffect(() => {
    if (tapped.current === "answer") focus();
    tapped.current = undefined;
  }, [byYou]);
  // The question closes before the yes counts, so this leaves that tap alone.
  // biome-ignore lint/correctness/useExhaustiveDependencies: It runs when the question shows, or what stands in for it.
  useEffect(() => {
    if (tapped.current !== "question" || !asking) return;
    focus();
    if (!looking) tapped.current = undefined;
  }, [asking, looking]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: Only as the row shows.
  useEffect(() => {
    if (!asks) return;
    tapped.current = "question";
    ask();
  }, []);
  const answer = (act: () => void) => () => {
    tapped.current = "answer";
    act();
  };
  const place = placeOf(provider, header, area ?? { pin: "" });
  const change: Action = [`Change it in ${name}`, `Change it in ${name}`, open];
  const check: Action = [
    "Check",
    `Check ${name}’s place`,
    () => {
      tapped.current = "question";
      ask();
    },
  ];
  const row = ((): Row => {
    if (byYou)
      return {
        lines: [
          byMap
            ? byMapText(provider)
            : place.says === "other" && /^\d{6}$/.test(place.shown)
              ? byYouAt(place.shown)
              : BY_YOU,
        ],
        ...(header && { shown: header.text }),
        actions: [
          [
            "Not my area",
            `Not my area, take back for ${name}`,
            answer(takeBack),
          ],
        ],
      };
    if (!area?.locality && !elsewhere)
      return {
        lines: ["Set your delivery place first"],
        actions: [["Set", "Set your delivery place", editLocation]],
      };
    if (looking)
      return {
        lines: [
          elsewhere ? "Syncing…" : `Checking ${area?.locality} on ${name}…`,
        ],
        actions: [],
      };
    // The text itself isn't saved. Only a header read since then can be asked about.
    if (
      elsewhere &&
      place.says !== "other" &&
      !(asking && place.says === "place")
    )
      return {
        lines: [anotherPlace(provider)],
        actions: place.says === "place" ? [check, change] : [change],
      };
    if (header === undefined || (place.says === "place" && !asking))
      return {
        lines: [
          differs
            ? `${name} shows a different place now. Please check again.`
            : UNCONFIRMED,
        ],
        actions: [check],
      };
    // The user may know better than a PIN or a city's name: both stand there, and no answer is suggested.
    if (place.says === "other" && header && area && asksUser(provider)) {
      const pin = /^\d{6}$/.test(place.shown) ? place.shown : "";
      const text = header.text.replace(/\s*\n\s*/g, ", ");
      return {
        lines: [
          pin
            ? `${name} shows another PIN. Compare both:`
            : `Compare both places:`,
          `Yours: ${area.locality}, PIN ${area.pin}`,
          `${name}: ${text}${pin && !text.includes(pin) ? `, PIN ${pin}` : ""}`,
          "Is this your area?",
        ],
        actions: [
          [
            "Yes, this is my area",
            `Yes, ${text} is my area for ${name}`,
            answer(confirm),
          ],
          change,
        ],
      };
    }
    if (place.says === "other")
      return {
        lines: [`${name} shows ${place.shown}, your area is ${place.ours}`],
        actions: [change],
      };
    if (place.says === "nothing")
      return {
        lines: [
          `We can’t read ${name}’s place`,
          ...(asksUser(provider)
            ? [
                "Its prices don’t count. Open it and choose your area, or go on without it.",
              ]
            : []),
        ],
        actions: [["Open", `Open ${name} to check its place`, open]],
      };
    return {
      lines: [
        `${name} shows this place:`,
        `Your area: ${area?.locality}, ${area?.pin}`,
        "Is this your area?",
      ],
      shown: place.text,
      main: [
        "Yes, this is my area",
        `Yes, ${place.text.replace(/\s+/g, " ")} is my area for ${name}`,
        answer(confirm),
      ],
      actions: [change],
    };
  })();
  const [first = "", ...rest] = row.lines;
  return (
    <View style={s.block}>
      <View
        ref={said}
        accessible
        accessibilityLabel={[first, row.shown, ...rest]
          .filter(Boolean)
          .join(". ")}
      >
        <Text style={s.note}>{first}</Text>
        {row.shown !== undefined && <Text style={s.shown}>{row.shown}</Text>}
        {rest.map((line) => (
          <Text key={line} style={s.note}>
            {line}
          </Text>
        ))}
      </View>
      <View style={[s.actions, large && s.stacked]}>
        {row.main && (
          <Button
            style={s.main}
            accessibilityLabel={row.main[1]}
            onPress={row.main[2]}
          >
            <Text style={s.mainLabel}>{row.main[0]}</Text>
          </Button>
        )}
        {row.actions.map(([text, label, act]) => (
          <Button key={label} accessibilityLabel={label} onPress={act}>
            <Text style={s.action}>{text}</Text>
          </Button>
        ))}
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  block: { flexBasis: "100%", gap: 8 },
  note: { color: c.muted, fontSize: 14, lineHeight: 20 },
  shown: {
    color: c.ivory,
    fontSize: design.body,
    fontWeight: "600",
    marginVertical: 2,
  },
  actions: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: 12,
  },
  stacked: { flexDirection: "column", alignItems: "stretch" },
  main: {
    backgroundColor: c.mint,
    borderRadius: design.action,
    paddingHorizontal: 16,
  },
  mainLabel: { color: c.ink, fontWeight: "700", flexShrink: 1 },
  action: { color: c.mint, fontWeight: "600", fontSize: 15, flexShrink: 1 },
});
