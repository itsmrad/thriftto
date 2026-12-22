import { defineConfig } from "@neon/config/v1";

export default defineConfig({
  auth: false,
  buckets: {
    "report-pictures": { access: "private" },
  },
  preview: {
    realtime: true,
  },
});
