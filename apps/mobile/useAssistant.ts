import AsyncStorage from "@react-native-async-storage/async-storage";
import { explanation, match, status } from "@thriftto/comparison/assist";
import { fetch } from "expo/fetch";
import { randomUUID } from "expo-crypto";
import { useEffect, useMemo, useRef, useState } from "react";
import { Alert, AppState } from "react-native";
import {
  type Ask,
  assist,
  matchProducts,
  splitRequest,
  withConsent,
} from "./assist";
import type { Provider, ReviewItem } from "./capture";
import { type autoAdjust, productsByName } from "./shopping";

export type { Ask } from "./assist";

async function installId() {
  const key = "thriftto.assistId";
  const saved = await AsyncStorage.getItem(key).catch(() => null);
  if (
    saved &&
    /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(
      saved,
    )
  )
    return saved;
  const id = randomUUID();
  await AsyncStorage.setItem(key, id).catch(() => {});
  return id;
}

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
  const [consent, setConsent] = useState<{
    task: Parameters<Ask>[0]["task"];
    answer: (allowed: boolean) => void;
  }>();
  const ask = useMemo(() => {
    let id: Promise<string> | undefined;
    const probe = randomUUID();
    return withConsent(
      async (input, signal) => {
        if (input.task !== "status") id ??= installId();
        const answer = await assist(
          input,
          signal,
          () => setEnabled(false),
          fetch,
          input.task === "status" ? probe : await id,
        );
        if (
          input.task === "savings" &&
          !signal.aborted &&
          !explanation.safeParse(answer).success
        )
          Alert.alert(
            "Couldn’t explain this plan",
            "Your plan hasn’t changed. Please try again in a moment.",
          );
        return answer;
      },
      (task, signal) =>
        new Promise<boolean>((resolve) => {
          const cancel = () => answer(false);
          function answer(allowed: boolean) {
            signal.removeEventListener("abort", cancel);
            setConsent((current) =>
              current?.answer === answer ? undefined : current,
            );
            resolve(allowed);
          }
          signal.addEventListener("abort", cancel);
          setConsent({ task, answer });
        }),
    );
  }, []);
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
  return { ask: enabled ? ask : undefined, consent };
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
  unconfirmed: readonly Provider[],
  ask: Ask | undefined,
  query: string,
) {
  const groups = useMemo(
    () => productsByName(items, connected, unconfirmed, query),
    [items, connected, unconfirmed, query],
  );
  const action = useAction(groups, (signal) =>
    matchProducts(groups, unconfirmed, async (input) => {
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
  plan: ReturnType<typeof autoAdjust> | undefined,
) {
  const input = splitRequest(plan);
  const action = useAction(JSON.stringify(input), async (signal) => {
    if (!ask || !input) return;
    const answer = await ask(input, signal);
    return explanation.safeParse(answer).data?.sentence;
  });
  return { ...action, enabled: !!ask && !!input };
}
