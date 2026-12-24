import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { type TestContext, test } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { type ComponentType, createElement } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { ARM_MS } from "../rides/cover.ts";
import { createRunning, RIDE_MS } from "../rides/running.ts";
import { RIDES_ON } from "../rides/switch.ts";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const require = createRequire(import.meta.url);
const START = 1_800_000_000_000;
const KEY = "thriftto-rides-running";
/** thriftto can't know any of this. */
const FORBIDDEN = /driver|booked|found|arriv|on (?:its|the) way|is running/i;

type Props = Record<string, unknown>;

/** The row and what it keeps, with the Rides switch as given. */
async function bundle(on: boolean) {
  const result = await build({
    stdin: {
      contents:
        'export { Running } from "./Running.tsx"; export { running } from "./memory.ts";',
      resolveDir: fileURLToPath(new URL("../rides", import.meta.url)),
      loader: "ts",
    },
    bundle: true,
    write: false,
    format: "cjs",
    platform: "node",
    jsx: "automatic",
    define: { __DEV__: "false" },
    plugins: [
      {
        name: "phone",
        setup({ onLoad, onResolve }) {
          onResolve(
            {
              filter:
                /^(react|react\/.*|react-native.*|@react-native-async-storage\/.*|\.\.\/ui)$/,
            },
            ({ path }) => ({ path, external: true }),
          );
          onLoad({ filter: /rides\/switch\.ts$/ }, () => ({
            contents: `export const RIDES_ON = ${on};`,
          }));
        },
      },
    ],
  });
  return result.outputFiles[0]?.text ?? "";
}
const [onBuild, offBuild] = [await bundle(true), await bundle(false)];

/** What the phone keeps. It outlives the app. */
function disk(entry?: string) {
  const kept = new Map<string, string>(
    entry === undefined ? [] : [[KEY, entry]],
  );
  return Object.assign(kept, { reads: 0, broken: false });
}
type Disk = ReturnType<typeof disk>;

const clock = (t: TestContext) =>
  t.mock.timers.enable({ apis: ["setInterval", "Date"], now: START });

/** The app, started cold: nothing in it but what the phone keeps. */
async function start(t: TestContext, kept: Disk, code = onBuild) {
  const modules: Props = {
    "react-native": {
      StyleSheet: { create: Object },
      Text: "Text",
      View: "View",
    },
    "@react-native-async-storage/async-storage": {
      getItem: async (key: string) => {
        kept.reads += 1;
        return kept.get(key) ?? null;
      },
      setItem: async (key: string, value: string) => {
        if (kept.broken) throw new Error("full");
        kept.set(key, value);
      },
    },
    "../ui": { Button: "Button", palette: {} },
  };
  const module = { exports: {} as Props };
  new Function("module", "exports", "require", code)(
    module,
    module.exports,
    (id: string) => modules[id] ?? require(id),
  );
  const Running = module.exports.Running as ComponentType<Props>;
  const running = module.exports.running as ReturnType<typeof createRunning>;
  const opened: string[] = [];
  const props = {
    companies: [
      { id: "uber", name: "Uber" },
      { id: "rapido", name: "Rapido" },
    ],
    active: true,
    open: (id: string) => opened.push(id),
  };
  let tree: ReactTestRenderer | undefined;
  const close = () => act(async () => tree?.unmount());
  t.after(close);
  const all = (type: string) =>
    tree?.root.findAll((node) => (node.type as unknown) === type) ?? [];
  const self = {
    running,
    opened,
    close,
    /** The Rides tab with no company's page on it. */
    async show(more: Props = {}) {
      await close();
      await act(async () => {
        tree = create(createElement(Running, { ...props, ...more }));
      });
    },
    wait: (ms: number) => act(async () => t.mock.timers.tick(ms)),
    lines: () =>
      all("Text")
        .map(({ props }) => [props.children].flat().join(""))
        .filter((line) => line.startsWith("Your ride")),
    words: () =>
      [
        ...all("Text").map(({ props }) => [props.children].flat().join("")),
        ...all("Button").map(({ props }) => props.accessibilityLabel),
      ].join("\n"),
    async press(label: string) {
      const button = all("Button").find(({ props }) =>
        props.accessibilityLabel.startsWith(label),
      );
      assert.ok(button, label);
      await act(async () => button.props.onPress());
    },
  };
  await self.show();
  return self;
}
const line = (name: string) => `Your ride at ${name} may still be running`;

test("rides are still off", () => assert.equal(RIDES_ON, false));

test("only the company and the time are kept", async (t) => {
  clock(t);
  const kept = disk();
  const app = await start(t, kept);
  assert.deepEqual(app.lines(), []);
  await app.running.note("uber");
  assert.deepEqual([...kept], [[KEY, JSON.stringify({ uber: START })]]);
});

test("the way back is there after leaving the page, and after a cold start", async (t) => {
  clock(t);
  const kept = disk();
  const app = await start(t, kept);
  await app.running.note("uber");
  await app.show();
  assert.deepEqual(app.lines(), [line("Uber")]);
  const again = await start(t, kept);
  assert.deepEqual(again.lines(), [line("Uber")]);
  await again.press("Open Uber's page");
  assert.deepEqual(again.opened, ["uber"]);
  assert.deepEqual(again.lines(), [line("Uber")], "opening it says nothing");
});

