import { randomBytes } from "node:crypto";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import type { Event } from "@chain/core";
import { type AccountMail, createServer, type Mail } from "@chain/server";
import { neon } from "@neondatabase/serverless";

type Server = ReturnType<typeof createServer>;
const cache = globalThis as {
  chainServer?: Server;
  chainTable?: Promise<unknown>;
};

const live = process.env.NODE_ENV === "production";

const options = (secret: string, pending: Promise<unknown>[] = []) => ({
  secret,
  inboundToken: process.env.CHAIN_INBOUND_TOKEN,
  owner: process.env.CHAIN_OWNER,
  // ponytail: chain mail to outside addresses is not delivered, only noted (without its text
  // in production). Deliver it once senders are capped and people can opt out, or anyone
  // with a throwaway address can make this site email whoever they like.
  send: (m: Mail) =>
    console.log("[chain] email not delivered", live ? m.to : m),
  mail: mailer(pending),
});

/** Account mail goes out through Resend once RESEND_API_KEY is set. In development it is printed. */
function mailer(pending: Promise<unknown>[]) {
  const key = process.env.RESEND_API_KEY;
  if (!key)
    return live
      ? undefined
      : (m: AccountMail) => console.log("[chain] account mail\n", m);
  return (m: AccountMail) =>
    void pending.push(
      fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          authorization: `Bearer ${key}`,
          "content-type": "application/json",
          "idempotency-key": m.once,
        },
        body: JSON.stringify({
          from: m.from,
          to: [m.to],
          subject: m.subject,
          text: m.text,
        }),
      }).then(
        // 409 means a different mail already used this `once`: the cap on repeats, working.
        (res) =>
          res.ok ||
          res.status === 409 ||
          console.error("[chain] mail failed", res.status),
        (err) => console.error("[chain] mail failed", err),
      ),
    );
}

/** Answers one API request: from Postgres when DATABASE_URL is set, else from a local file. */
export async function serve(req: Request): Promise<Response> {
  const url = process.env.DATABASE_URL;
  if (!url) {
    cache.chainServer ??= fromFile();
    return cache.chainServer.handle(req);
  }

  const secret = process.env.CHAIN_SECRET;
  if (!secret) throw new Error("CHAIN_SECRET is required with DATABASE_URL");
  const sql = neon(url);
  cache.chainTable ??= sql`create table if not exists events (seq bigserial primary key, id text unique not null, event jsonb not null)`;
  await cache.chainTable;

  // ponytail: every request loads and re-verifies every event, and two links racing for the
  // same head can both be stored (readers still agree: lowest id wins). Fine for testing;
  // when it hurts, index events by chain and add a unique index on (chain, previous link).
  const rows = await sql`select event from events order by seq`;
  const writes: Promise<unknown>[] = [];
  const res = await createServer({
    ...options(secret, writes),
    events: rows.map((r) => r.event as Event),
    persist: (e) =>
      writes.push(
        sql`insert into events (id, event) values (${e.id}, ${JSON.stringify(e)}) on conflict (id) do nothing`,
      ),
  }).handle(req);
  await Promise.all(writes); // a failed write fails the request instead of answering "stored"; mail is waited for too
  return res;
}

function fromFile(): Server {
  // Development only: one JSONL file and one process.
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
    ...options(process.env.CHAIN_SECRET ?? devSecret(dir)),
    events,
    persist: (e) => appendFileSync(log, `${JSON.stringify(e)}\n`),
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
