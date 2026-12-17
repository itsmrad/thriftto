import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import {
  createPriceSearch,
  type createSearch,
  DataUnavailableError,
  InvalidSearchError,
} from "@thriftto/comparison";
import { createAssistant } from "./assist.js";
import { handleObservations, type IngestConfig } from "./ingest.js";

const MAX_BODY_BYTES = 8 * 1024;
const TIMEOUT_MS = 10_000;

function respond(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, {
    "Cache-Control": "no-store",
    "Content-Type": "application/json; charset=utf-8",
    "X-Content-Type-Options": "nosniff",
  });
  res.end(JSON.stringify(body));
}

function handleRequest(
  req: IncomingMessage,
  res: ServerResponse,
  search: ReturnType<typeof createSearch>,
  prices: ReturnType<typeof createPriceSearch>,
  ingest: IngestConfig | undefined,
  assistant: ReturnType<typeof createAssistant>,
): void {
  const hosts = req.headersDistinct.host;
  const origins = req.headersDistinct.origin;
  const host = hosts?.[0];
  const match = host?.match(/^(?:localhost|127\.0\.0\.1)(?::([0-9]{1,5}))?$/i);
  if (
    hosts?.length !== 1 ||
    !match ||
    (match[1] !== undefined &&
      (Number(match[1]) < 1 || Number(match[1]) > 65535)) ||
    (origins &&
      (origins.length !== 1 ||
        origins[0]?.toLowerCase() !== `http://${host?.toLowerCase()}`))
  ) {
    respond(res, 403, { error: "Forbidden" });
    req.resume();
    return;
  }
  if (req.url === "/v2/observations") {
    handleObservations(req, res, ingest);
    return;
  }
  if (
    req.url !== "/v1/search" &&
    req.url !== "/v2/prices" &&
    req.url !== "/v2/assist"
  ) {
    respond(res, 404, { error: "Not found" });
    req.resume();
    return;
  }
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    respond(res, 405, { error: "Method not allowed" });
    req.resume();
    return;
  }
  if (
    !/^application\/json(?:\s*;|$)/i.test(req.headers["content-type"] ?? "") ||
    (req.headers["content-encoding"] &&
      req.headers["content-encoding"] !== "identity")
  ) {
    respond(res, 415, { error: "Expected JSON" });
    req.resume();
    return;
  }
  const contentLength = req.headers["content-length"];
  if (contentLength && Number(contentLength) > MAX_BODY_BYTES) {
    res.setHeader("Connection", "close");
    respond(res, 413, { error: "Request too large" });
    req.resume();
    return;
  }

  const chunks: Buffer[] = [];
  let size = 0;
  let rejected = false;
  req.on("data", (chunk: Buffer) => {
    if (rejected) return;
    size += chunk.length;
    if (size > MAX_BODY_BYTES) {
      rejected = true;
      chunks.length = 0;
      res.setHeader("Connection", "close");
      respond(res, 413, { error: "Request too large" });
      req.resume();
      return;
    }
    chunks.push(chunk);
  });
  req.on("error", () => {});
  req.on("end", () => {
    if (rejected) return;
    let input: unknown;
    try {
      input = JSON.parse(
        new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)),
      );
    } catch {
      respond(res, 400, { error: "Invalid JSON" });
      return;
    }
    if (req.url === "/v2/assist") {
      const installs = req.headersDistinct["x-thriftto-install"];
      const id = installs?.[0];
      if (
        installs &&
        (installs.length !== 1 ||
          !id ||
          !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(
            id,
          ))
      ) {
        respond(res, 400, { error: "Invalid installation ID" });
        return;
      }
      const quotaKey = id
        ? `install:${id.toLowerCase()}`
        : `ip:${req.socket.remoteAddress ?? ""}`;
      res.setTimeout(TIMEOUT_MS + 1000);
      void assistant.run(input, quotaKey).then(
        ({ status, body }) => respond(res, status, body),
        () => respond(res, 503, { error: "assistant unavailable" }),
      );
      return;
    }
    try {
      respond(
        res,
        200,
        req.url === "/v2/prices" ? prices(input) : search(input),
      );
    } catch (error) {
      if (error instanceof InvalidSearchError) {
        respond(res, 400, { error: "Invalid search" });
      } else if (error instanceof DataUnavailableError) {
        respond(res, 503, { error: "Search data unavailable" });
      } else {
        respond(res, 500, { error: "Internal server error" });
      }
    }
  });
}

export function createApiServer(
  search: ReturnType<typeof createSearch>,
  prices = createPriceSearch(undefined),
  ingest?: IngestConfig,
  assistant = createAssistant({}),
) {
  const server = createServer(
    { connectionsCheckingInterval: 1000 },
    (req, res) => handleRequest(req, res, search, prices, ingest, assistant),
  );
  server.once("close", assistant.close);
  server.headersTimeout = TIMEOUT_MS;
  server.requestTimeout = TIMEOUT_MS;
  server.timeout = TIMEOUT_MS;
  server.keepAliveTimeout = TIMEOUT_MS;
  return server;
}
