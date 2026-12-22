import { createServer } from "node:http";

const HOST = "127.0.0.1";
const NAMES = ["Northline", "Eastway", "Southloop"];

function fresh(name) {
  return {
    name,
    signedIn: true,
    pickup: "Example Park",
    dropoff: "Sample Station",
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
    fareBump: false,
    fareLooked: false,
    expireLogin: false,
    crash: false,
    markup: "v1",
    requests: 0,
    cancels: 0,
    dropNext: false,
  };
}

function rupees(paise) {
  return `₹${Math.round(paise / 100)}`;
}

function wrap(state, inner) {
  if (state.markup === "changed")
    return `<!doctype html><html><body data-layout="changed"><section class="x">${inner}</section></body></html>`;
  return `<!doctype html><meta name="viewport" content="width=device-width"><body data-company="${state.name}" data-ride="${state.view}">${inner}</body>`;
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

function render(state) {
  if (state.crash)
    return wrap(
      state,
      `<p data-ride="crash">Page crashed</p><script>throw new Error("page crash")</script>`,
    );
  if (!state.signedIn || state.view === "sign-in")
    return wrap(
      state,
      `<h1>${state.name}</h1><p data-ride="sign-in">Sign in needed</p><form method="post" action="/signin"><button>Sign in</button></form>`,
    );
  if (state.view === "wrong-trip")
    return wrap(
      state,
      `<h1>${state.name}</h1><p data-ride="wrong-trip">Trip does not match</p>${tripLine(state)}${fareBlock(state)}`,
    );
  if (state.view === "no-service")
    return wrap(
      state,
      `<h1>${state.name}</h1><p data-ride="no-service">No rides in this area</p>${tripLine(state)}`,
    );
  if (state.view === "driver-left")
    return wrap(
      state,
      `<h1>${state.name}</h1><p data-ride="searching">Driver left. Looking again</p>${tripLine(state)}<form method="post" action="/cancel"><button>Cancel</button></form>`,
    );
  if (state.view === "searching" || state.ride === "searching")
    return wrap(
      state,
      `<h1>${state.name}</h1><p data-ride="searching">Looking for a driver</p>${tripLine(state)}<form method="post" action="/cancel"><button>Cancel</button></form>`,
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
    const fee = state.cancelFeeText
      ? `<p data-fee="known">${state.cancelFeeText}</p>`
      : `<p data-fee="none">No fee text</p>`;
    return wrap(
      state,
      `<h1>${state.name}</h1><p data-ride="assigned">Driver found</p>${drivers}${fee}<form method="post" action="/cancel"><button>Cancel</button></form>`,
    );
  }
  if (state.view === "completed" || state.ride === "completed")
    return wrap(
      state,
      `<h1>${state.name}</h1><p data-ride="completed">Ride completed</p>${tripLine(state)}`,
    );
  if (state.view === "cancelled" || state.ride === "cancelled") {
    const fee = state.cancelFeeText
      ? `<p data-fee="known">${state.cancelFeeText}</p>`
      : `<p data-fee="none">Cancelled with no fee text</p>`;
    return wrap(
      state,
      `<h1>${state.name}</h1><p data-ride="cancelled">Ride cancelled</p>${fee}`,
    );
  }
  if (state.view === "cancel") {
    const fee = state.cancelFeeText
      ? `<p data-fee="known">${state.cancelFeeText}</p>`
      : `<p data-fee="none">No fee text</p>`;
    return wrap(
      state,
      `<h1>${state.name}</h1><p data-ride="cancel">Cancel this ride?</p>${fee}<form method="post" action="/cancel"><button>Cancel</button></form>`,
    );
  }
  return wrap(
    state,
    `<h1>${state.name}</h1>${tripLine(state)}${fareBlock(state)}<form method="post" action="/request"><button>Request</button></form>`,
  );
}

function apply(state, patch) {
  if (patch.reset) Object.assign(state, fresh(state.name));
  for (const key of [
    "signedIn",
    "pickup",
    "dropoff",
    "shownPickup",
    "shownDrop",
    "fareKind",
    "farePaise",
    "fareToPaise",
    "etaMin",
    "view",
    "ride",
    "cancelFeeText",
    "delayMs",
    "dropAt",
    "error",
    "silent",
    "keepRide",
    "fareBump",
    "expireLogin",
    "crash",
    "markup",
  ])
    if (key in patch) state[key] = patch[key];
  if ("drop" in patch) state.dropAt = patch.drop;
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
}

async function readBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  return Buffer.concat(chunks).toString("utf8");
}

function send(res, status, body, type = "text/html; charset=utf-8") {
  res.writeHead(status, { "Content-Type": type, "Cache-Control": "no-store" });
  res.end(body);
}

async function handle(state, req, res) {
  const url = new URL(req.url ?? "/", `http://${HOST}`);
  if (url.pathname === "/control") {
    if (req.method === "POST") {
      try {
        apply(state, JSON.parse((await readBody(req)) || "{}"));
      } catch {
        return send(res, 400, "bad control", "text/plain; charset=utf-8");
      }
    }
    return send(
      res,
      200,
      JSON.stringify({
        name: state.name,
        requests: state.requests,
        cancels: state.cancels,
        ride: state.ride,
        view: state.view,
        signedIn: state.signedIn,
        farePaise: state.farePaise,
      }),
      "application/json; charset=utf-8",
    );
  }

  if (state.dropNext) {
    state.dropNext = false;
    req.socket.destroy();
    return;
  }
  if (state.delayMs) await new Promise((r) => setTimeout(r, state.delayMs));
  if (state.error) return send(res, 500, "error", "text/plain; charset=utf-8");
  if (state.silent) return send(res, 200, "");

  if (state.expireLogin) {
    state.signedIn = false;
    state.expireLogin = false;
  }

  if (req.method === "POST" && url.pathname === "/request") {
    if (state.dropAt === "before") {
      req.socket.destroy();
      return;
    }
    state.requests += 1;
    if (state.fareBump && state.fareLooked) state.farePaise += 3000;
    state.ride = "searching";
    state.view = "searching";
    if (state.dropAt === "during") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.write("<!doctype html><body>partial");
      req.socket.destroy();
      return;
    }
    send(res, 200, render(state));
    if (state.dropAt === "after") state.dropNext = true;
    return;
  }

  if (req.method === "POST" && url.pathname === "/cancel") {
    state.cancels += 1;
    if (!state.keepRide) {
      state.ride = "cancelled";
      state.view = "cancelled";
      state.drivers = [];
    }
    return send(res, 200, render(state));
  }

  if (req.method === "POST" && url.pathname === "/signin") {
    state.signedIn = true;
    state.view = "fares";
    return send(res, 200, render(state));
  }

  if (state.view === "fares" || url.pathname === "/fares") {
    if (state.fareBump && state.fareLooked) state.farePaise += 3000;
    state.fareLooked = true;
  }
  send(res, 200, render(state));
}

export function start({ name = NAMES[0], port = 0 } = {}) {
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
        url: `http://${HOST}:${address.port}`,
        close: () =>
          new Promise((done, fail) => {
            server.closeAllConnections?.();
            server.close((err) => (err ? fail(err) : done()));
          }),
      });
    });
  });
}

if (import.meta.main) {
  const mock = await start();
  console.log(mock.url);
}
