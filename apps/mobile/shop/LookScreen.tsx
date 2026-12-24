import AsyncStorage from "@react-native-async-storage/async-storage";
import { randomUUID } from "expo-crypto";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import { mock } from "../mock-origin.ts";
import { space, type as t } from "../tokens";
import { Button, palette as c } from "../ui";
import type { WebView } from "../WebView";
import { type LookPage, scrub } from "./look-page";
import {
  KEYS,
  keyOf,
  type Look,
  type Looks,
  leaves,
  lineOf,
  nextStep,
  ORDER,
  type PageKind,
  type Part,
  productOf,
  type Shop,
  stopOf,
} from "./look-steps";
import {
  LOAD_MS,
  type Load,
  onShop,
  pageAnswer,
  pageCode,
  productLink,
  type ShopSource,
  shops,
} from "./run";
import { Web } from "./web";

type Answer = NonNullable<ReturnType<typeof pageAnswer>>;
/** A message of a page's script: our reader's answer, or the kit's own look. */
type Said = { id?: unknown; answer?: unknown; look?: Part; page?: LookPage };
/** The commit, given when Metro starts. Without it, or with the made-up server on, nothing can be opened. */
const build = process.env.EXPO_PUBLIC_LOOK_SHA ?? "";
/** How long Done waits for the page's last look. */
const LAST_MS = 10_000;

const write = (key: string, value: unknown) =>
  AsyncStorage.setItem(
    key,
    typeof value === "string" ? value : JSON.stringify(value),
  );
/** The kit's own look, put into the page like a reader. */
const lookCode = ({ id, source }: Load, part: Part) =>
  pageCode({
    id,
    source: { ...source, id: "look" },
    page: part,
  } as unknown as Load);

function parse(data: string) {
  try {
    return JSON.parse(data) as Said | null;
  } catch {
    return null;
  }
}

