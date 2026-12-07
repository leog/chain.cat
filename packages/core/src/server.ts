// The home server: stores events, enforces the rules, and decides who may read what.
// `handle` takes a web-standard Request, so it runs under Next.js, Bun or plain Node.
import { timingSafeEqual } from "node:crypto";
import { unpackEventFromToken, validateEvent as validateToken } from "nostr-tools/nip98";
import { EMAIL, createBridge, type Mail } from "./bridge.ts";
import { DOMAIN, KIND, KNOCK_MAX, chains, contacts, fold, marked, names, valid, values, type Event } from "./chain.ts";

export type { Mail };

const NAME = /^[a-z0-9][a-z0-9._-]{0,31}$/;
const RESERVED = new Set(["chain", "reply", "admin", "postmaster", "abuse", "support", "hello", "noreply", "no-reply"]);
const MAX_BODY = 200_000;

export function createServer(o: {
  /** Every stored event, oldest first. The server appends to it. */
  events: Event[];
  /** Called once per new event, to write it somewhere durable. */
  persist?(e: Event): void;
  /** Derives email people's keys and reply addresses. Keep it secret and stable. */
  secret: string;
  send(mail: Mail): void | Promise<void>;
  domain?: string;
  /** Bearer token the mail provider's webhook must present. Inbound mail is off without it. */
  inboundToken?: string;
}) {
  const all = o.events;
  const domain = o.domain ?? DOMAIN;
  const bridge = createBridge({ events: all, secret: o.secret, domain, send: o.send, publish });

  /** Why an event may not be stored, or undefined if it may. */
  function check(e: Event): string | undefined {
    const me = e.pubkey;
    switch (e.kind) {
      case KIND.PROFILE: {
        const known = names(all);
        const name = names([e]).get(me);
        if (!name) return "invalid: a profile needs a name";
        if (known.has(me)) return "invalid: this key already has a name";
        if ([...known.values()].includes(name)) return "invalid: that name is taken";
        if (name.includes("@"))
          return EMAIL.test(name) && bridge.pubkey(name) === me ? undefined : "restricted: email names belong to the bridge";
        return NAME.test(name) && !RESERVED.has(name)
          ? undefined
          : "invalid: use up to 32 lowercase letters, digits, dots or dashes";
      }
      case KIND.KNOCK: {
        const to = values(e, "p")[0];
        if (!to || to === me) return "invalid: a knock needs one recipient";
        if (e.content.length > KNOCK_MAX) return `invalid: a knock is limited to ${KNOCK_MAX} characters`;
        if (!names(all).has(me)) return "restricted: set a name before knocking";
        if (contacts(all, me).has(to)) return "invalid: you are already in touch";
        if (all.some((k) => k.kind === KIND.KNOCK && k.pubkey === me && values(k, "p")[0] === to))
          return "restricted: you already knocked";
        return;
      }
      case KIND.ACCEPT: {
        const k = all.find((x) => x.kind === KIND.KNOCK && x.id === values(e, "e")[0]);
        return k && values(k, "p")[0] === me ? undefined : "invalid: no knock to accept";
      }
      case KIND.OPEN: {
        const c = fold([...all, e], e.id);
        if (!c) return "invalid: the ball must go to at least one participant";
        const known = contacts(all, me);
        return c.participants.some((p) => p !== me && !known.has(p)) ? "restricted: knock first" : undefined;
      }
      case KIND.LINK:
      case KIND.CLOSE: {
        // A link is stored only if it extends the stored head, so a chain never forks here.
        // Checking the stored head first matters: fold() alone would let a second link with
        // a lower id replace one that is already stored.
        const root = marked(e, "root") ?? "";
        return marked(e, "reply") === fold(all, root)?.head && fold([...all, e], root)?.head === e.id
          ? undefined
          : "restricted: it is not your turn, or the chain has moved on";
      }
      default:
        return "invalid: unsupported kind";
    }
  }

  /** Store an event. Returns why it was refused, if it was. */
  function publish(e: Event, trusted = false): string | undefined {
    if (!valid(e)) return "invalid: bad id or signature";
    if (all.some((x) => x.id === e.id)) return;
    const refused = trusted ? undefined : check(e);
    if (refused) return refused;
    all.push(e);
    o.persist?.(e);
    bridge.onEvent(e);
  }

  /** What one person may read: their knocks, their chains, and the names of people in them. */
  function visible(me: string): Event[] {
    const mine = new Set(chains(all, me).map((c) => c.id));
    const out = all.filter((e) =>
      e.kind === KIND.KNOCK || e.kind === KIND.ACCEPT
        ? e.pubkey === me || values(e, "p")[0] === me
        : e.kind === KIND.OPEN
          ? mine.has(e.id)
          : (e.kind === KIND.LINK || e.kind === KIND.CLOSE) && mine.has(marked(e, "root") ?? ""),
    );
    const people = new Set([me, ...out.flatMap((e) => [e.pubkey, ...values(e, "p")])]);
    return [...all.filter((e) => e.kind === KIND.PROFILE && people.has(e.pubkey)), ...out];
  }

  /** An address to a pubkey. An outside email address gets a bridge key on first use. */
  function resolve(input: string): string | undefined {
    const a = input.trim().toLowerCase();
    const local = a.endsWith(`@${domain}`) ? a.slice(0, -domain.length - 1) : a.includes("@") ? undefined : a;
    if (local !== undefined) return [...names(all)].find(([, name]) => name === local)?.[0];
    return EMAIL.test(a) ? bridge.person(a) : undefined;
  }

  async function whois(req: Request): Promise<string | undefined> {
    try {
      const proof = await unpackEventFromToken(req.headers.get("authorization") ?? "");
      await validateToken(proof, req.url, req.method);
      return proof.pubkey;
    } catch {}
  }

  const json = (body: unknown, status = 200, headers?: Record<string, string>) => Response.json(body, { status, headers });
  const fail = (status: number, error: string) => json({ error }, status);
  async function body(req: Request) {
    const text = await req.text();
    if (text.length > MAX_BODY) throw new Error("too large");
    return JSON.parse(text);
  }

  async function handle(req: Request): Promise<Response> {
    const url = new URL(req.url);
    try {
      switch (`${req.method} ${url.pathname}`) {
        case "POST /api/events": {
          const refused = publish(await body(req));
          return refused ? fail(refused.startsWith("restricted") ? 403 : 400, refused) : json({});
        }
        case "GET /api/events": {
          const me = await whois(req);
          return me ? json({ events: visible(me) }) : fail(401, "sign in");
        }
        case "GET /api/resolve": {
          if (!(await whois(req))) return fail(401, "sign in");
          const pubkey = resolve(url.searchParams.get("address") ?? "");
          return pubkey ? json({ pubkey }) : fail(404, "nobody at that address");
        }
        case "GET /api/nostr.json":
        case "GET /.well-known/nostr.json": {
          const name = (url.searchParams.get("name") ?? "").toLowerCase();
          const pubkey = name.includes("@") ? undefined : resolve(name);
          return json({ names: pubkey ? { [name]: pubkey } : {} }, 200, { "access-control-allow-origin": "*" });
        }
        case "POST /api/inbound": {
          const want = Buffer.from(`Bearer ${o.inboundToken}`);
          const got = Buffer.from(req.headers.get("authorization") ?? "");
          if (!o.inboundToken || got.length !== want.length || !timingSafeEqual(got, want)) return fail(404, "not found");
          const m = await body(req);
          const ok = ["from", "to", "subject", "text"].every((k) => typeof m?.[k] === "string");
          return ok ? json({ result: bridge.receive({ ...m, verified: m.verified === true }) }) : fail(400, "bad mail");
        }
      }
    } catch {
      return fail(400, "bad request");
    }
    return fail(404, "not found");
  }

  return { handle, publish, receive: bridge.receive };
}
