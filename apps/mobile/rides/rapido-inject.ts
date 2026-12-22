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
  if (answer.state !== "changed") {
    post(answer);
    return;
  }
  if (answer.code !== "noPlaces") {
    post(answer);
    return;
  }
  if (Date.now() - started >= LIMIT_MS) {
    post({ state: "changed", code: "timeout" });
    return;
  }
  setTimeout(tick, 250);
}

tick();