/** One page of a shop, in sight until the tester is done. It is loaded once, whatever comes of it. */
function OpenPage({
  load,
  first,
  close,
}: {
  load: Load;
  first: Look;
  close: (look: Look) => void;
}) {
  const { source, url } = load;
  const web = useRef<WebView>(null);
  const look = useRef(first);
  const asked = useRef(false);
  const last = useRef<ReturnType<typeof setTimeout>>(undefined);
  const [shown, setShown] = useState(first);
  const [closing, setClosing] = useState(false);

  function note(more: Partial<Look>) {
    look.current = { ...look.current, ...more };
    setShown(look.current);
    write(keyOf(first.shop, first.page), look.current).catch(failed);
  }
  function failed(error: unknown) {
    // Not through note(): that would write again.
    look.current = { ...look.current, trouble: String(error).slice(0, 200) };
    setShown(look.current);
  }
  const collect = (part: Part) =>
    web.current?.injectJavaScript(lookCode(load, part));
  /** The one result. Everything after it changes nothing but the record of the page. */
  function settle(answer: Answer, more: Partial<Look> = {}) {
    if (look.current.answer) return;
    const stopped = more.stopped ?? stopOf(answer);
    const waited = Date.now() - Date.parse(first.startedAt);
    note({
      ...more,
      answer,
      seconds: Math.round(waited / 100) / 10,
      ...(stopped && { stopped }),
    });
    collect("afterAnswer");
  }
  const late = useEffectEvent(() =>
    settle({ state: "unreached", why: "timeout" }),
  );
  useEffect(() => {
    const timer = setTimeout(() => late(), LOAD_MS);
    return () => {
      clearTimeout(timer);
      clearTimeout(last.current);
    };
  }, []);

  /** Our own look came back from the page. */
  function keep(part: Part, page: LookPage, raw: string) {
    write(`${keyOf(first.shop, first.page)}:${part}`, raw).catch(failed);
    const product =
      first.page === "search"
        ? productOf(first.shop, look.current.answer, page.links)
        : undefined;
    const stopped =
      look.current.stopped ??
      (page.stop ? "the page shows a check or a sign-in" : undefined);
    note({
      href: page.href,
      ...(product && { product }),
      ...(stopped && { stopped }),
    });
    if (part === "atDone") close(look.current);
  }
  function done(stopped?: string) {
    if (closing) return;
    setClosing(true);
    if (stopped) note({ stopped });
    collect("atDone");
    last.current = setTimeout(() => close(look.current), LAST_MS);
  }

  return (
    <View style={s.root}>
      {/* A touch could open another page of the shop. */}
      <View style={s.root} pointerEvents="none">
        <Web
          ref={web}
          source={{ uri: url }}
          originWhitelist={["*"]}
          setSupportMultipleWindows={false}
          javaScriptCanOpenWindowsAutomatically={false}
          onShouldStartLoadWithRequest={(request) => {
            // As in ShopPages.tsx, and once there is an answer the page goes nowhere.
            if (request.isTopFrame === false || look.current.answer)
              return false;
            if (onShop(source, request.url)) return true;
            const stopped = leaves(request.url);
            if (stopped)
              settle(
                { state: "changed", code: "otherPage" },
                { stopped, sentTo: scrub(request.url).slice(0, 1000) },
              );
            return false;
          }}
          onLoad={({ nativeEvent }) => {
            // Refused by its status, or too late: only now is there a page to keep.
            if (look.current.answer) return collect("afterAnswer");
            if (!onShop(source, nativeEvent.url))
              return settle(
                { state: "changed", code: "otherPage" },
                {
                  stopped: "sent to another site",
                  sentTo: scrub(nativeEvent.url).slice(0, 1000),
                },
              );
            if (asked.current) return;
            asked.current = true;
            web.current?.injectJavaScript(pageCode(load));
          }}
          onMessage={({ nativeEvent }) => {
            if (!onShop(source, nativeEvent.url)) return;
            const said = parse(nativeEvent.data);
            if (said?.id !== load.id) return;
            if (said.look && said.page)
              return keep(said.look, said.page, nativeEvent.data);
            const answer = pageAnswer(load, nativeEvent.url, nativeEvent.data);
            if (answer) settle(answer, { said: said.answer });
          }}
          onHttpError={({ nativeEvent }) =>
            settle(
              [403, 429, 503].includes(nativeEvent.statusCode)
                ? { state: "blocked" }
                : { state: "changed", code: `http${nativeEvent.statusCode}` },
              {
                httpStatus: nativeEvent.statusCode,
                stopped: `refused with status ${nativeEvent.statusCode}`,
              },
            )
          }
          onError={({ nativeEvent }) =>
            settle(
              {
                state: "unreached",
                why: nativeEvent.code === -1009 ? "offline" : "timeout",
              },
              { trouble: scrub(nativeEvent.description).slice(0, 200) },
            )
          }
        />
      </View>
      <View style={s.bar}>
        <Text style={s.note}>
          {`${source.name}, ${first.page}: ${shown.answer ? lineOf(shown) : "reading"}`}
        </Text>
        {shown.answer && (
          <View style={s.row}>
            <Button
              accessibilityLabel="Done"
              disabled={closing}
              onPress={() => done()}
              style={s.go}
            >
              <Text style={s.goText}>{closing ? "Saving" : "Done"}</Text>
            </Button>
            {!shown.stopped && (
              <Button
                accessibilityLabel={`The page asks for a check, sign-in or app: stop ${source.name}`}
                disabled={closing}
                onPress={() =>
                  done("the tester saw a check, a sign-in or an app")
                }
              >
                <Text style={s.link}>Check, sign-in or app: stop</Text>
              </Button>
            )}
          </View>
        )}
      </View>
    </View>
  );
}

