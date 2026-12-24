import {
  useEffect,
  useLayoutEffect,
  useRef,
  useSyncExternalStore,
} from "react";
import { useWindowDimensions, View } from "react-native";
import type { WebView } from "../WebView";
import {
  giveWay,
  type Load,
  mountedLoads,
  onLoads,
  onShop,
  pageAnswer,
  pageCode,
} from "./run";
import { fromPage, inPage, toPage, Web } from "./web";

/** 403, 429 and Amazon's 503 are refusals. */
const REFUSED = [403, 429, 503];

function HiddenPage({ load }: { load: Load }) {
  const web = useRef<WebView>(null);
  const asked = useRef(false);
  const { width, height } = useWindowDimensions();
  const { source, url, end } = load;
  return (
    <View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{
        position: "absolute",
        left: 0,
        top: 0,
        opacity: 0,
        width,
        height,
      }}
    >
      <Web
        ref={web}
        source={{ uri: toPage(url) }}
        originWhitelist={["*"]}
        setSupportMultipleWindows={false}
        javaScriptCanOpenWindowsAutomatically={false}
        onShouldStartLoadWithRequest={(request) => {
          if (request.isTopFrame === false) return false;
          if (onShop(source, fromPage(request.url, url))) return true;
          // Sent to another site before anything was read: nothing will come.
          if (!asked.current && /^https?:/.test(request.url))
            end({ state: "changed", code: "otherPage" });
          return false;
        }}
        onLoad={({ nativeEvent }) => {
          if (asked.current) return;
          if (!onShop(source, fromPage(nativeEvent.url, url)))
            return end({ state: "changed", code: "otherPage" });
          asked.current = true;
          web.current?.injectJavaScript(inPage(pageCode(load), url));
        }}
        onMessage={({ nativeEvent }) => {
          const answer = pageAnswer(
            load,
            fromPage(nativeEvent.url, url),
            nativeEvent.data,
          );
          if (answer) end(answer);
        }}
        onHttpError={({ nativeEvent }) =>
          end(
            REFUSED.includes(nativeEvent.statusCode)
              ? { state: "blocked" }
              : { state: "changed", code: `http${nativeEvent.statusCode}` },
          )
        }
        onError={({ nativeEvent }) =>
          end({
            state: "unreached",
            why:
              nativeEvent.code === -1009 ||
              /INTERNET_DISCONNECTED/.test(nativeEvent.description)
                ? "offline"
                : "timeout",
          })
        }
      />
    </View>
  );
}

/** The pages being read, out of sight. Gone from the screen, they stop. While the groceries search there are none. */
export function ShopPages({ groceriesBusy }: { groceriesBusy: boolean }) {
  const loads = useSyncExternalStore(onLoads, mountedLoads);
  useLayoutEffect(() => {
    giveWay(groceriesBusy);
    return () => giveWay(false);
  }, [groceriesBusy]);
  useEffect(
    () => () => {
      for (const load of mountedLoads())
        load.end({ state: "unreached", why: "timeout" });
    },
    [],
  );
  // In the very step the grocery search starts, not one later.
  if (groceriesBusy) return null;
  return loads.map((load) => <HiddenPage key={load.id} load={load} />);
}
