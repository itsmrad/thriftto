import { useLayoutEffect, useRef, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { startRecheck } from "./basket";
import { type Provider, type ReviewItem, STORES } from "./capture";
import type { CartItem } from "./cart";
import { canSwitchPin, pinCheck } from "./pin-state";
import { HiddenPages } from "./Stores";
import { type Job, PRODUCTION_PARALLEL } from "./search";
import { repriceAtPin } from "./shopping";
import { Button, palette as c, design, Sheet, Skeleton } from "./ui";

type ConfirmationProps = {
  pin: string;
  connected: readonly Provider[];
  action: string;
  onConfirm: () => void;
};

export function PinConfirmation(props: ConfirmationProps) {
  return (
    <Checklist key={`${props.pin}:${props.connected.join(",")}`} {...props} />
  );
}

function Checklist({ pin, connected, action, onConfirm }: ConfirmationProps) {
  const [check] = useState(() => pinCheck(pin, connected));
  const [checked, setChecked] = useState<Provider[]>([]);
  return (
    <>
      <Text style={s.note}>
        We can’t see your store delivery locations. Confirm that each store is
        set to {pin} for this request.
      </Text>
      {connected.map((provider) => {
        const selected = checked.includes(provider);
        const label = `${STORES[provider].name} is set to ${pin}`;
        return (
          <Button
            key={provider}
            accessibilityRole="checkbox"
            accessibilityState={{ checked: selected }}
            accessibilityLabel={label}
            onPress={() => setChecked(check.toggle(provider))}
          >
            <Text style={s.title}>
              {selected ? "☑" : "☐"} {label}
            </Text>
          </Button>
        );
      })}
      <Button
        accessibilityLabel={action}
        onPress={() => {
          if (check.consume()) onConfirm();
        }}
        disabled={!check.ready()}
        style={s.primary}
      >
        <Text style={s.action}>{action}</Text>
      </Button>
    </>
  );
}

type SwitchProps = {
  cart: CartItem[];
  pin: string;
  connected: readonly Provider[];
  close: () => void;
  complete: (cart: CartItem[], offers: ReviewItem[]) => void;
  reduced: boolean;
};

export function SwitchPin(props: SwitchProps) {
  const { cart, pin, connected, close, reduced } = props;
  const missing = cart.find((item) => !connected.includes(item.provider));
  if (!canSwitchPin(cart) || missing) {
    return (
      <Sheet
        title="Keep current PIN"
        closeLabel="Keep current cart"
        close={close}
        reduced={reduced}
      >
        <Text accessibilityRole="alert" style={s.error}>
          {missing
            ? `Connect ${STORES[missing.provider].name} first.`
            : "Items may already be in a store cart. Review those adds before changing your PIN."}{" "}
          Your current cart hasn’t changed.
        </Text>
      </Sheet>
    );
  }
  return <SwitchReview key={`${pin}:${connected.join(",")}`} {...props} />;
}

function SwitchReview({
  cart,
  pin,
  connected,
  close,
  complete,
  reduced,
}: SwitchProps) {
  const [jobs, setJobs] = useState<readonly Job[]>([]);
  const [offers, setOffers] = useState<ReviewItem[]>([]);
  const [index, setIndex] = useState(0);
  const [message, setMessage] = useState("");
  const run = useRef<ReturnType<typeof startRecheck>>(undefined);
  useLayoutEffect(() => () => run.current?.cancel(), []);
  const item = cart[index];
  if (!item) return null;
  const old = cart[0]?.pin;
  const keep = old ? `Keep ${old}` : "Keep current cart";
  function cancel() {
    run.current?.cancel();
    close();
  }
  function recheck(line: CartItem) {
    if (run.current) return;
    setMessage("");
    run.current = startRecheck({
      parallel: PRODUCTION_PARALLEL,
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
      close={cancel}
      reduced={reduced}
      background={<HiddenPages jobs={jobs} report={run.current?.event} />}
    >
      <Text style={s.title}>
        {old
          ? `Your cart prices are for ${old}.`
          : "Your saved cart has no confirmed PIN."}
      </Text>
      <Text style={s.note}>
        Each re-check searches your connected stores once for one item. Your
        cart changes only when all prices are confirmed.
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
      {!jobs.length && (
        <PinConfirmation
          key={index}
          pin={pin}
          connected={connected}
          action={`Re-check prices at ${pin}`}
          onConfirm={() => recheck(item)}
        />
      )}
      <Button accessibilityLabel={keep} onPress={cancel}>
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
