import { defineConfig } from "@neon/config/v1";

export default defineConfig({
  auth: false,
  buckets: {
    "report-pictures": { access: "private" },
  },
  functions: {
    upkeep: {
      name: "Daily prices and deletions",
      source: "apps/api/src/app/upkeep-function.ts",
    },
  },
  // Each run wakes the database for minutes, and the Free plan has 100 hours.
  triggers: {
    upkeep: { type: "schedule", function: "upkeep", cron: "7 */6 * * *" },
  },
});
