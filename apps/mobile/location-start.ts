import { sync, watch } from "./location-inject";

declare const target: { watch?: boolean };

if (target.watch) watch();
else sync();
