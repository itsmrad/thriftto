/**
 * One load of one company's page, out of sight and out of reach: read it, then close it. Rides.tsx
 * makes it only while a window of ours lies over the whole app, as Android gives every key to the
 * window on top; the web view itself can't be told to take none.
 */
import { fetch } from "expo/fetch";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { StyleSheet, View } from "react-native";
import type { RideTrip } from "../../../packages/capture/src/rides/answer.ts";
import {
  httpStatus,
  pageMessage,
  placed,
  type Status,
  statusOf,
} from "./fares.ts";
import { loads } from "./memory.ts";
import { findPlaces } from "./places.ts";
import { sameOrigin, Web, webProps } from "./web.ts";

export function CompanyRead({
  id,
  url,
  trip,
  script,
  done,
}: {
  id: string;
  url: string;
  trip: RideTrip;
  script: string;
  done: (status: Status) => void;
}) {
  const [allowed, setAllowed] = useState(false);
  const answered = useRef(false);
  const gone = useRef<AbortController>(undefined);
  /** The first answer counts. "Stop", the time limit and another tab take this whole reading away. */
  const finish = useEffectEvent(async (status: Status) => {
    const signal = gone.current?.signal;
    if (answered.current || !signal) return;
    answered.current = true;
    setAllowed(false);
    // Being told why nothing is loaded is no new answer of the page.
    if (allowed) void loads.ended(id, status);
    const result = await placed(status, trip, (words) =>
      findPlaces(words, signal, fetch as unknown as typeof globalThis.fetch),
    );
    if (!signal.aborted) done(result);
  });
  useEffect(() => {
    const controller = new AbortController();
    gone.current = controller;
    loads.take(id).then((stop) => {
      if (controller.signal.aborted) return;
      if (stop) finish(stop);
      else setAllowed(true);
    });
    return () => controller.abort();
  }, [id]);
  if (!allowed) return null;
  const stopped = () => finish({ state: "changed", code: "stopped" });
  return (
    <View
      style={s.away}
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <Web
        {...webProps(url)}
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
        onRenderProcessGone={stopped}
        onContentProcessDidTerminate={stopped}
      />
    </View>
  );
}

const s = StyleSheet.create({
  away: {
    position: "absolute",
    // A page outside the screen can be taken away, and then it never answers.
    left: 0,
    top: 0,
    width: 360,
    height: 640,
    opacity: 0,
  },
});
