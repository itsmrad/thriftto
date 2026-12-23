// Test-only harness. Production index.ts never imports this file.
import { registerRootComponent } from "expo";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { Modal, Text, View } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { WebView } from "react-native-webview";
import type { Provider } from "./capture";
import { mock } from "./mock-origin";
import { setupPage, storeTimeout } from "./search";
import { StorePage } from "./Stores";

const PIN = "500001";
const LOCALITY = "Example Park";

type Config = {
  job: "stores" | "events" | "crash" | "hidden";
  stores: Provider[];
  runs: number;
  /** How long a store page stays up after its answer, to catch a later loss. */
  linger: number;
};

/** The mock server keeps the results file, so nothing has to be read back from logcat. */
function log(line: string) {
  console.log(`[android-check] ${line}`);
  void fetch(`${mock}/log`, { method: "POST", body: line }).catch(() => {});
}

/** How a page changes, or is replaced, and what the library reports for it. */
/** `action` runs 2 s after the page is up, `then` 1.2 s after that. */
const CASES: Record<
  string,
  { path?: string; action?: string; then?: string }
> = {
  "real-load": {},
  "push-same": { action: "history.pushState(null,'',location.href)" },
  "push-query": { action: "history.pushState(null,'','/start?x=2')" },
  "replace-query": { action: "history.replaceState(null,'','/start?x=3')" },
  hash: { action: "location.hash='h'" },
  "new-page": { action: "location.assign('/start?x=4')" },
  reload: { action: "location.reload()" },
  redirect: { action: "location.assign('/redirect')" },
  "form-post": {
    action:
      "const f=document.createElement('form');f.method='post';f.action='/start?x=6';document.body.append(f);f.submit()",
  },
  "meta-refresh": {
    action:
      "document.head.insertAdjacentHTML('beforeend','<meta http-equiv=refresh content=\\'0;url=/start?x=9\\'>')",
  },
  "back-same-document": {
    action: "history.pushState(null,'','/start?x=7')",
    then: "history.back()",
  },
  "back-new-document": {
    action: "location.assign('/start?x=8')",
    then: "history.back()",
  },
  "push-while-loading": { path: "/start?slow=1" },
  "frame-message": {
    action:
      "const f=document.createElement('iframe');f.src='http://localhost:9089/relay';f.onload=()=>f.contentWindow.postMessage('from-frame','*');document.body.append(f)",
  },
};

/** A bare WebView: what the library itself reports, before any app code. */
function Events({
  name,
  run,
  next,
}: {
  name: string;
  run: number;
  next: () => void;
}) {
  const web = useRef<WebView>(null);
  const list = useRef<string[]>([]);
  const { path, action, then } = CASES[name] ?? {};
  function note(type: string, event: object) {
    const { url, ...rest } = event as Record<string, unknown>;
    const fields = [
      "data",
      "progress",
      "loading",
      "navigationType",
      "title",
      "canGoBack",
      "isTopFrame",
    ]
      .filter((field) => rest[field] !== undefined)
      .map((field) => `${field}=${String(rest[field])}`);
    list.current.push(
      [type, `url=${String(url).replace(`${mock}`, "") || "(origin)"}`]
        .concat(fields)
        .join(" "),
    );
  }
  const act = useEffectEvent((script: string) => {
    list.current.push("-- action");
    web.current?.injectJavaScript(`${script};true;`);
  });
  const end = useEffectEvent(() => {
    log(`events ${JSON.stringify({ name, run, list: list.current })}`);
    next();
  });
  useEffect(() => {
    const timers = [setTimeout(end, 4_500)];
    if (action) timers.push(setTimeout(act, 2_000, action));
    if (then) timers.push(setTimeout(act, 3_200, then));
    return () => timers.forEach(clearTimeout);
  }, [action, then]);
  return (
    <View style={{ flex: 1 }}>
      <Text>
        {name} run {run}
      </Text>
      <WebView
        ref={web}
        source={{ uri: `${mock}${path ?? `/start?case=${name}`}` }}
        onShouldStartLoadWithRequest={(request) => {
          note("shouldStart", request);
          return true;
        }}
        onLoadStart={(e) => note("loadStart", e.nativeEvent)}
        onLoadProgress={(e) => note("progress", e.nativeEvent)}
        onLoad={(e) => note("load", e.nativeEvent)}
        onLoadEnd={(e) => note("loadEnd", e.nativeEvent)}
        onNavigationStateChange={(nav) => note("navigation", nav)}
        onMessage={(e) => note("message", e.nativeEvent)}
      />
    </View>
  );
}

