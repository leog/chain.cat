import { randomBytes } from "node:crypto";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "@chain/core/server";

type Server = ReturnType<typeof createServer>;
const cache = globalThis as { chainServer?: Server };

/** The one home server for this process. Kept on globalThis so dev reloads reuse it. */
export const server = () => (cache.chainServer ??= start());

function start(): Server {
  // ponytail: one JSONL file and one process. Vercel has no disk, so before deploying move
  // this to Postgres with a unique index on (chain, previous link).
  const dir = process.env.CHAIN_DATA ?? ".data";
  mkdirSync(dir, { recursive: true });
  const log = `${dir}/events.jsonl`;
  const events = existsSync(log)
    ? readFileSync(log, "utf8")
        .split("\n")
        .filter(Boolean)
        .map((line) => JSON.parse(line))
    : [];

  return createServer({
    events,
    persist: (e) => appendFileSync(log, `${JSON.stringify(e)}\n`),
    secret: process.env.CHAIN_SECRET ?? devSecret(dir),
    inboundToken: process.env.CHAIN_INBOUND_TOKEN,
    // No mail provider yet: outgoing email is printed to the server log.
    send: (mail) => console.log("[chain] email out\n", mail),
  });
}

function devSecret(dir: string) {
  if (process.env.NODE_ENV === "production")
    throw new Error("CHAIN_SECRET is required in production");
  const file = `${dir}/secret`;
  if (!existsSync(file))
    writeFileSync(file, randomBytes(32).toString("hex"), { mode: 0o600 });
  return readFileSync(file, "utf8").trim();
}
