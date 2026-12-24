import { StyleSheet, Text } from "react-native";
import { PROVIDERS, type Provider, STORES } from "./capture";
import { type CartItem, needsReview } from "./cart";
import { canSwitchPin } from "./pin-state";
import { Button, palette as c, design, Sheet } from "./ui";

type ConfirmationProps = {
  pin: string;
  connected: readonly Provider[];
  action: string;
  onConfirm: () => void;
};

export function PinConfirmation({
  pin,
  connected,
  action,
  onConfirm,
}: ConfirmationProps) {
  return (
    <>
      <Text style={s.note}>Delivery PIN · {pin}</Text>
      <Button
        accessibilityLabel={action}
        onPress={onConfirm}
        disabled={!connected.length || !/^[1-9]\d{5}$/.test(pin)}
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
  close: () => void;
  confirm: () => void;
  unlock: (provider: Provider) => void;
  reduced: boolean;
};

export function SwitchPin({
  cart,
  pin,
  close,
  confirm,
  unlock,
  reduced,
}: SwitchProps) {
  if (!canSwitchPin(cart))
    return (
      <Sheet
        title="Keep current PIN"
        closeLabel="Keep current cart"
        close={close}
        reduced={reduced}
      >
        <Text accessibilityRole="alert" style={s.error}>
          Items may already be in a store cart. Review those adds before
          changing your PIN. Your current cart hasn’t changed.
        </Text>
        {PROVIDERS.filter((provider) =>
          cart.some((item) => item.provider === provider && needsReview(item)),
        ).map((provider) => (
          <Button
            key={provider}
            accessibilityLabel={`Unlock items from ${STORES[provider].name}`}
            onPress={() => unlock(provider)}
          >
            <Text style={s.keep}>
              Unlock items from {STORES[provider].name}
            </Text>
          </Button>
        ))}
      </Sheet>
    );
  const old = cart[0]?.pin;
  const keep = old ? `Keep ${old}` : "Keep current cart";
  return (
    <Sheet
      title={`Switch to ${pin}?`}
      closeLabel={keep}
      close={close}
      reduced={reduced}
    >
      <Text style={s.title}>
        {old
          ? `Your cart prices are for ${old}.`
          : "Your saved cart has no confirmed PIN."}
      </Text>
      <Text style={s.note}>
        Your items and quantities stay in the cart. Refresh its prices once your
        stores are set to {pin}.
      </Text>
      <Button
        accessibilityLabel={`Switch to ${pin}`}
        onPress={confirm}
        style={s.primary}
      >
        <Text style={s.action}>Switch to {pin}</Text>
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
  error: { color: c.warning, fontSize: 15 },
  primary: { backgroundColor: c.mint, paddingHorizontal: 16, minHeight: 52 },
  action: { ...design.buttonText, color: c.ink },
  keep: { ...design.buttonText, color: c.mint },
});
