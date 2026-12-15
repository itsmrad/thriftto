import { createSearch } from "@thriftto/comparison";
import { createApiServer } from "./server.js";

const portText = process.env.THRIFTTO_API_PORT ?? "3000";
if (!/^(?:[1-9][0-9]{0,4})$/.test(portText) || Number(portText) > 65535) {
  throw new Error("Invalid API port");
}

try {
  const search = createSearch();
  createApiServer(search).listen(Number(portText), "127.0.0.1");
} catch {
  console.error("Unable to start API");
  process.exitCode = 1;
}
