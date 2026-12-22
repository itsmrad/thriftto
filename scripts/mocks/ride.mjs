import { createServer } from "node:http";
import { text as readText } from "node:stream/consumers";

const HOST = "127.0.0.1";

function fresh(name) {
  return {
    name,
    signedIn: true,
    shownPickup: "Example Park",
    shownDrop: "Sample Station",
    fareKind: "single",
    farePaise: 12000,
    fareToPaise: 15000,
    etaMin: 4,
    view: "fares",
    ride: "idle",
    drivers: [],
    cancelFeeText: null,
    delayMs: 0,
    dropAt: null,
    error: false,
    silent: false,
    keepRide: false,
    claimCancel: false,
    fareBump: false,
    fareLooked: false,
    expireLogin: false,
    crash: false,
    markup: "v1",
    requests: 0,
    cancels: 0,
    dropNext: false,
    gen: 0,
  };
}

function rupees(paise) {
  return `₹${Math.round(paise / 100)}`;
}

function wrap(state, inner) {
  if (state.markup === "changed")
    return `<!doctype html><html><body data-layout="changed"><section class="x">${inner.replaceAll(" data-", " data-x-")}</section></body></html>`;
  const mark =
    state.view === "fares" && state.ride !== "idle" ? state.ride : state.view;
  return `<!doctype html><meta name="viewport" content="width=device-width"><body data-company="${state.name}" data-ride="${mark}">${inner}</body>`;
}

function fareBlock(state) {
  const eta =
    state.etaMin == null
      ? ""
      : `<span data-eta="${state.etaMin}">${state.etaMin} min</span>`;
  if (state.fareKind === "range")
    return `<p data-fare="range" data-from="${state.farePaise}" data-to="${state.fareToPaise}">Hatch ${rupees(state.farePaise)}–${rupees(state.fareToPaise)}</p>${eta}`;
  return `<p data-fare="single" data-paise="${state.farePaise}">Hatch ${rupees(state.farePaise)}</p>${eta}`;
}

function tripLine(state) {
  return `<p data-pickup="${state.shownPickup}" data-drop="${state.shownDrop}">${state.shownPickup} to ${state.shownDrop}</p>`;
}

function feeLine(state, none) {
  return state.cancelFeeText
    ? `<p data-fee="known">${state.cancelFeeText}</p>`
    : `<p data-fee="none">${none}</p>`;
}

function render(state) {
  // shortcut: script throw only, not a WebView process crash; upgrade when a browser crash test exists
  const h = `<h1>${state.name}</h1>`;
  if (state.crash)
    return wrap(
      state,
      `<p data-ride="crash">Page crashed</p><script>throw new Error("page crash")</script>`,
    );
  if (!state.signedIn || state.view === "sign-in")
    return wrap(
      state,
      `${h}<p data-ride="sign-in">Sign in needed</p><form method="post" action="/signin"><button>Sign in</button></form>`,
    );
  if (state.view === "wrong-trip")
    return wrap(
      state,
      `${h}<p data-ride="wrong-trip">Trip does not match</p>${tripLine(state)}${fareBlock(state)}`,
    );
  if (state.view === "no-service")
    return wrap(
      state,
      `${h}<p data-ride="no-service">No rides in this area</p>${tripLine(state)}`,
    );
  if (state.view === "cancel")
    return wrap(
      state,
      `${h}<p data-ride="cancel">Cancel this ride?</p>${feeLine(state, "No fee text")}<form method="post" action="/cancel"><button>Cancel</button></form>`,
    );
  if (state.view === "driver-left")
    return wrap(
      state,
      `${h}<p data-ride="searching">Driver left. Looking again</p>${tripLine(state)}<form method="post" action="/cancel"><button>Cancel</button></form>`,
    );
  if (state.view === "searching" || state.ride === "searching")
    return wrap(
      state,
      `${h}<p data-ride="searching">Looking for a driver</p>${tripLine(state)}<form method="post" action="/cancel"><button>Cancel</button></form>`,
    );
  if (state.view === "assigned" || state.ride === "assigned") {
    const drivers = (
      state.drivers.length
        ? state.drivers
        : [{ name: "A. Rider", plate: "XX00XX0000" }]
    )
      .map(
        (d, i) =>
          `<p data-driver="${i + 1}" data-plate="${d.plate}">${d.name} · ${d.plate}</p>`,
      )
      .join("");
    return wrap(
      state,
      `${h}<p data-ride="assigned">Driver found</p>${drivers}${feeLine(state, "No fee text")}<form method="post" action="/cancel"><button>Cancel</button></form>`,
    );
  }
  if (state.view === "completed" || state.ride === "completed")
    return wrap(
      state,
      `${h}<p data-ride="completed">Ride completed</p>${tripLine(state)}`,
    );
  if (state.view === "cancelled" || state.ride === "cancelled")
    return wrap(
      state,
      `${h}<p data-ride="cancelled">Ride cancelled</p>${feeLine(state, "Cancelled with no fee text")}`,
    );
  return wrap(
    state,
    `${h}${tripLine(state)}${fareBlock(state)}<form method="post" action="/request"><button>Request</button></form>`,
  );
}

