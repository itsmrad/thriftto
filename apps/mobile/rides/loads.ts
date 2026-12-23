/** Counts every load of a company's page, and remembers a refusal, so thriftto stops by itself. */
import type { Status } from "./fares.ts";

export const HOUR_LOADS = 25;
export const DAY_LOADS = 60;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** After a refusal or a check the page is left alone this long. */
export const REST_MS = HOUR;

const RESTS = ["refused", "too-many", "check"] as const;
type Rest = (typeof RESTS)[number];
type Kept = { times: number[]; rest?: { at: number; state: Rest } };
type Storage = {
  read: () => Promise<string | null>;
  write: (value: string) => Promise<unknown>;
};

/** Whether a status ends the asking for now. */
export function rests(status: Status | undefined): Rest | undefined {
  return RESTS.find((state) => state === status?.state);
}

export function createLoads(storage: Storage, now = Date.now) {
  let kept: Record<string, Kept> = {};
  const recent = (at: number, span: number) => Math.abs(now() - at) < span;
  const of = (company: string): Kept => {
    const { times, rest } = kept[company] ?? { times: [] };
    return {
      times: times.filter((at) => recent(at, DAY)),
      ...(rest && recent(rest.at, REST_MS) && { rest }),
    };
  };
  const save = () => storage.write(JSON.stringify(kept)).catch(() => {});
  /** One after the other, so two loads can't both take the last place. */
  let turn: Promise<unknown> = storage
    .read()
    .then((raw) => {
      for (const [company, value] of Object.entries(JSON.parse(raw ?? "{}"))) {
        const { times, rest } = value as Partial<Kept>;
        kept[company] = {
          times: Array.isArray(times)
            ? times.filter((at) => typeof at === "number")
            : [],
          ...(rest &&
            typeof rest.at === "number" &&
            RESTS.includes(rest.state) && { rest }),
        };
      }
    })
    .catch(() => {
      kept = {};
    });
  function next<T>(step: () => Promise<T>): Promise<T> {
    const result = turn.then(step);
    turn = result;
    return result;
  }
  return {
    /** Counts this load and gives nothing, or says why the page isn't to be loaded now. */
    take: (company: string) =>
      next(async (): Promise<{ state: Rest | "limit" } | undefined> => {
        const { times, rest } = of(company);
        if (rest) return { state: rest.state };
        if (
          times.length >= DAY_LOADS ||
          times.filter((at) => recent(at, HOUR)).length >= HOUR_LOADS
        )
          return { state: "limit" };
        kept[company] = { times: [...times, now()] };
        await save();
      }),
    /** Remembers a refusal or a check. */
    ended: (company: string, status: Status) =>
      next(async () => {
        const state = rests(status);
        if (!state) return;
        kept[company] = { ...of(company), rest: { at: now(), state } };
        await save();
      }),
  };
}

export type Loads = ReturnType<typeof createLoads>;
