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
  chainStore?: { events: Event[]; ids: Set<string>; last: number };
};

// Only production reads and writes the real table. A preview or a local run against the
// same database gets its own, so trying a change never touches anyone's data.
const TABLE = process.env.VERCEL_ENV === "production" ? "events" : "events_dev";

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
  const key = process.env.RESEND_API_KEY?.trim();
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
        async (res) =>
          res.ok ||
          res.status === 409 ||
          console.error("[chain] mail failed", res.status, await res.text()),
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
  cache.chainTable ??= sql
    .query(
      `create table if not exists ${TABLE} (seq bigserial primary key, id text unique not null, event jsonb not null)`,
    )
    // One holder per name, even when two claims arrive in the same instant. The server
    // only stores a profile whose content is exactly {"name":"…"}, so text equality is enough.
    .then(() =>
      sql
        .query(
          `create unique index if not exists ${TABLE}_name on ${TABLE} ((event->>'content')) where event->>'kind' = '0'`,
        )
        // Without the index the server's own check still applies; do not stop serving over it.
        .catch((err) => console.error("[chain] name index not created", err)),
    );
  await cache.chainTable;

  // Events are only ever added, so a warm instance keeps what it has read (and already
  // verified) and asks only for what is new. The overlap re-reads the last few rows, in
  // case one with a lower number was committed after a higher one had been seen.
  // ponytail: a row deleted by hand stays in warm instances until they restart, and two
  // links racing for the same head can both be stored (readers still agree: lowest id wins).
  const store = cache.chainStore ?? { events: [], ids: new Set(), last: 0 };
  cache.chainStore = store;
  const rows = await sql.query(
    `select seq, event from ${TABLE} where seq > $1 order by seq`,
    [store.last - 100],
  );
  for (const r of rows) {
    store.last = Math.max(store.last, Number(r.seq));
    if (store.ids.has(r.event.id)) continue;
    store.ids.add(r.event.id);
    store.events.push(r.event as Event);
  }

  const writes: Promise<unknown>[] = [];
  const res = await createServer({
    ...options(secret, writes),
    events: store.events,
    persist: (e) => {
      store.ids.add(e.id);
      writes.push(
        sql.query(
          `insert into ${TABLE} (id, event) values ($1, $2) on conflict (id) do nothing`,
          [e.id, JSON.stringify(e)],
        ),
      );
    },
  }).handle(req);
  try {
    await Promise.all(writes); // a failed write fails the request instead of answering "stored"; mail is waited for too
  } catch (err) {
    cache.chainStore = undefined; // what is in memory is no longer what is stored: read it again
    throw err;
  }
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