const FLOWS = new Set(
  "fares wrong-trip no-service sign-in searching assigned driver-left completed cancel-fee cancel-free cancel cancelled".split(
    " ",
  ),
);
export const controlBools =
  "reset signedIn error silent keepRide claimCancel fareBump expireLogin crash wrongTrip".split(
    " ",
  );
const BOOLS = controlBools;
export const controlKeys = [
  ...BOOLS,
  ..."shownPickup shownDrop fareKind farePaise fareToPaise etaMin ride cancelFeeText delayMs dropAt markup flow drivers".split(
    " ",
  ),
];
const KEYS = new Set(controlKeys);

function badControl(patch) {
  if (!patch || typeof patch !== "object" || Array.isArray(patch)) return true;
  for (const key of Object.keys(patch)) if (!KEYS.has(key)) return true;
  for (const key of BOOLS)
    if (key in patch && typeof patch[key] !== "boolean") return true;
  if ("delayMs" in patch) {
    const n = patch.delayMs;
    if (typeof n !== "number" || !Number.isFinite(n) || n < 0 || n > 60000)
      return true;
  }
  if (
    "dropAt" in patch &&
    ![null, "before", "during", "after"].includes(patch.dropAt)
  )
    return true;
  if ("markup" in patch && patch.markup !== "v1" && patch.markup !== "changed")
    return true;
  if (
    "fareKind" in patch &&
    !["single", "range", "no-eta"].includes(patch.fareKind)
  )
    return true;
  if ("flow" in patch && !FLOWS.has(patch.flow)) return true;
  if (
    "ride" in patch &&
    !["idle", "searching", "assigned", "completed", "cancelled"].includes(
      patch.ride,
    )
  )
    return true;
  if ("drivers" in patch && patch.drivers !== 2 && patch.drivers !== 3)
    return true;
  if (
    "etaMin" in patch &&
    patch.etaMin !== null &&
    typeof patch.etaMin !== "number"
  )
    return true;
  if (
    "cancelFeeText" in patch &&
    patch.cancelFeeText !== null &&
    typeof patch.cancelFeeText !== "string"
  )
    return true;
  for (const key of ["shownPickup", "shownDrop"])
    if (key in patch && typeof patch[key] !== "string") return true;
  for (const key of ["farePaise", "fareToPaise"])
    if (key in patch && typeof patch[key] !== "number") return true;
  return false;
}

function apply(state, patch) {
  if (patch.reset) {
    const gen = state.gen + 1;
    Object.assign(state, fresh(state.name), { gen });
  }
  for (const key of KEYS)
    if (key in patch && key in state) state[key] = patch[key];
  if ("dropAt" in patch) state.dropNext = false;
  if ("ride" in patch)
    state.view = patch.ride === "idle" ? "fares" : patch.ride;
  if (patch.signedIn === true && state.view === "sign-in")
    state.view = state.ride === "idle" ? "fares" : state.ride;
  if (patch.flow) state.view = patch.flow;
  if (patch.wrongTrip) {
    state.view = "wrong-trip";
    state.shownPickup = "Other Gate";
    state.shownDrop = "Other Halt";
  }
  if (patch.fareKind === "no-eta") {
    state.fareKind = "single";
    state.etaMin = null;
    state.view = "fares";
  }
  if (patch.drivers === 2 || patch.drivers === 3) {
    state.ride = "assigned";
    state.view = "assigned";
    state.drivers = [
      { name: "A. Rider", plate: "XX00XX0000" },
      { name: "B. Rider", plate: "YY11YY1111" },
      { name: "C. Rider", plate: "ZZ22ZZ2222" },
    ].slice(0, patch.drivers);
  }
  if (patch.flow === "assigned") {
    state.ride = "assigned";
    if (!state.drivers.length)
      state.drivers = [{ name: "A. Rider", plate: "XX00XX0000" }];
  }
  if (patch.flow === "driver-left") {
    state.ride = "searching";
    state.drivers = [];
  }
  if (patch.flow === "searching") state.ride = "searching";
  if (patch.flow === "completed") state.ride = "completed";
  if (patch.flow === "cancel-fee") {
    state.view = "cancel";
    state.cancelFeeText = "A fee of ₹40 may apply";
  }
  if (patch.flow === "cancel-free") {
    state.view = "cancel";
    state.cancelFeeText = null;
  }
  if (patch.flow === "sign-in") state.signedIn = false;
  if (patch.flow === "fares" || patch.flow === "cancelled") {
    state.ride = patch.flow === "fares" ? "idle" : "cancelled";
    state.drivers = [];
  }
}

