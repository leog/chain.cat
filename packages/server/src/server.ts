// The home server: stores events, enforces the rules, and decides who may read what.
// `handle` takes a web-standard Request, so it runs under Next.js, Bun or plain Node.
import { timingSafeEqual } from "node:crypto";
import { unpackEventFromToken, validateEvent as validateToken } from "nostr-tools/nip98";
import { EMAIL, createBridge, type Mail } from "./bridge.ts";
import { DOMAIN, KIND, TUG_MAX, chains, contacts, fold, marked, names, valid, values, type Event } from "@chain/core";
import { OFFERS_EACH, OFFER_MAX, OFFER_MIN, createMarket, usable } from "./names.ts";

export type { Mail };

const MAX_BODY = 200_000;
const CLOCK_SLACK = 600; // seconds an event's date may be off from the server's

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
  /** The name whose holder runs this server. Setting it holds short and common names back for offers. */
  owner?: string;
}) {
  const all = o.events;
  const domain = o.domain ?? DOMAIN;
  const bridge = createBridge({ events: all, secret: o.secret, domain, send: o.send, publish });
  const market = createMarket(all, o.owner);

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
        if (!usable(name)) return "invalid: use up to 32 lowercase letters, digits, dots or dashes";
        return market.held(name) && market.grantee(name) !== me
          ? "restricted: that name is held back, make an offer for it"
          : undefined;
      }
      case KIND.CONTACT:
        return EMAIL.test(e.content) && e.content.length <= 254 ? undefined : "invalid: that is not an email address";
      case KIND.BACKUP:
        return /^ncryptsec1[a-z0-9]{50,400}$/.test(e.content) ? undefined : "invalid: not an encrypted key";
      case KIND.OFFER: {
        const name = values(e, "name")[0] ?? "";
        const amount = Number(values(e, "amount")[0]);
        if (market.status(name) !== "held") return "invalid: that name is not open to offers";
        if (!Number.isInteger(amount) || amount < OFFER_MIN || amount > OFFER_MAX)
          return `invalid: offer between ${OFFER_MIN} and ${OFFER_MAX} dollars`;
        if (!market.contact(me)) return "restricted: leave an email address first, so you can be reached";
        if (all.filter((x) => x.kind === KIND.OFFER && x.pubkey === me).length >= OFFERS_EACH)
          return "restricted: that is enough offers from one browser";
        return;
      }
      case KIND.GRANT: {
        const ok = usable(values(e, "name")[0] ?? "") && /^[0-9a-f]{64}$/.test(values(e, "p")[0] ?? "");
        if (me !== market.admin() || !ok) return "restricted: only the owner grants names";
        // A key holds one name for good, so this grant could never be claimed.
        return names(all).has(values(e, "p")[0]!) ? "invalid: that key already has an address" : undefined;
      }
      case KIND.DISMISS: {
        const known = all.some((x) => x.kind === KIND.OFFER && x.id === values(e, "e")[0]);
        return me === market.admin() && known ? undefined : "restricted: only the owner dismisses offers";
      }
      case KIND.TUG: {
        const to = values(e, "p")[0];
        if (!to || to === me) return "invalid: a tug needs one recipient";
        if (e.content.length > TUG_MAX) return `invalid: a tug is limited to ${TUG_MAX} characters`;
        if (!names(all).has(me)) return "restricted: set a name before tugging";
        if (contacts(all, me).has(to)) return "invalid: you are already in touch";
        if (all.some((k) => k.kind === KIND.TUG && k.pubkey === me && values(k, "p")[0] === to))
          return "restricted: you already tugged";
        return;
      }
      case KIND.ACCEPT: {
        const k = all.find((x) => x.kind === KIND.TUG && x.id === values(e, "e")[0]);
        return k && values(k, "p")[0] === me ? undefined : "invalid: no tug to accept";
      }
      case KIND.OPEN: {
        const c = fold([...all, e], e.id);
        if (!c) return "invalid: the hook must go to at least one participant";
        const known = contacts(all, me);
        return c.participants.some((p) => p !== me && !known.has(p)) ? "restricted: tug first" : undefined;
      }
      case KIND.LINK:
      case KIND.LOCK: {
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
    if (!trusted && !(Math.abs(e.created_at - Date.now() / 1000) <= CLOCK_SLACK)) return "invalid: check your clock";
    const refused = trusted ? undefined : check(e);
    if (refused) return refused;
    all.push(e);
    o.persist?.(e);
    bridge.onEvent(e);
  }

  /** What one person may read: their tugs, their chains, and the names of people in them. */
  function visible(me: string): Event[] {
    const mine = new Set(chains(all, me).map((c) => c.id));
    const out = all.filter((e) =>
      e.kind === KIND.TUG || e.kind === KIND.ACCEPT
        ? e.pubkey === me || values(e, "p")[0] === me
        : e.kind === KIND.OPEN
          ? mine.has(e.id)
          : e.kind === KIND.CONTACT
            ? e.pubkey === me
            : (e.kind === KIND.LINK || e.kind === KIND.LOCK) && mine.has(marked(e, "root") ?? ""),
    );
    const people = new Set([me, ...out.flatMap((e) => [e.pubkey, ...values(e, "p")])]);
    return [...all.filter((e) => e.kind === KIND.PROFILE && people.has(e.pubkey)), ...out];
  }

  /** An address to a pubkey. An outside email address gets a bridge key on first use. */
  function resolve(input: string): string | undefined {
    const a = input.trim().toLowerCase();
    return a.endsWith(`@${domain}`) || !a.includes("@") ? lookup(a) : EMAIL.test(a) ? bridge.person(a) : undefined;
  }

  /** Who holds `ada` or `ada@chain.cat`. Unlike resolve it never stores anything, so anyone may ask. */
  function lookup(input: string): string | undefined {
    const a = input.trim().toLowerCase();
    const local = a.endsWith(`@${domain}`) ? a.slice(0, -domain.length - 1) : a;
    return [...names(all)].find(([, name]) => name === local)?.[0];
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
          const pubkey = name.includes("@") ? undefined : lookup(name);
          return json({ names: pubkey ? { [name]: pubkey } : {} }, 200, { "access-control-allow-origin": "*" });
        }
        case "GET /api/names":
          // Public board for everyone; a key's own email and offers only to a request it signed.
          return json(market.view((url.searchParams.get("name") ?? "").toLowerCase(), (await whois(req)) ?? ""));
        case "GET /api/backup": {
          // ponytail: anyone who knows a name can fetch its encrypted key and guess passwords
          // offline, slowed only by scrypt. Send it by emailed link instead once mail is connected.
          const pubkey = lookup(url.searchParams.get("name") ?? "");
          const saved = all.findLast((e) => e.kind === KIND.BACKUP && e.pubkey === pubkey);
          return saved ? json({ backup: saved.content }) : fail(404, "no saved key for that address");
        }
        case "GET /api/owner": {
          // Everything the owner needs to answer offers and write to people: emails included.
          const me = await whois(req);
          if (!me || me !== market.admin()) return fail(403, "restricted: owner only");
          return json({
            offers: market.offers().map((e) => ({ ...e, email: market.contact(e.pubkey) })),
            people: [...names(all)]
              .filter(([, name]) => !name.includes("@"))
              .map(([pk, name]) => ({ name, email: market.contact(pk), news: market.news(pk) })),
          });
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
