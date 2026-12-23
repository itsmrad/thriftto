import { attachDatabasePool } from "@neon/functions";
import { parseTriggerDelivery } from "@neon/functions/triggers";
import { createPool } from "./db.js";
import { runUpkeep } from "./upkeep.js";

// Neon gives this function the owner's login. Only Neon's own schedule can
// start the work: its proxy drops the trigger header from anyone else.
const pool = createPool(
  (process.env.DATABASE_URL ?? "").replace(
    "sslmode=require",
    "sslmode=verify-full",
  ),
  60_000,
);
attachDatabasePool(pool);

export default async function handler(request: Request): Promise<Response> {
  const delivery = await parseTriggerDelivery(request);
  if (!delivery.ok) return new Response("Unauthorized", { status: 401 });
  const done = await runUpkeep(pool);
  console.log("upkeep", JSON.stringify(done));
  return Response.json(done);
}
