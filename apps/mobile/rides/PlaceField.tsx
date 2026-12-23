/** Type a place, choose it from the list. Each row shows name, area and city. */
import { fetch } from "expo/fetch";
import { useEffect, useState } from "react";
import { Keyboard, StyleSheet, Text, TextInput, View } from "react-native";
import type { RidePlace } from "../../../packages/capture/src/rides/answer.ts";
import { radius, space, type } from "../tokens";
import { Button, palette as c } from "../ui";
import { placeLine, searchable, searchPlaces } from "./places.ts";

const under = ({ area, city }: RidePlace) =>
  [area, city].filter(Boolean).join(", ");

export function PlaceField({
  label,
  value,
  active,
  choose,
}: {
  label: "Pickup" | "Drop";
  value: RidePlace | undefined;
  /** Another tab searches nothing. */
  active: boolean;
  choose: (place: RidePlace | undefined) => void;
}) {
  const [query, setQuery] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const [found, setFound] = useState<RidePlace[] | "failed" | "searching">();

  useEffect(() => {
    setFound(undefined);
    if (value || !active || !searchable(query)) return;
    const controller = new AbortController();
    const timer = setTimeout(
      async () => {
        setFound("searching");
        const places = await searchPlaces(
          query,
          controller.signal,
          submitted,
          fetch as unknown as typeof globalThis.fetch,
        );
        if (!controller.signal.aborted) setFound(places);
      },
      submitted ? 0 : 400,
    );
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query, submitted, value, active]);

  if (value)
    return (
      <View style={s.chosen}>
        <View style={s.grow}>
          <Text style={s.label}>{label}</Text>
          <Text style={s.name}>{value.name}</Text>
          <Text style={s.under}>{under(value)}</Text>
        </View>
        <Button
          accessibilityLabel={`Change ${label.toLowerCase()}`}
          onPress={() => choose(undefined)}
          style={s.change}
        >
          <Text style={s.changeText}>Change</Text>
        </Button>
      </View>
    );
  return (
    <View style={s.field}>
      <Text style={s.label}>{label}</Text>
      <TextInput
        accessibilityLabel={`${label} place`}
        value={query}
        onChangeText={(text) => {
          setQuery(text);
          setSubmitted(false);
        }}
        onSubmitEditing={() => setSubmitted(true)}
        returnKeyType="search"
        autoCorrect={false}
        maxLength={80}
        placeholder={
          label === "Pickup" ? "Where from?" : "Where are you going?"
        }
        placeholderTextColor={c.placeholder}
        selectionColor={c.selection}
        cursorColor={c.ivory}
        selectionHandleColor={c.ivory}
        style={s.input}
      />
      {found === "searching" && <Text style={s.under}>Searching…</Text>}
      {found === "failed" && (
        <Text style={s.under}>
          Couldn't search. Check your connection and press search.
        </Text>
      )}
      {Array.isArray(found) && !found.length && (
        <Text style={s.under}>No places found.</Text>
      )}
      {Array.isArray(found) &&
        found.map((place) => (
          <Button
            key={`${placeLine(place)} ${place.latitude} ${place.longitude}`}
            accessibilityLabel={
              place.city
                ? `Choose ${placeLine(place)}`
                : `${placeLine(place)}. No city, so it can't be used`
            }
            disabled={!place.city}
            onPress={() => {
              Keyboard.dismiss();
              setQuery("");
              choose(place);
            }}
            style={s.row}
          >
            <View style={s.grow}>
              <Text style={s.name}>{place.name}</Text>
              <Text style={s.under}>
                {place.city
                  ? under(place)
                  : [place.area, "No city, so it can't be used"]
                      .filter(Boolean)
                      .join(" · ")}
              </Text>
            </View>
          </Button>
        ))}
    </View>
  );
}

const s = StyleSheet.create({
  grow: { flex: 1, minWidth: 0 },
  field: { gap: space.xs },
  label: { ...type.label, color: c.muted },
  input: {
    ...type.body,
    minHeight: 48,
    paddingHorizontal: space.m,
    borderRadius: radius.m,
    borderWidth: 1,
    borderColor: c.outline,
    color: c.ivory,
    backgroundColor: c.surface,
  },
  chosen: { flexDirection: "row", alignItems: "center", gap: space.s },
  name: { ...type.bodyStrong, color: c.ivory },
  under: { ...type.meta, color: c.muted },
  change: { paddingHorizontal: space.s },
  changeText: {
    ...type.label,
    color: c.ivory,
    textDecorationLine: "underline",
  },
  row: {
    justifyContent: "flex-start",
    paddingVertical: space.s,
    borderRadius: 0,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: c.border,
  },
});
