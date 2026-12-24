/**
 * Companies whose page took the person's taps not long ago, so a ride may be running there. Kept:
 * the company and when. thriftto never knows whether a ride runs.
 */

/** A ride asked for longer ago is over. */
export const RIDE_MS = 6 * 3_600_000;

type Storage = {
  read: () => Promise<string | null>;
  write: (value: string) => Promise<unknown>;
};

/** Whatever isn't ours counts as nothing kept. */
function parse(raw: string | null): Record<string, unknown> {
  try {
    return { ...JSON.parse(raw ?? "{}") };
  } catch {
    return {};
  }
}

/** `on`: the Rides switch. Off, nothing is read, kept or given. */
export function createRunning(storage: Storage, on: boolean, now = Date.now) {
  let kept: Record<string, unknown> = {};
  let reading: Promise<void> | undefined;
  let writing: Promise<unknown> = Promise.resolve();

  /** Newest first. A time in the future or an unreadable one counts as gone. */
  const live = () =>
    Object.entries(kept)
      .filter((entry): entry is [string, number] => {
        const [, at] = entry;
        return typeof at === "number" && at <= now() && now() - at < RIDE_MS;
      })
      .sort(([, a], [, b]) => b - a);

  /** Reads what the phone keeps. What happened since the start wins; a failure is tried again. */
  async function load() {
    if (!on) return;
    reading ??= storage.read().then(
      (raw) => {
        kept = { ...parse(raw), ...kept };
      },
      () => {
        reading = undefined;
      },
    );
    await reading;
  }
  /** Holds at once in this run. A failed write only loses it for the next one. */
  async function set(id: string, at: number) {
    if (!on) return;
    kept = { ...kept, [id]: at };
    await load();
    writing = writing
      .then(() => storage.write(JSON.stringify(Object.fromEntries(live()))))
      .catch(() => {});
    await writing;
  }
  return {
    load,
    /** The companies, as far as they are read. */
    list: () => live().map(([id]) => id),
    /** The person's taps are about to reach this company's page. */
    note: (id: string) => set(id, now()),
    /** The person says there is no ride, or doesn't want the line. */
    forget: (id: string) => set(id, 0),
  };
}
