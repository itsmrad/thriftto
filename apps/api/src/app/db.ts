import pg from "pg";

/** Pooled connection for the API. Every wait is short, so a database that is
 *  asleep, down or out of its monthly allowance gives an error, not a hang. */
export function createPool(connectionString: string, queryTimeout = 5_000) {
  const url = new URL(connectionString);
  const local = ["localhost", "127.0.0.1"].includes(url.hostname);
  const query = url.searchParams;
  const modes = query.getAll("sslmode").join();
  if (query.has("host") || (!local && modes !== "verify-full")) {
    throw new Error("The database address must use sslmode=verify-full");
  }
  // pg lets the query change the host and TLS, so only `options` is passed on.
  const options = query.get("options");
  url.search = "";
  const pool = new pg.Pool({
    connectionString: url.href,
    ssl: local ? false : { rejectUnauthorized: true },
    ...(options && { options }),
    max: 5,
    connectionTimeoutMillis: 3_000,
    query_timeout: queryTimeout,
    idleTimeoutMillis: 10_000,
  });
  // An idle connection dropped by the server must not end the process.
  pool.on("error", () => {});
  return pool;
}