test("two companies: a line each, the one opened last on top", async (t) => {
  clock(t);
  const app = await start(t, disk());
  await app.running.note("uber");
  await app.wait(1000);
  await app.running.note("rapido");
  await app.show();
  assert.deepEqual(app.lines(), [line("Rapido"), line("Uber")]);
  await app.wait(1000);
  await app.running.note("uber");
  await app.show();
  assert.deepEqual(app.lines(), [line("Uber"), line("Rapido")]);
});

test("Hide takes one line away for good, and a double tap no more than one", async (t) => {
  clock(t);
  const kept = disk(JSON.stringify({ uber: START, rapido: START - 1 }));
  const app = await start(t, kept);
  await app.press("Hide");
  assert.deepEqual(app.lines(), [line("Rapido")]);
  await app.press("Hide");
  assert.deepEqual(app.lines(), [line("Rapido")], "the second half of it");
  assert.deepEqual((await start(t, kept)).lines(), [line("Rapido")]);
  await app.wait(ARM_MS);
  await app.press("Hide");
  assert.deepEqual(app.lines(), []);
  assert.deepEqual((await start(t, kept)).lines(), []);
});

test("it goes by itself 6 hours after the page last took taps", async (t) => {
  clock(t);
  const kept = disk();
  const app = await start(t, kept);
  await app.running.note("uber");
  await app.wait(RIDE_MS / 2);
  await app.running.note("uber");
  await app.show();
  await app.wait(RIDE_MS - 1);
  assert.deepEqual(app.lines(), [line("Uber")], "counted from the last time");
  // Nobody touches anything: the row looks again by itself.
  await app.wait(20_000);
  assert.deepEqual(app.lines(), []);
  assert.deepEqual((await start(t, kept)).lines(), []);
});

test("a future time or an unreadable entry counts as gone, and the others stay", async (t) => {
  clock(t);
  for (const entry of ["", "{", "null", "7", '"uber"', "[]", '{"uber":null}'])
    assert.deepEqual((await start(t, disk(entry))).lines(), [], entry);
  for (const at of [
    START + 1,
    "soon",
    String(START),
    null,
    {},
    START - RIDE_MS,
  ]) {
    const app = await start(
      t,
      disk(JSON.stringify({ uber: at, rapido: START })),
    );
    assert.deepEqual(app.lines(), [line("Rapido")], String(at));
  }
});

test("a write that fails loses the line only for the next start", async (t) => {
  clock(t);
  const kept = disk();
  kept.broken = true;
  const app = await start(t, kept);
  await app.running.note("uber");
  await app.show();
  assert.deepEqual(app.lines(), [line("Uber")]);
  kept.broken = false;
  await app.running.note("rapido");
  assert.deepEqual(
    new Set((await start(t, kept)).lines()),
    new Set([line("Uber"), line("Rapido")]),
    "a later write works",
  );
});

test("what happens before the phone has answered wins over what it kept", async (t) => {
  clock(t);
  let answer = (_: string) => {};
  const written: string[] = [];
  const running = createRunning(
    {
      read: () => new Promise((done) => (answer = done)),
      write: async (value) => written.push(value),
    },
    true,
  );
  const both = [running.note("uber"), running.forget("rapido")];
  assert.deepEqual(running.list(), ["uber"], "at once");
  answer(JSON.stringify({ uber: 1, rapido: START, ola: START - 1 }));
  await Promise.all(both);
  assert.deepEqual(running.list(), ["uber", "ola"]);
  assert.equal(written.at(-1), JSON.stringify({ uber: START, ola: START - 1 }));
});

test("a read that fails is tried again", async () => {
  const answers = [null, JSON.stringify({ uber: Date.now() })];
  const running = createRunning(
    {
      read: async () => answers.shift() ?? Promise.reject(new Error("busy")),
      write: async () => {},
    },
    true,
  );
  await running.load();
  assert.deepEqual(running.list(), []);
  await running.load();
  assert.deepEqual(running.list(), ["uber"]);
});

test("behind another tab nothing is looked at, and a company that can't be opened gets no line", async (t) => {
  clock(t);
  const kept = disk(JSON.stringify({ uber: START, closed: START }));
  const app = await start(t, kept);
  assert.deepEqual(app.lines(), [line("Uber")]);
  await app.show({ companies: [] });
  assert.deepEqual(app.lines(), []);
  const { reads } = kept;
  const other = await start(t, kept);
  await other.close();
  assert.equal(kept.reads, reads + 1, "one read for a start");
});

test("with the switch off nothing is read, kept or shown", async (t) => {
  clock(t);
  const kept = disk(JSON.stringify({ uber: START }));
  const app = await start(t, kept, offBuild);
  await app.running.note("rapido");
  await app.show();
  assert.deepEqual(app.lines(), []);
  assert.equal(kept.reads, 0);
  assert.equal(kept.get(KEY), JSON.stringify({ uber: START }));
});

test("it only ever says may", async (t) => {
  clock(t);
  const app = await start(
    t,
    disk(JSON.stringify({ uber: START, rapido: START })),
  );
  assert.equal(app.lines().length, 2);
  assert.doesNotMatch(app.words(), FORBIDDEN);
});
