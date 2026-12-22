import { syncBuiltinESMExports } from "node:module";
import { join } from "node:path";
import vm from "node:vm";
import { cartScript, locationScript } from "../apps/mobile/capture.bundle.ts";

const run = vm.runInNewContext;
vm.runInNewContext = (code, context, options) => {
  const name =
    code === cartScript
      ? "cart"
      : code === locationScript
        ? "location"
        : undefined;
  if (!name) return run(code, context, options);
  return run(code, context, {
    ...options,
    filename: join(process.env.COVERAGE_DIR, `${name}.js`),
  });
};
syncBuiltinESMExports();
