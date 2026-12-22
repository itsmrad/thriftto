// Test-only harness. Production index.ts never imports this file.
import { registerRootComponent } from "expo";
import { useEffect, useRef, useState } from "react";
import { Text, View } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { PROVIDERS, type Provider } from "./capture";
import { mock } from "./mock-origin";
import { setupPage, storeTimeout } from "./search";
import { StorePage } from "./Stores";

const PIN = "500001";
const LOCALITY = "Example Park";
const RUNS = 3;
const CHECK = process.env.EXPO_PUBLIC_ANDROID_CHECK ?? "1b";

type Outcome = "confirmed" | "timed_out" | "other";

function log(line: string) {
  console.log(`[android-check] ${line}`);
}

function App() {
  const [index, setIndex] = useState(0);
  const started = useRef(Date.now());
  const finished = useRef(false);
  const total = PROVIDERS.length * RUNS;
  const run = Math.floor(index / PROVIDERS.length) + 1;
  const provider: Provider | undefined = PROVIDERS[index % PROVIDERS.length];

  useEffect(() => {
    if (!mock) {
      log("FAIL 1b mock origin missing");
      log("done");
      return;
    }
    if (CHECK !== "1b") {
      log(`NOT RUN ${CHECK} harness only implements 1b so far`);
      log("done");
      return;
    }
    if (index >= total) {
      log("done");
      return;
    }
    started.current = Date.now();
    finished.current = false;
  }, [index, total]);

  function settle(outcome: Outcome, detail = "") {
    if (finished.current || !provider) return;
    finished.current = true;
    const ms = Date.now() - started.current;
    log(
      `1b store=${provider} run=${run} outcome=${outcome} ms=${ms}${detail ? ` ${detail}` : ""}`,
    );
    setIndex((value) => value + 1);
  }

  if (!mock || CHECK !== "1b" || !provider || index >= total) {
    return (
      <View style={{ flex: 1, padding: 24, paddingTop: 80 }}>
        <Text>android-check {CHECK}</Text>
      </View>
    );
  }

  const limit = Math.max(20_000, storeTimeout(provider) + 5_000);
  return (
    <SafeAreaProvider>
      <View style={{ flex: 1 }}>
        <Text>
          1b {provider} run {run}/{RUNS}
        </Text>
        <StorePage
          key={`${provider}:${run}`}
          background
          page={setupPage(provider, "address")}
          pin={PIN}
          locality={LOCALITY}
          reduced
          reconcile={undefined}
          close={() => settle("other", "closed")}
          done={() => settle("confirmed")}
          synced={() => settle("confirmed")}
          unverified={(_state, outcome) =>
            settle(
              outcome.status === "timed_out" ? "timed_out" : "other",
              outcome.status,
            )
          }
        />
        <Timeout limit={limit} onTimeout={() => settle("timed_out", "harness")} />
      </View>
    </SafeAreaProvider>
  );
}

function Timeout({
  limit,
  onTimeout,
}: {
  limit: number;
  onTimeout: () => void;
}) {
  useEffect(() => {
    const timer = setTimeout(onTimeout, limit);
    return () => clearTimeout(timer);
  }, [limit, onTimeout]);
  return null;
}

registerRootComponent(App);
