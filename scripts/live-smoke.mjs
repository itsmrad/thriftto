import { spawnSync } from "node:child_process";
import { once } from "node:events";
import { setTimeout as pause } from "node:timers/promises";
import { PROVIDERS } from "../apps/mobile/capture.ts";

export function sane(result) {
  return (
    result.status === "found" &&
    result.offers?.some(
      ({ price, mrp, inStock }) =>
        inStock &&
        Number(price) >= 1 &&
        Number(price) <= 2000 &&
        (!mrp || Number(price) <= Number(mrp)),
    )
  );
}

async function smoke(device) {
  if (!/^[a-f0-9-]{36}$/i.test(device ?? ""))
    throw Error("Pass one booted simulator UDID");
  const targets = await (await fetch("http://127.0.0.1:8081/json/list")).json();
  const apps = targets.filter(
    (target) =>
      target.webSocketDebuggerUrl && !target.title?.includes("Experimental"),
  );
  if (apps.length !== 1)
    throw Error("Connect only the live Expo Go project to Metro on 8081");
  const debuggerUrl = new URL(apps[0].webSocketDebuggerUrl);
  if (
    !["ws://127.0.0.1:8081", "ws://localhost:8081"].includes(debuggerUrl.origin)
  )
    throw Error("Use a local Metro debugger only");
  const ws = new WebSocket(debuggerUrl);
  try {
    await once(ws, "open", { signal: AbortSignal.timeout(10000) });
    let token;
    let current;
    let result;
    ws.addEventListener("message", (event) => {
      const message = JSON.parse(event.data);
      if (message.method !== "Runtime.consoleAPICalled") return;
      const text = message.params.args[0]?.value;
      if (typeof text !== "string" || !text.startsWith("[thriftto-e2e] "))
        return;
      const match = text.match(/session: ([a-f0-9-]{36})$/i);
      if (match) {
        token = match[1];
        return;
      }
      if (!current || !text.includes("{")) return;
      const row = JSON.parse(text.slice(text.indexOf("{")));
      if (row.action === "search" && row.provider === current) result = row;
    });
    ws.send(JSON.stringify({ id: 1, method: "Runtime.enable" }));
    for (let i = 0; !token && i < 30; i++) await pause(500);
    if (!token) throw Error("No dev session. Reload the app and run again.");
    for (const store of PROVIDERS) {
      current = store;
      result = undefined;
      const url = `exp://127.0.0.1:8081/--/dev/e2e?token=${token}&action=search&provider=${store}&q=milk`;
      if (
        spawnSync("xcrun", ["simctl", "openurl", device, url], {
          stdio: "ignore",
          timeout: 15000,
        }).status !== 0
      )
        throw Error("Unable to open simulator link");
      for (let i = 0; !result && i < 90; i++) await pause(500);
      const ok = result && sane(result);
      console.log(`${store}: ${ok ? "PASS" : result ? "REVIEW" : "TIMEOUT"}`);
      if (!ok) process.exitCode = 1;
      if (!result || result.status === "busy") break;
      if (store !== PROVIDERS.at(-1)) await pause(20000);
    }
  } finally {
    ws.close();
  }
}
if (import.meta.main) await smoke(process.argv[2]);
