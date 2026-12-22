import pg from "pg";

/** Pooled connection for the API. Every wait is short, so a database that is
 *  asleep, down or out of its monthly allowance gives an error, not a hang. */
export function createPool(connectionString: string) {
  const url = new URL(connectionString);
  const local = ["localhost", "127.0.0.1"].includes(url.hostname);
  if (!local && url.searchParams.get("sslmode") !== "verify-full") {
    throw new Error("The database address must use sslmode=verify-full");
  }
  const pool = new pg.Pool({
    connectionString,
    max: 5,
    connectionTimeoutMillis: 3_000,
    query_timeout: 5_000,
    idleTimeoutMillis: 10_000,
  });
  // An idle connection dropped by the server must not end the process.
  pool.on("error", () => {});
  return pool;
}
