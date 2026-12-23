// Test-only harness. Production index.ts never imports this file.
import { registerRootComponent } from "expo";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { Text, View } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { WebView } from "react-native-webview";
import type { Provider } from "./capture";
import { mock } from "./mock-origin";
import { setupPage, storeTimeout } from "./search";
import { StorePage } from "./Stores";

const PIN = "500001";
const LOCALITY = "Example Park";
const PROBES = 3;

type Config = { probe: boolean; stores: Provider[]; runs: number };

/** The mock server keeps the results file, so nothing has to be read back from logcat. */
function log(line: string) {
  console.log(`[android-check] ${line}`);
  void fetch(`${mock}/log`, { method: "POST", body: line }).catch(() => {});
}

/** A bare WebView: what the library itself reports, before any app code. */
function Probe({ run, next }: { run: number; next: () => void }) {
  const over = useRef(false);
  const note = (event: string, url: string, extra = "") =>
    log(`probe run=${run} ${event} url=${url}${extra}`);
  function end(how: string) {
    if (over.current) return;
    over.current = true;
    log(`probe run=${run} ${how}`);
    next();
  }
  const onLimit = useEffectEvent(() => end("timeout"));
  useEffect(() => {
    const timer = setTimeout(onLimit, 10_000);
    return () => clearTimeout(timer);
  }, []);
  return (
    <View style={{ flex: 1 }}>
      <WebView
        source={{ uri: `${mock}/start?x=1` }}
        onLoadStart={(e) => note("loadStart", e.nativeEvent.url)}
        onLoad={(e) => note("load", e.nativeEvent.url)}
        onNavigationStateChange={(nav) => note("navigation", nav.url)}
        onMessage={({ nativeEvent }) => {
          note("message", nativeEvent.url, ` data=${nativeEvent.data}`);
          if (nativeEvent.data === "end") end("end");
        }}
      />
    </View>
  );
}

/** The real location step and, when it passes, the real price check. */
function Store({
  provider,
  run,
  next,
}: {
  provider: Provider;
  run: number;
  next: () => void;
}) {
  const [started] = useState(() => Date.now());
  const location = useRef<{ word: string; ms: number }>(undefined);
  const over = useRef(false);
  function located(word: string) {
    location.current ??= { word, ms: Date.now() - started };
  }
  function end(search: string) {
    if (over.current) return;
    over.current = true;
    const total = Date.now() - started;
    log(
      `result store=${provider} run=${run} location=${location.current?.word ?? "none"} ms=${location.current?.ms ?? total} search=${search} total=${total}`,
    );
    next();
  }
  const onLimit = useEffectEvent(() => end("harness_timeout"));
  // Past the app's own last timer, three store timeouts.
  useEffect(() => {
    const timer = setTimeout(onLimit, 3 * storeTimeout(provider) + 5_000);
    return () => clearTimeout(timer);
  }, [provider]);
  return (
    <View style={{ flex: 1 }}>
      <Text>
        {provider} run {run}
      </Text>
      <StorePage
        background
        page={setupPage(provider, "address")}
        pin={PIN}
        locality={LOCALITY}
        reduced
        reconcile={undefined}
        close={() => end("closed")}
        synced={() => located("confirmed")}
        done={() => {
          located("confirmed");
          end("found");
        }}
        unverified={(_state, outcome) => {
          const word =
            outcome.status === "attention"
              ? `attention_${outcome.reason}`
              : outcome.status;
          if (location.current) return end(word);
          located(word);
          end("not_run");
        }}
      />
    </View>
  );
}

function App() {
  const [config, setConfig] = useState<Config>();
  const [index, setIndex] = useState(0);
  useEffect(() => {
    if (!mock) return;
    void fetch(`${mock}/check.json`)
      .then((response) => response.json())
      .then((value: Config) => {
        log("start");
        setConfig(value);
      });
  }, []);
  const probes = config?.probe ? PROBES : 0;
  const total = config ? probes + config.stores.length * config.runs : 0;
  const finished = !!config && index >= total;
  useEffect(() => {
    if (finished) log("done");
  }, [finished]);
  const next = () => setIndex((value) => value + 1);

  if (!config || finished)
    return (
      <View style={{ flex: 1, padding: 24, paddingTop: 80 }}>
        <Text>android-check</Text>
      </View>
    );
  const at = index - probes;
  const provider = config.stores[at % config.stores.length] as Provider;
  return (
    <SafeAreaProvider>
      <View style={{ flex: 1, paddingTop: 40 }}>
        {index < probes ? (
          <Probe key={index} run={index + 1} next={next} />
        ) : (
          <Store
            key={index}
            provider={provider}
            run={Math.floor(at / config.stores.length) + 1}
            next={next}
          />
        )}
      </View>
    </SafeAreaProvider>
  );
}

registerRootComponent(App);
