import { readRapidoPage } from "../../../packages/capture/src/rides/rapido.ts";

type PageWindow = Window & {
  ReactNativeWebView?: { postMessage: (message: string) => void };
};

const view = window as PageWindow;
const started = Date.now();
const LIMIT_MS = 8_000;
let posted = false;

function post(answer: ReturnType<typeof readRapidoPage>) {
  if (posted) return;
  posted = true;
  view.ReactNativeWebView?.postMessage(
    JSON.stringify({ type: "thriftto-page", answer }),
  );
}

function tick() {
  const answer = readRapidoPage(document);
  if (Date.now() - started >= LIMIT_MS) {
    post(
      answer.state === "changed"
        ? { state: "changed", code: "timeout" }
        : answer,
    );
    return;
  }
  if (answer.state !== "changed") {
    post(answer);
    return;
  }
  setTimeout(tick, 250);
}

tick();
