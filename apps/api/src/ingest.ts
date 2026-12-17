import { execFile } from "node:child_process";
import { createHash, timingSafeEqual } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const runImporter = promisify(execFile);
const MAX_PENDING = 8;
let pending = 0;
let lastImport = Promise.resolve();

const MAX_BODY_BYTES = 256 * 1024;
const MAX_ROWS = 500;
const MIN_TOKEN_LENGTH = 32;

export type IngestConfig = {
  token: string;
  catalogPath: string;
  authorizationRef: string;
};

function respond(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, {
    "Cache-Control": "no-store",
    "Content-Type": "application/json; charset=utf-8",
    "X-Content-Type-Options": "nosniff",
  });
  res.end(JSON.stringify(body));
}

export function ingestConfig(env: NodeJS.ProcessEnv): IngestConfig | undefined {
  const token = env.THRIFTTO_INGEST_TOKEN;
  if (
    token === undefined ||
    token.length < MIN_TOKEN_LENGTH ||
    token !== token.trim() ||
    /[\s\p{Cc}]/u.test(token)
  ) {
    return undefined;
  }
  return {
    token,
    catalogPath: env.THRIFTTO_CATALOG_PATH ?? "",
    authorizationRef: env.THRIFTTO_AUTHORIZATION_REF ?? "",
  };
}

function sameToken(provided: string, expected: string): boolean {
  const left = createHash("sha256").update(provided).digest();
  const right = createHash("sha256").update(expected).digest();
  return timingSafeEqual(left, right);
}

function authorized(req: IncomingMessage, token: string): boolean {
  const headers = req.headersDistinct.authorization;
  const header = headers?.length === 1 ? headers[0] : undefined;
  const provided = /^Bearer (.*)$/i.exec(header ?? "")?.[1] ?? "";
  const match = sameToken(provided, token);
  return provided.length > 0 && match;
}

function validRef(ref: string): boolean {
  return (
    ref.length > 0 &&
    ref.length <= 128 &&
    ref === ref.trim() &&
    !/[\p{Cc}\p{Bidi_Control}]/u.test(ref)
  );
}

function rowsFrom(
  text: string,
  kind: "json" | "jsonl",
): string[] | "invalid" | "too-many" {
  if (kind === "jsonl") {
    const lines = text.split("\n");
    if (lines.at(-1) === "") lines.pop();
    if (lines.length > MAX_ROWS) return "too-many";
    if (lines.length === 0) return "invalid";
    return lines;
  }
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return "invalid";
  }
  if (!Array.isArray(value) || value.length === 0) return "invalid";
  if (value.length > MAX_ROWS) return "too-many";
  return value.map((row) => JSON.stringify(row));
}

async function publish(
  lines: string[],
  config: IngestConfig,
): Promise<unknown> {
  const script = fileURLToPath(
    new URL("../../../packages/comparison/dist/import.js", import.meta.url),
  );
  const job = runImporter(
    process.execPath,
    [
      script,
      "--partial",
      "--input=-",
      `--output=${config.catalogPath}`,
      `--authorization-ref=${config.authorizationRef}`,
    ],
    { env: {}, timeout: 8_000, encoding: "utf8" },
  );
  job.child.stdin?.on("error", () => {});
  job.child.stdin?.end(`${lines.join("\n")}\n`);
  const { stdout } = await job;
  return JSON.parse(stdout);
}

async function acceptRows(
  text: string,
  kind: "json" | "jsonl",
  config: IngestConfig,
) {
  if (!config.catalogPath || !validRef(config.authorizationRef)) {
    return { status: 503, body: { error: "Ingest unavailable" } };
  }
  const parsed = rowsFrom(text, kind);
  if (parsed === "invalid") {
    return { status: 400, body: { error: "Invalid observations" } };
  }
  if (parsed === "too-many") {
    return { status: 400, body: { error: "Too many rows" } };
  }
  if (pending >= MAX_PENDING) {
    return { status: 503, body: { error: "Ingest unavailable" } };
  }
  pending++;
  const job = lastImport.then(() => publish(parsed, config));
  lastImport = job.then(
    () => {},
    () => {},
  );
  try {
    return { status: 200, body: await job };
  } catch {
    return { status: 503, body: { error: "Ingest unavailable" } };
  } finally {
    pending--;
  }
}

function readBody(
  req: IncomingMessage,
  res: ServerResponse,
  onText: (text: string) => void,
): void {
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
    } else {
      chunks.push(chunk);
    }
  });
  req.on("error", () => {});
  req.on("end", () => {
    if (rejected || res.headersSent) return;
    try {
      onText(
        new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)),
      );
    } catch {
      respond(res, 400, { error: "Invalid JSON" });
    }
  });
}

export function handleObservations(
  req: IncomingMessage,
  res: ServerResponse,
  ingest: IngestConfig | undefined,
): void {
  if (!ingest) {
    respond(res, 404, { error: "Not found" });
    req.resume();
    return;
  }
  if (req.headersDistinct.origin?.length) {
    respond(res, 403, { error: "Forbidden" });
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
    req.headers["content-encoding"] &&
    req.headers["content-encoding"] !== "identity"
  ) {
    respond(res, 415, { error: "Expected JSON" });
    req.resume();
    return;
  }
  if (!authorized(req, ingest.token)) {
    respond(res, 401, { error: "Unauthorized" });
    req.resume();
    return;
  }
  const type = req.headers["content-type"] ?? "";
  const json = /^application\/json(?:\s*;|$)/i.test(type);
  const jsonl = /^application\/(?:jsonl|x-ndjson)(?:\s*;|$)/i.test(type);
  if (!json && !jsonl) {
    respond(res, 415, { error: "Expected JSON" });
    req.resume();
    return;
  }
  readBody(req, res, (text) => {
    void acceptRows(text, jsonl ? "jsonl" : "json", ingest)
      .then((result) => {
        if (!res.headersSent) respond(res, result.status, result.body);
      })
      .catch(() => {
        if (!res.headersSent) {
          respond(res, 500, { error: "Internal server error" });
        }
      });
  });
}