/** The look kit: real shop pages, one at a time, each opened by the tester's own tap and kept for the lead. */
export function LookScreen() {
  const [looks, setLooks] = useState<Looks>();
  const [words, setWords] = useState("cotton kurti");
  const [open, setOpen] = useState<{ load: Load; first: Look }>();
  const [trouble, setTrouble] = useState<string>();
  const starting = useRef(false);
  useEffect(() => {
    Promise.all(
      KEYS.map(async (key) => {
        const saved = await AsyncStorage.getItem(key);
        return [key, saved ? (JSON.parse(saved) as Look) : undefined] as const;
      }),
    ).then(
      (all) => setLooks(Object.fromEntries(all)),
      // Without the records it isn't known what was asked, so nothing is.
      (error) => setTrouble(String(error)),
    );
  }, []);

  /** Uses the step up. Nothing opens unless that is saved. */
  async function take(shop: Shop, page: PageKind, more: Partial<Look>) {
    const key = keyOf(shop, page);
    const look: Look = {
      build,
      shop,
      page,
      asked: "",
      startedAt: new Date().toISOString(),
      ...more,
    };
    await write(key, look);
    setLooks((all) => ({ ...all, [key]: look }));
    return look;
  }
  function tap(run: () => Promise<void>) {
    if (starting.current) return;
    starting.current = true;
    run()
      .catch((error) => setTrouble(String(error)))
      .finally(() => {
        starting.current = false;
      });
  }
  async function start(shop: Shop, page: PageKind, product?: string) {
    const source = shops.find(({ id }) => id === shop) as ShopSource;
    const url = product
      ? productLink(source.product(product))
      : words.trim() && source.search(words.trim());
    if (!url) return;
    const first = await take(shop, page, { asked: url });
    setOpen({
      first,
      load: { id: randomUUID(), source, page, url, end() {} },
    });
  }

  const step = looks && nextStep(looks);
  const name = shops.find(({ id }) => id === step?.shop)?.name;
  const may = !!build && !mock;
  return (
    <SafeAreaProvider>
      <SafeAreaView style={s.root}>
        {open ? (
          <OpenPage
            key={open.load.id}
            {...open}
            close={(look) => {
              setLooks((all) => ({
                ...all,
                [keyOf(look.shop, look.page)]: look,
              }));
              setOpen(undefined);
            }}
          />
        ) : (
          <ScrollView contentContainerStyle={s.list}>
            <Text style={s.head}>Shop look</Text>
            <Text style={s.note}>Build {build || "UNKNOWN"}</Text>
            <Text style={s.note}>
              Made-up server {mock ? `ON (${mock})` : "off"}
            </Text>
            {!may && (
              <Text style={s.head}>
                This is not the build to test, so nothing opens.
              </Text>
            )}
            {trouble && <Text style={s.head}>{trouble}</Text>}
            {looks &&
              ORDER.map((shop) => (
                <Text key={shop} style={s.note}>
                  {[
                    shop,
                    `search: ${lineOf(looks[keyOf(shop, "search")])}`,
                    `product: ${lineOf(looks[keyOf(shop, "product")])}`,
                  ].join("\n")}
                </Text>
              ))}
            {may && step && (
              <>
                {step.page === "search" && (
                  <TextInput
                    accessibilityLabel="Search words"
                    value={words}
                    onChangeText={setWords}
                    maxLength={80}
                    autoCorrect={false}
                    style={s.input}
                  />
                )}
                <Button
                  accessibilityLabel={`Open ${name} ${step.page}`}
                  onPress={() =>
                    tap(() => start(step.shop, step.page, step.product))
                  }
                  style={s.go}
                >
                  <Text style={s.goText}>
                    Open {name} {step.page}
                  </Text>
                </Button>
                <Button
                  accessibilityLabel={`Leave out ${name} ${step.page}`}
                  onPress={() =>
                    tap(async () => {
                      await take(step.shop, step.page, { leftOut: true });
                    })
                  }
                >
                  <Text style={s.link}>
                    Leave out {name} {step.page}
                  </Text>
                </Button>
              </>
            )}
            {looks && !step && <Text style={s.head}>All done</Text>}
          </ScrollView>
        )}
      </SafeAreaView>
    </SafeAreaProvider>
  );
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: c.ink },
  list: { padding: space.l, gap: space.m },
  bar: { padding: space.s, gap: space.s },
  row: { flexDirection: "row", flexWrap: "wrap", gap: space.s },
  head: { ...t.heading, color: c.ivory },
  note: { ...t.meta, color: c.muted },
  input: {
    ...t.body,
    color: c.ivory,
    borderWidth: 1,
    borderColor: c.outline,
    padding: space.m,
  },
  go: { backgroundColor: c.green, paddingHorizontal: space.l },
  goText: { ...t.bodyStrong, color: c.onGreen },
  link: { ...t.bodyStrong, color: c.mint, paddingHorizontal: space.s },
});
