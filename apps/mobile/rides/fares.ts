/** What a company's page said, checked again here, and how the screen orders and words it. */
import {
  NO_SERVICE,
  NOT_DRAWN,
  OTHER_PLACE,
  type RideAnswer,
  type RideFare,
  type RideTrip,
  TOO_MANY,
} from "../../../packages/capture/src/rides/answer.ts";
import { comparePlaces, type Find } from "./shown.ts";

export type Status =
  | { state: "loading" }
  | {
      state: "fares";
      fares: RideFare[];
      at: number;
      /** The page's own two addresses. They are shown beside its fares, always. */
      pickup: string;
      drop: string;
      /** They aren't surely our places, so every fare says "Check the places". */
      check: boolean;
    }
  | { state: "changed"; code: string }
  | {
      state:
        | "empty"
        | "no-service"
        | "other-place"
        /** A second "no-service" in a row. */
        | "no-fares"
        | "sign-in"
        | "check"
        | "refused"
        | "too-many"
        | "limit"
        | "uncounted"
        | "down"
        | "closed"
        | "slow"
        | "stopped"
        | "offline";
    };

const BAD: RideAnswer = { state: "changed", code: "badAnswer" };
/** ₹1 to ₹1,00,000. */
const LEAST = 100;
const MOST = 10_000_000;

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function rideFare(value: unknown): RideFare | undefined {
  const { id, vehicle, fare, waitMin } = record(value);
  if (typeof id !== "string" || !/^[\w-]{1,64}$/.test(id)) return;
  if (
    typeof vehicle !== "string" ||
    !vehicle.trim() ||
    vehicle.length > 60 ||
    /[\p{Cc}\p{Bidi_Control}]/u.test(vehicle)
  )
    return;
  if (
    waitMin !== null &&
    !(
      Number.isInteger(waitMin) &&
      Number(waitMin) >= 0 &&
      Number(waitMin) <= 180
    )
  )
    return;
  const result = { id, vehicle, waitMin: waitMin as number | null };
  if (fare === null) return { ...result, fare: null };
  const { from, to } = record(fare);
  if (
    !Number.isSafeInteger(from) ||
    !Number.isSafeInteger(to) ||
    Number(from) < LEAST ||
    Number(to) > MOST ||
    Number(from) > Number(to)
  )
    return;
  return { ...result, fare: { from: Number(from), to: Number(to) } };
}

function address(value: unknown) {
  return typeof value === "string" &&
    value.trim() &&
    value.length <= 200 &&
    !/[\p{Cc}\p{Bidi_Control}]/u.test(value)
    ? value.trim()
    : undefined;
}

function answerOf(value: unknown): RideAnswer {
  const { state, why, code, opensAt, data } = record(value);
  if (state === "empty" || state === "blocked") return { state };
  if (state === "needs-user")
    return why === "sign-in" ||
      why === "location" ||
      why === "check" ||
      why === "choice"
      ? { state, why }
      : BAD;
  if (state === "changed")
    return typeof code === "string" && /^[\w-]{1,64}$/.test(code)
      ? { state, code }
      : BAD;
  if (state === "closed")
    return { state, opensAt: typeof opensAt === "string" ? opensAt : null };
  if (state !== "ok") return BAD;
  const { fares: list, pickup: from, drop: to } = record(data);
  const [pickup, drop] = [address(from), address(to)];
  if (!pickup || !drop) return BAD;
  if (!Array.isArray(list) || !list.length || list.length > 12) return BAD;
  const fares = list.map(rideFare);
  // One row that isn't understood spoils the answer: a list short of a row would look complete.
  if (
    !fares.every((fare) => fare !== undefined) ||
    new Set(fares.map((fare) => fare.id)).size !== fares.length
  )
    return BAD;
  if (!fares.some((fare) => fare.fare))
    return { state: "changed", code: "noFares" };
  return { state, data: { pickup, drop, fares } };
}

/** `undefined` for a message that isn't ours; a broken one of ours reads nothing. */
export function pageMessage(raw: string): RideAnswer | undefined {
  if (typeof raw !== "string" || raw.length > 20_000) return;
  try {
    const message = record(JSON.parse(raw));
    if (message.type === "thriftto-page") return answerOf(message.answer);
  } catch {
    return;
  }
}

const CODES: Partial<Record<string, Status>> = {
  [NO_SERVICE]: { state: "no-service" },
  [OTHER_PLACE]: { state: "other-place" },
  [TOO_MANY]: { state: "too-many" },
  [NOT_DRAWN]: { state: "slow" },
};

