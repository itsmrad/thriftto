/** One load of one company's page, out of sight and out of reach: read it, then close it. */
import { useEffect, useEffectEvent, useRef } from "react";
import { StyleSheet, View } from "react-native";
import { httpStatus, pageMessage, type Status, statusOf } from "./fares.ts";
import { sameOrigin, Web, webProps } from "./web.ts";

export const READ_LIMIT_MS = 20_000;

export function CompanyRead({
  url,
  script,
  done,
}: {
  url: string;
  script: string;
  done: (status: Status) => void;
}) {
  const answered = useRef(false);
  const finish = useEffectEvent((status: Status) => {
    if (answered.current) return;
    answered.current = true;
    done(status);
  });
  useEffect(() => {
    const timer = setTimeout(() => finish({ state: "slow" }), READ_LIMIT_MS);
    return () => clearTimeout(timer);
  }, []);
  return (
    <View
      style={s.away}
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <Web
        {...webProps(url)}
        focusable={false}
        {...(script ? { injectedJavaScript: script } : {})}
        onMessage={({ nativeEvent }) => {
          if (!sameOrigin(nativeEvent.url, url)) return;
          const answer = pageMessage(nativeEvent.data);
          if (answer) finish(statusOf(answer, Date.now()));
        }}
        onHttpError={({ nativeEvent }) =>
          finish(httpStatus(nativeEvent.statusCode))
        }
        onError={() => finish({ state: "offline" })}
        onRenderProcessGone={() =>
          finish({ state: "changed", code: "stopped" })
        }
      />
    </View>
  );
}

const s = StyleSheet.create({
  away: {
    position: "absolute",
    left: -4000,
    top: 0,
    width: 360,
    height: 640,
    opacity: 0,
  },
});
