/** Counts every load of a company's page, and remembers a refusal, so thriftto stops by itself. */
import type { Status } from "./fares.ts";

export const HOUR_LOADS = 25;
export const DAY_LOADS = 60;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** After a refusal the page is left alone this long. A second one then ends the day. */
export const REST_MS = 2 * HOUR;

/** A guest page that wants a sign-in, or gives no fares twice, may be refusing us too. */
const RESTS = ["refused", "too-many", "check", "sign-in", "no-fares"] as const;
type Rest = (typeof RESTS)[number];
type Kept = {
  times: number[];
  rest?: { at: number; state: Rest; day?: true };
  /** When the page last said it has no fares, with none read since. */
  none?: number;
};
type Storage = {
  read: () => Promise<string | null>;
  write: (value: string) => Promise<unknown>;
};

/** Whether a status ends the asking for now. */
export function rests(status: Status | undefined): Rest | undefined {
  return RESTS.find((state) => state === status?.state);
}

type Stop = { state: Rest | "limit" | "uncounted" };

/** Throws at anything that isn't a count of ours. */
function parse(raw: string | null) {
  const kept = JSON.parse(raw ?? "{}") as Record<string, Kept>;
  if (Array.isArray(kept)) throw new Error("not a count");
  for (const { times, rest } of Object.values(kept))
    if (
      !Array.isArray(times) ||
      !times.every(Number.isFinite) ||
      (rest && !(Number.isFinite(rest.at) && RESTS.includes(rest.state)))
    )
      throw new Error("not a count");
  return kept;
}

export function createLoads(storage: Storage, now = Date.now) {
  let kept: Record<string, Kept> | undefined;
  const recent = (at: number, span: number) => Math.abs(now() - at) < span;
  const resting = (rest: Kept["rest"]) =>
    !!rest && (rest.day || recent(rest.at, REST_MS));
  /** What is kept of the last day. Throws when the count can't be read. */
  async function all() {
    kept ??= parse(await storage.read());
    return kept;
  }
  const of = ({ times, rest, none }: Kept = { times: [] }): Kept => ({
    times: times.filter((at) => recent(at, DAY)),
    ...(rest && recent(rest.at, DAY) && { rest }),
    ...(none && recent(none, DAY) && { none }),
  });
  /** One after the other, so two loads can't both take the last place. */
  let turn: Promise<unknown> = Promise.resolve();
  function next<T>(step: () => Promise<T>): Promise<T> {
    const result = turn.then(step);
    turn = result.catch(() => {});
    return result;
  }
  return {
    /** Counts this load and gives nothing, or says why the page isn't to be loaded now. */
    take: (company: string) =>
      next(async (): Promise<Stop | undefined> => {
        const { times, ...more } = of((await all())[company]);
        if (more.rest && resting(more.rest)) return { state: more.rest.state };
        if (
          times.length >= DAY_LOADS ||
          times.filter((at) => recent(at, HOUR)).length >= HOUR_LOADS
        )
          return { state: "limit" };
        const counted = {
          ...kept,
          [company]: { ...more, times: [...times, now()] },
        };
        await storage.write(JSON.stringify(counted));
        kept = counted;
      }).catch((): Stop => ({ state: "uncounted" })),
    /** Remembers how a load ended: refused, without fares, or with them. */
    ended: (company: string, status: Status) =>
      next(async () => {
        const before = of((await all())[company]);
        // Said again without a load, or by one begun before the rest.
        if (resting(before.rest)) return;
        const none = status.state === "no-service";
        const state = none && before.none ? "no-fares" : rests(status);
        if (!state && !none && status.state !== "fares") return;
        const { times, rest } = before;
        kept = {
          ...kept,
          [company]:
            status.state === "fares"
              ? { times }
              : {
                  ...before,
                  ...(none && { none: now() }),
                  ...(state && {
                    rest: { at: now(), state, ...(rest && { day: true }) },
                  }),
                },
        };
        await storage.write(JSON.stringify(kept));
      }).catch(() => {}),
  };
}

export type Loads = ReturnType<typeof createLoads>;