/** The real location step and, when it passes, the real price check. */
function Store({
  provider,
  run,
  linger,
  next,
}: {
  provider: Provider;
  run: number;
  linger: number;
  next: () => void;
}) {
  const [started] = useState(() => Date.now());
  const location = useRef<{ word: string; ms: number }>(undefined);
  const over = useRef(false);
  function located(word: string) {
    location.current ??= { word, ms: Date.now() - started };
  }
  function end(search: string) {
    if (over.current)
      return log(`later store=${provider} run=${run} ${search}`);
    over.current = true;
    const total = Date.now() - started;
    log(
      `result store=${provider} run=${run} location=${location.current?.word ?? "none"} ms=${location.current?.ms ?? total} search=${search} total=${total}`,
    );
    if (linger) setTimeout(next, linger);
    else next();
  }
  const onLimit = useEffectEvent(() => {
    if (!over.current) end("harness_timeout");
  });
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

/** Three pages, one renderer crash, then the same three again with new keys. */
function Crash({ run, next }: { run: number; next: () => void }) {
  const [round, setRound] = useState(0);
  const [crash, setCrash] = useState(false);
  const answered = useRef(new Set<number>());
  const reported = useRef(new Set<number>());
  const since = useRef(0);
  const over = useRef(false);
  function end() {
    if (over.current) return;
    over.current = true;
    log(
      `crash run=${run} reported=${reported.current.size} back=${round ? answered.current.size : 0} backMs=${round ? Date.now() - since.current : -1}`,
    );
    next();
  }
  const onLimit = useEffectEvent(end);
  useEffect(() => {
    const timer = setTimeout(onLimit, 45_000);
    return () => clearTimeout(timer);
  }, []);
  const remount = useEffectEvent(() => {
    answered.current.clear();
    since.current = Date.now();
    setCrash(false);
    setRound(1);
  });
  useEffect(() => {
    if (!crash) return;
    const timer = setTimeout(remount, 5_000);
    return () => clearTimeout(timer);
  }, [crash]);
  function answer(page: number) {
    answered.current.add(page);
    if (answered.current.size < 3) return;
    if (round) return end();
    log(`crash run=${run} crashing`);
    setCrash(true);
  }
  return (
    <View style={{ flex: 1 }}>
      <Text>crash run {run}</Text>
      {[0, 1, 2].map((page) => (
        <WebView
          key={`${round}-${page}`}
          source={{
            uri:
              crash && page === 2
                ? "chrome://crash"
                : `${mock}/start?page=${page}`,
          }}
          onMessage={() => answer(page)}
          onRenderProcessGone={() => reported.current.add(page)}
        />
      ))}
    </View>
  );
}

/** A page that counts, covered by a full-screen Modal for ten seconds. */
function Hidden({ run, next }: { run: number; next: () => void }) {
  const [covered, setCovered] = useState(false);
  const [shown, setShown] = useState(false);
  const before = useRef(0);
  const during = useRef(0);
  const inside = useRef(false);
  const cover = useEffectEvent(() => setCovered(true));
  useEffect(() => {
    const timer = setTimeout(cover, 3_000);
    return () => clearTimeout(timer);
  }, []);
  const end = useEffectEvent(() => {
    inside.current = false;
    log(
      `hidden run=${run} before=${before.current} covered=${during.current} ms=10000`,
    );
    next();
  });
  useEffect(() => {
    if (!shown) return;
    inside.current = true;
    const timer = setTimeout(end, 10_000);
    return () => clearTimeout(timer);
  }, [shown]);
  return (
    <View style={{ flex: 1 }}>
      <Text>hidden run {run}</Text>
      <WebView
        source={{ uri: `${mock}/count` }}
        onMessage={() => {
          if (inside.current) during.current += 1;
          else before.current += 1;
        }}
      />
      <Modal
        visible={covered}
        animationType="none"
        presentationStyle="fullScreen"
        onShow={() => setShown(true)}
      >
        <View style={{ flex: 1 }}>
          <Text>covering screen</Text>
        </View>
      </Modal>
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
  const names = !config
    ? []
    : config.job === "stores"
      ? config.stores
      : config.job === "events"
        ? Object.keys(CASES)
        : [config.job];
  const total = names.length * (config?.runs ?? 0);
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
  const name = names[index % names.length] as string;
  const run = Math.floor(index / names.length) + 1;
  const props = { key: index, run, next };
  return (
    <SafeAreaProvider>
      <View style={{ flex: 1, paddingTop: 40 }}>
        {config.job === "events" ? (
          <Events {...props} name={name} />
        ) : config.job === "crash" ? (
          <Crash {...props} />
        ) : config.job === "hidden" ? (
          <Hidden {...props} />
        ) : (
          <Store {...props} provider={name as Provider} linger={config.linger} />
        )}
      </View>
    </SafeAreaProvider>
  );
}

registerRootComponent(App);
