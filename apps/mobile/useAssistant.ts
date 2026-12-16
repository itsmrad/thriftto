import { explanation, match, status } from "@thriftto/comparison/assist";
import { fetch } from "expo/fetch";
import { useEffect, useMemo, useRef, useState } from "react";
import { Alert, AppState } from "react-native";
import { type Ask, assist, matchProducts, withConsent } from "./assist";
import type { Provider, ReviewItem } from "./capture";
import { productsByName } from "./shopping";

export type { Ask } from "./assist";

function confirm(title: string, note: string, action: string) {
  return new Promise<boolean>((resolve) =>
    Alert.alert(
      title,
      note,
      [
        { text: "Cancel", style: "cancel", onPress: () => resolve(false) },
        { text: action, onPress: () => resolve(true) },
      ],
      { cancelable: true, onDismiss: () => resolve(false) },
    ),
  );
}

export function useAssistant() {
  const [enabled, setEnabled] = useState(false);
  const ask = useMemo(
    () =>
      withConsent(
        (input, signal) =>
          assist(input, signal, () => setEnabled(false), fetch),
        () =>
          confirm(
            "Use AI for this session?",
            "Only when you tap Ask thriftto, we send the selected list line, product names and packs, or plan totals and order count to Anthropic via thriftto. Don’t include personal details. This is separate from sharing prices.",
            "Allow",
          ),
      ),
    [],
  );
  useEffect(() => {
    const controller = new AbortController();
    let checked = 0;
    function refresh() {
      if (Date.now() - checked < 60000) return;
      checked = Date.now();
      void ask({ task: "status" }, controller.signal).then((answer) => {
        if (!controller.signal.aborted)
          setEnabled(status.safeParse(answer).success);
      });
    }
    refresh();
    const listener = AppState.addEventListener("change", (state) => {
      if (state === "active") refresh();
    });
    return () => {
      controller.abort();
      listener.remove();
    };
  }, [ask]);
  return enabled ? ask : undefined;
}

function useAction<T>(
  source: unknown,
  run: (signal: AbortSignal) => Promise<T>,
) {
  const [answer, setAnswer] = useState<{ source: unknown; value: T }>();
  const pending = useRef<AbortController>(undefined);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    setAnswer((previous) =>
      previous?.source === source ? previous : undefined,
    );
    setBusy(false);
    return () => {
      pending.current?.abort();
      pending.current = undefined;
    };
  }, [source]);
  async function start() {
    if (pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    try {
      const value = await run(controller.signal);
      if (!controller.signal.aborted) setAnswer({ source, value });
    } finally {
      if (controller === pending.current) {
        pending.current = undefined;
        setBusy(false);
      }
    }
  }
  return {
    start,
    busy,
    value: answer?.source === source ? answer?.value : undefined,
  };
}

export function useProducts(
  items: readonly ReviewItem[],
  connected: readonly Provider[],
  ask: Ask | undefined,
  query: string,
) {
  const groups = useMemo(
    () => productsByName(items, connected, query),
    [items, connected, query],
  );
  const action = useAction(groups, (signal) =>
    matchProducts(groups, async (input) => {
      if (!ask || input.task !== "match") return;
      const answer = await ask(input, signal);
      if (signal.aborted || !match.safeParse(answer).data?.same) return answer;
      const note = input.offers
        .map((o) => `${o.title} · ${o.pack}`)
        .join("\n\n");
      return {
        same: await confirm(
          "Compare these as the same item?",
          `AI suggests a possible match. Check both variants and packs before combining prices.\n\n${note}`,
          "Compare",
        ),
      };
    }),
  );
  return {
    ...action,
    products: action.value ?? groups,
    canAsk: !!ask && groups.length > 1,
  };
}

export function useExplanation(
  ask: Ask | undefined,
  totalPaise: number | null | undefined,
  savingsPaise: number | null | undefined,
  orders: number,
) {
  return useAction(
    `${totalPaise}:${savingsPaise}:${orders}`,
    async (signal) => {
      if (!ask || !totalPaise || !savingsPaise || savingsPaise < 0 || !orders)
        return;
      const answer = await ask(
        { task: "savings", totalPaise, savingsPaise, orders },
        signal,
      );
      return explanation.safeParse(answer).data?.sentence;
    },
  );
}
