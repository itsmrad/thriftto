import { useEffect, useRef, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { startRecheck } from "./basket";
import { type Provider, type ReviewItem, STORES } from "./capture";
import type { CartItem } from "./cart";
import { HiddenPages } from "./Stores";
import type { Job } from "./search";
import { repriceAtPin } from "./shopping";
import { Button, palette as c, design, Sheet, Skeleton } from "./ui";

export function SwitchPin({
  cart,
  pin,
  connected,
  close,
  complete,
  reduced,
}: {
  cart: CartItem[];
  pin: string;
  connected: readonly Provider[];
  close: () => void;
  complete: (cart: CartItem[], offers: ReviewItem[]) => void;
  reduced: boolean;
}) {
  const [jobs, setJobs] = useState<readonly Job[]>([]);
  const [offers, setOffers] = useState<ReviewItem[]>([]);
  const [index, setIndex] = useState(0);
  const [message, setMessage] = useState("");
  const run = useRef<ReturnType<typeof startRecheck>>(undefined);
  useEffect(() => () => run.current?.cancel(), []);
  const item = cart[index];
  if (!item) return null;
  const old = cart[0]?.pin;
  const keep = old ? `Keep ${old}` : "Keep current cart";
  function recheck(line: CartItem) {
    if (run.current) return;
    if (!connected.includes(line.provider)) {
      setMessage(
        `Connect ${STORES[line.provider].name} first. Your cart hasn’t changed.`,
      );
      return;
    }
    setMessage("");
    run.current = startRecheck({
      pin,
      cart: [line],
      connected,
      mount: setJobs,
      update: () => {},
      done: (items) => {
        run.current = undefined;
        const now = new Date();
        if (!repriceAtPin([line], items, pin, now)) {
          setMessage(
            `Couldn’t confirm ${line.label} on ${STORES[line.provider].name}. Retry or keep your current cart.`,
          );
          return;
        }
        const checked = [...offers, ...items];
        if (index + 1 < cart.length) {
          setOffers(checked);
          setIndex(index + 1);
          return;
        }
        const next = repriceAtPin(cart, checked, pin, now);
        if (next) return complete(next, checked);
        setOffers([]);
        setIndex(0);
        setMessage("Some prices expired. Start again to confirm all prices.");
      },
    });
  }
  return (
    <Sheet
      title={`Switch to ${pin}?`}
      closeLabel={keep}
      close={close}
      reduced={reduced}
      background={
        <HiddenPages
          jobs={jobs}
          report={(id, event) => run.current?.event(id, event)}
        />
      }
    >
      <Text style={s.title}>
        {old
          ? `Your cart prices are for ${old}.`
          : "Your saved cart has no confirmed PIN."}
      </Text>
      <Text style={s.note}>
        Set delivery to {pin} on every store first. Each tap searches your
        connected stores once for one item. Your cart changes only when all
        prices are confirmed.
      </Text>
      <View style={s.line}>
        <Text style={s.note}>
          Item {index + 1} of {cart.length} · {STORES[item.provider].name}
        </Text>
        <Text style={s.title}>
          {item.label} · {item.pack}
        </Text>
        {jobs.length > 0 && <Skeleton />}
      </View>
      {message && (
        <Text accessibilityRole="alert" style={s.error}>
          {message}
        </Text>
      )}
      <Button
        accessibilityLabel={`Re-check ${item.label} at ${pin}`}
        onPress={() => recheck(item)}
        disabled={!!jobs.length}
        style={s.primary}
      >
        <Text style={s.action}>
          {jobs.length ? "Checking…" : `Re-check prices at ${pin}`}
        </Text>
      </Button>
      <Button accessibilityLabel={keep} onPress={close}>
        <Text style={s.keep}>{keep}</Text>
      </Button>
    </Sheet>
  );
}

const s = StyleSheet.create({
  title: { fontSize: design.body, fontWeight: "600", color: c.ivory },
  note: { color: c.muted, fontSize: 15, lineHeight: 21 },
  line: {
    gap: 8,
    marginVertical: 8,
    padding: 16,
    backgroundColor: c.surface,
    borderRadius: design.offer,
  },
  error: { color: c.warning, fontSize: 15 },
  primary: { backgroundColor: c.mint, paddingHorizontal: 16, minHeight: 52 },
  action: { ...design.buttonText, color: c.ink },
  keep: { ...design.buttonText, color: c.mint },
});
