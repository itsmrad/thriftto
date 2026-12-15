import {
  closeSync,
  constants,
  createReadStream,
  fsyncSync,
  lstatSync,
  openSync,
  realpathSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, isAbsolute, resolve, sep } from "node:path";
import type { Readable } from "node:stream";
import { parseArgs } from "node:util";
import { MAX_BYTES } from "./catalog.js";
import { importOffers } from "./feed.js";

async function read(stream: Readable): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of stream) {
    size += chunk.length;
    if (size > MAX_BYTES) throw new Error();
    chunks.push(chunk);
  }
  return new TextDecoder("utf-8", { fatal: true }).decode(
    Buffer.concat(chunks),
  );
}

function readFile(path: string) {
  const stat = lstatSync(path);
  if (
    !stat.isFile() ||
    stat.size > MAX_BYTES ||
    realpathSync(path) !== resolve(path)
  ) {
    throw new Error();
  }
  const fd = openSync(
    path,
    constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW,
  );
  return read(createReadStream(path, { fd }));
}

async function publish(input: string, output: string, ref: string) {
  const repo = realpathSync(new URL("../../../", import.meta.url));
  if (
    !isAbsolute(output) ||
    output !== resolve(output) ||
    output === repo ||
    output.startsWith(repo + sep) ||
    realpathSync(dirname(output)) !== dirname(output)
  ) {
    throw new Error();
  }

  const lock = `${output}.lock`;
  const fd = openSync(lock, "wx", 0o600);
  try {
    try {
      const existing: unknown = lstatSync(output, { throwIfNoEntry: false })
        ? JSON.parse(await readFile(output))
        : undefined;
      const json = JSON.stringify(importOffers(input, ref, existing));
      if (Buffer.byteLength(json) > MAX_BYTES) throw new Error();
      writeFileSync(fd, json);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    renameSync(lock, output);
  } catch (error) {
    unlinkSync(lock);
    throw error;
  }
}

let message =
  "Usage: node dist/import.js --input <path|-> --output <path> --authorization-ref <ref>";
try {
  const option = { type: "string", multiple: true } as const;
  const { values } = parseArgs({
    options: { input: option, output: option, "authorization-ref": option },
  });
  const { input, output, "authorization-ref": ref } = values;
  if (
    input?.length !== 1 ||
    output?.length !== 1 ||
    ref?.length !== 1 ||
    !input[0] ||
    !output[0] ||
    !ref[0]
  ) {
    throw new Error();
  }
  message = "Cannot read feed. Check the input path, size and UTF-8 encoding.";
  const source = await (input[0] === "-"
    ? read(process.stdin)
    : readFile(input[0]));
  message =
    "Import failed. Check feed, authorization reference, catalog path and lock.";
  await publish(source, output[0], ref[0]);
} catch {
  console.error(message);
  process.exitCode = 1;
}