export function statusOf(answer: RideAnswer, at: number): Status {
  switch (answer.state) {
    case "ok":
      return { state: "fares", ...answer.data, at, check: true };
    case "needs-user":
      return { state: answer.why === "sign-in" ? "sign-in" : "check" };
    case "blocked":
      return { state: "refused" };
    case "changed":
      return CODES[answer.code] ?? { state: "changed", code: answer.code };
    default:
      return { state: answer.state };
  }
}

/** Every company's fares pass here before they are shown: none for another place. */
export async function placed(
  status: Status,
  trip: RideTrip,
  find: Find,
): Promise<Status> {
  if (status.state !== "fares") return status;
  const match = await comparePlaces(status, trip, find);
  return match === "elsewhere"
    ? { state: "other-place" }
    : { ...status, check: match !== "same" };
}

export function httpStatus(code: number): Status {
  if (code === 401) return { state: "sign-in" };
  if (code === 403) return { state: "refused" };
  if (code === 429) return { state: "too-many" };
  if (code >= 500) return { state: "down" };
  return { state: "changed", code: `http${code}` };
}

/** After these thriftto rests (loads.ts), at least this long from the answer. */
const RESTS = " thriftto waits 2 hours or more after that.";

export const WORDS: Record<Exclude<Status["state"], "fares">, string> = {
  loading: "Reading fares…",
  empty: "No fares for this trip.",
  // The page says the same when its own request for the fares fails.
  "no-service": "No fares: the page gave none.",
  "no-fares": `No fares twice in a row.${RESTS}`,
  "other-place": "No fares: the page chose another place than yours.",
  "sign-in": `Sign-in needed on the page.${RESTS}`,
  check: `The page is checking who is asking.${RESTS}`,
  refused: `The page refused.${RESTS}`,
  "too-many": `The page says too many attempts.${RESTS}`,
  limit: "Not asked: this page was opened often enough for now.",
  uncounted: "Not asked: thriftto couldn't keep count.",
  down: "The page isn't working right now.",
  changed: "Page not understood.",
  closed: "Closed right now.",
  slow: "The page took too long.",
  stopped: "Stopped before the page answered.",
  offline: "Couldn't reach the page. Check your connection.",
};

/** Beside every fare whose places aren't surely ours. */
export const CHECK = "Check the places";

export type Row = {
  key: string;
  company: string;
  fare: RideFare;
  at: number;
  check: boolean;
};

/** By fare, rows without one last and never among the others. */
export function sortRows(rows: readonly Row[]) {
  return [...rows].sort((a, b) => {
    const [x, y] = [a.fare.fare, b.fare.fare];
    if (!x || !y) return x ? -1 : y ? 1 : 0;
    return x.from - y.from || x.to - y.to;
  });
}

/** Rows of one company that stand together, so its addresses can follow them. */
export function runs(rows: readonly Row[]) {
  const found: [Row, ...Row[]][] = [];
  for (const row of rows) {
    const last = found.at(-1);
    if (last?.[0].company === row.company) last.push(row);
    else found.push([row]);
  }
  return found;
}

/** Whether fares of more than one company are there: one alone is compared with nobody. */
export function comparable(rows: readonly Row[]) {
  const read = rows.filter((row) => row.fare.fare);
  return new Set(read.map((row) => row.company)).size > 1;
}

/** The row that is cheaper than every other however the ranges fall, if there is one. */
export function lowest(rows: readonly Row[]) {
  if (!comparable(rows)) return;
  const [first, ...rest] = sortRows(rows).filter((row) => row.fare.fare);
  const top = first?.fare.fare?.to;
  if (
    top !== undefined &&
    rest.length &&
    rest.every((row) => (row.fare.fare?.from ?? 0) > top)
  )
    return first?.key;
}

function rupees(paise: number) {
  return (paise / 100).toLocaleString("en-IN", {
    minimumFractionDigits: paise % 100 ? 2 : 0,
    maximumFractionDigits: 2,
  });
}

export function fareText({ from, to }: { from: number; to: number }) {
  return from === to ? `₹${rupees(from)}` : `₹${rupees(from)}–${rupees(to)}`;
}

/** The clock time, for a company page's question. The list says how long ago. */
export function readAt(at: number) {
  return `Read ${new Date(at).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" })}`;
}

/** How long ago a fare was read. */
export function seen(at: number, now: number) {
  const minutes = Math.floor(Math.max(0, now - at) / 60_000);
  return minutes < 1 ? "Seen just now" : `Seen ${minutes} min ago`;
}
