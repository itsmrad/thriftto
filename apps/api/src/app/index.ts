import { createApp } from "./app.js";
import { createPool } from "./db.js";

const port = Number(process.env.THRIFTTO_APP_PORT ?? "3002");
const databaseUrl = process.env.THRIFTTO_DATABASE_URL;
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error("Invalid THRIFTTO_APP_PORT");
}
if (!databaseUrl) throw new Error("THRIFTTO_DATABASE_URL is not set");

const pool = createPool(databaseUrl);
const app = createApp(pool);
app.addHook("onClose", () => pool.end());
await app.listen({ port, host: "127.0.0.1" });
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => void app.close());
}
