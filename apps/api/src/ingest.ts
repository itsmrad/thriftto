import { spawn } from "node:child_process";
import { createHash, timingSafeEqual } from "node:crypto";
import {
  closeSync,
  constants,
  lstatSync,
  openSync,
  readFileSync,
  realpathSync,
} from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { isAbsolute, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const MAX_BODY_BYTES = 256 * 1024;
const MAX_ROWS = 500;
const MIN_TOKEN_LENGTH = 32;

export type IngestConfig = {
  token: string;
  catalogPath: string;
  authorizationRef: string;
};

type ImportOffers = (
  input: string,
  authorizationRef: string,
  existing?: unknown,
) => unknown;

type Rejected = {
  line: number;
  reason: "invalid json" | "invalid observation";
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

function comparisonUrl(file: string): string {
  return new URL(`../../../packages/comparison/dist/${file}`, import.meta.url)
    .href;
}

async function loadImporter(): Promise<ImportOffers> {
  const mod = (await import(comparisonUrl("feed.js"))) as {
    importOffers: ImportOffers;
  };
  return mod.importOffers;
}

function outsideRepo(path: string): boolean {
  const repo = realpathSync(new URL("../../../", import.meta.url));
  const fromRepo = relative(repo, path);
  return fromRepo.startsWith(`..${sep}`) || isAbsolute(fromRepo);
}

function readCatalog(path: string): unknown {
  if (!isAbsolute(path) || path !== resolve(path) || !outsideRepo(path)) {
    throw new Error("bad catalog path");
  }
  let stat: ReturnType<typeof lstatSync>;
  try {
    stat = lstatSync(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
  if (
    !stat.isFile() ||
    stat.size > 4 * 1024 * 1024 ||
    realpathSync(path) !== resolve(path)
  ) {
    throw new Error("bad catalog");
  }
  const fd = openSync(
    path,
    constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW,
  );
  try {
    const buf = readFileSync(fd);
    if (buf.length !== stat.size) throw new Error("short read");
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(buf));
  } finally {
    closeSync(fd);
  }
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

function classify(
  line: string,
  importOffers: ImportOffers,
  current: unknown,
  ref: string,
) {
  try {
    JSON.parse(line);
  } catch {
    return { ok: false as const, reason: "invalid json" as const };
  }
  try {
    return {
      ok: true as const,
      next: importOffers(line, ref, current),
    };
  } catch {
    return { ok: false as const, reason: "invalid observation" as const };
  }
}

function publish(jsonl: string, output: string, ref: string): Promise<void> {
  const script = fileURLToPath(new URL(comparisonUrl("import.js")));
  return new Promise((resolvePromise, reject) => {
    const childEnv = { ...process.env };
    delete childEnv.THRIFTTO_INGEST_TOKEN;
    const child = spawn(
      process.execPath,
      [script, "--input=-", `--output=${output}`, `--authorization-ref=${ref}`],
      { env: childEnv, stdio: ["pipe", "ignore", "ignore"] },
    );
    const timer = setTimeout(() => child.kill(), 8_000);
    let settled = false;
    const finish = (error?: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) reject(error);
      else resolvePromise();
    };
    child.once("error", () => finish(new Error("publish failed")));
    child.stdin.on("error", () => {});
    child.once("close", (code) =>
      finish(code === 0 ? undefined : new Error("publish failed")),
    );
    child.stdin.end(jsonl.endsWith("\n") ? jsonl : `${jsonl}\n`);
  });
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
  let existing: unknown;
  try {
    existing = readCatalog(config.catalogPath);
  } catch {
    return { status: 503, body: { error: "Ingest unavailable" } };
  }
  if (
    existing !== undefined &&
    (!existing ||
      typeof existing !== "object" ||
      Array.isArray(existing) ||
      (existing as { authorizationRef?: unknown }).authorizationRef !==
        config.authorizationRef)
  ) {
    return { status: 503, body: { error: "Ingest unavailable" } };
  }
  const importOffers = await loadImporter();
  const accepted: string[] = [];
  const rejected: Rejected[] = [];
  let current: unknown = existing;
  for (let index = 0; index < parsed.length; index += 1) {
    const line = parsed[index];
    if (line === undefined) continue;
    const result = classify(
      line,
      importOffers,
      current,
      config.authorizationRef,
    );
    if (result.ok) {
      current = result.next;
      accepted.push(line);
    } else {
      rejected.push({ line: index + 1, reason: result.reason });
    }
  }
  if (accepted.length > 0) {
    try {
      await publish(
        accepted.join("\n"),
        config.catalogPath,
        config.authorizationRef,
      );
    } catch {
      return { status: 503, body: { error: "Ingest unavailable" } };
    }
  }
  return { status: 200, body: { accepted: accepted.length, rejected } };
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
