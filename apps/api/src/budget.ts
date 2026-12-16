import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

const rates = new Map([
  ["claude-haiku-5-5", 1],
  ["claude-haiku-4-5", 10],
  ["claude-haiku-4-5-20251001", 10],
]);

export function budget(env: NodeJS.ProcessEnv, model: string) {
  const rate = rates.get(model);
  const cap = Math.floor(
    Math.min(9.99, Number(env.THRIFTTO_AI_BUDGET_USD ?? 9.99)) * 1e7,
  );
  const daily = Number(env.THRIFTTO_AI_DAILY_REQUESTS ?? 200);
  if (!rate || !(cap > 0) || !Number.isSafeInteger(daily) || daily < 1) return;
  const dir =
    env.THRIFTTO_DATA_DIR ??
    fileURLToPath(new URL("../data/", import.meta.url));
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(join(dir, "assist.sqlite"));
  db.exec(`CREATE TABLE IF NOT EXISTS ledger (
    id INTEGER PRIMARY KEY CHECK(id=1), spent INTEGER NOT NULL,
    day TEXT NOT NULL, calls INTEGER NOT NULL
  ) STRICT;
  INSERT OR IGNORE INTO ledger VALUES (1,0,'',0)`);
  const reserve = db.prepare(`UPDATE ledger SET spent=spent+?,
    calls=CASE WHEN day=date('now') THEN calls+1 ELSE 1 END, day=date('now')
    WHERE spent+? <= ? AND (day<>date('now') OR calls<?)`);
  const settle = db.prepare("UPDATE ledger SET spent=spent+?");
  const available = db.prepare(
    "SELECT 1 FROM ledger WHERE spent <= ? AND (day<>date('now') OR calls<?)",
  );
  return {
    close: () => db.close(),
    available: () =>
      Boolean(available.get(cap - rate * (8192 + 5 * 300), daily)),
    reserve(maxOutput: number, optional: boolean) {
      const ceiling = rate * (8192 + 5 * maxOutput);
      if (
        !reserve.run(
          ceiling,
          ceiling,
          optional ? Math.floor(cap * 0.9) : cap,
          daily,
        ).changes
      )
        return;
      return ({
        inputTokens,
        outputTokens,
      }: {
        inputTokens: number | undefined;
        outputTokens: number | undefined;
      }) => {
        if (inputTokens !== undefined && outputTokens !== undefined)
          settle.run(rate * (inputTokens + 5 * outputTokens) - ceiling);
      };
    },
  };
}