function send(res, status, body, type = "text/html; charset=utf-8") {
  res.writeHead(status, { "Content-Type": type, "Cache-Control": "no-store" });
  res.end(body);
}

function bumpFare(state) {
  state.farePaise += 3000;
  if (state.fareKind === "range") state.fareToPaise += 3000;
}

async function handle(state, req, res) {
  const url = new URL(req.url ?? "/", `http://${HOST}`);
  if (url.pathname === "/control") {
    if (req.method === "POST") {
      try {
        const patch = JSON.parse((await readText(req)) || "{}");
        if (badControl(patch))
          return send(res, 400, "bad control", "text/plain; charset=utf-8");
        apply(state, patch);
      } catch {
        return send(res, 400, "bad control", "text/plain; charset=utf-8");
      }
    }
    const {
      name,
      requests,
      cancels,
      ride,
      view,
      signedIn,
      farePaise,
      fareToPaise,
    } = state;
    return send(
      res,
      200,
      JSON.stringify({
        name,
        requests,
        cancels,
        ride,
        view,
        signedIn,
        farePaise,
        fareToPaise,
      }),
      "application/json; charset=utf-8",
    );
  }

  const isRequest = req.method === "POST" && url.pathname === "/request";
  const isCancel = req.method === "POST" && url.pathname === "/cancel";
  if (isRequest) state.requests += 1;
  if (isCancel) state.cancels += 1;

  const known =
    (req.method === "GET" &&
      (url.pathname === "/" || url.pathname === "/fares")) ||
    isRequest ||
    isCancel ||
    (req.method === "POST" && url.pathname === "/signin");
  if (!known) return send(res, 404, "not found", "text/plain; charset=utf-8");

  if (state.dropNext) {
    state.dropNext = false;
    req.socket.destroy();
    return;
  }
  const gen = state.gen;
  if (state.delayMs)
    await new Promise((r) => setTimeout(r, state.delayMs).unref());
  if (state.gen !== gen) return req.socket.destroy();
  if (state.error) return send(res, 500, "error", "text/plain; charset=utf-8");
  if (state.silent) return send(res, 200, "");

  if (state.expireLogin) {
    state.signedIn = false;
    state.expireLogin = false;
  }

  if (!state.signedIn && url.pathname !== "/signin")
    return send(res, 200, render(state));

  if (isRequest) {
    if (state.dropAt === "before") {
      req.socket.destroy();
      return;
    }
    if (state.fareBump && state.fareLooked) bumpFare(state);
    state.ride = "searching";
    state.view = "searching";
    if (state.dropAt === "during") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.write("<!doctype html><body>partial", () => req.socket.destroy());
      return;
    }
    send(res, 200, render(state));
    if (state.dropAt === "after") state.dropNext = true;
    return;
  }

  if (isCancel) {
    if (state.claimCancel)
      return send(
        res,
        200,
        render({ ...state, view: "cancelled", ride: "cancelled" }),
      );
    if (
      !state.keepRide &&
      (state.ride === "searching" || state.ride === "assigned")
    ) {
      state.ride = "cancelled";
      state.view = "cancelled";
      state.drivers = [];
    }
    return send(res, 200, render(state));
  }

  if (req.method === "POST" && url.pathname === "/signin") {
    state.signedIn = true;
    state.view = state.ride === "idle" ? "fares" : state.ride;
    return send(res, 200, render(state));
  }

  if (state.view === "fares" || url.pathname === "/fares") {
    if (state.fareBump && state.fareLooked) bumpFare(state);
    state.fareLooked = true;
  }
  send(res, 200, render(state));
}

export function start({ name = "Northline", port = 0 } = {}) {
  const state = fresh(name);
  const server = createServer((req, res) => {
    handle(state, req, res).catch(() => {
      if (!res.headersSent)
        send(res, 500, "error", "text/plain; charset=utf-8");
    });
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, HOST, () => {
      const address = server.address();
      resolve({
        name,
        port: address.port,
        url: `http://${address.address}:${address.port}`,
        close: () =>
          new Promise((done) => {
            state.gen += 1;
            server.closeAllConnections();
            server.close(() => done());
          }),
      });
    });
  });
}

if (import.meta.main) {
  const mock = await start();
  console.log(mock.url);
}
