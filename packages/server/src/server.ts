// The home server: stores events, enforces the rules, and decides who may read what.
// `handle` takes a web-standard Request, so it runs under Next.js, Bun or plain Node.
import { createHmac, timingSafeEqual } from "node:crypto";
import { getPublicKey } from "nostr-tools/pure";
import { unpackEventFromToken, validateEvent as validateToken } from "nostr-tools/nip98";
import { EMAIL, createBridge, type Mail } from "./bridge.ts";
import { DOMAIN, KIND, TUG_MAX, agents, chains, confirmed, contacts, fold, stop, type Chain, marked, names, valid, values, type Event } from "@chain/core";
import { OFFERS_EACH, OFFER_MAX, OFFER_MIN, createMarket, usable } from "./names.ts";

export type { Mail };
/** Mail about an account. The same `once` with the same mail must go out only once. */
export type AccountMail = Mail & { once: string };

const MAX_BODY = 32_000; // one event as JSON: room for a long message, not for a flood
const INVITES_EACH = 5; // outside addresses one person may invite in a day
const MAILS_EACH = 30; // links one person may send out as email in a day
const SAVES_EACH = 20; // emails and saved keys one key may leave, so it cannot fill the store alone
const CLOCK_SLACK = 600; // seconds an event's date may be off from the server's

export function createServer(o: {
  /** Every stored event, oldest first. The server appends to it. */
  events: Event[];
  /** Called once per new event, to write it somewhere durable. */
  persist?(e: Event): void;
  /** Derives email people's keys and reply addresses. Keep it secret and stable. */
  secret: string;
  send(mail: Mail): void | Promise<void>;
  /**
   * Sends account mail: the link that confirms an email, and the link to sign in elsewhere.
   * With it, offers need a confirmed email, and the saved key of a person with a confirmed
   * email leaves only through a link mailed to them. Without it nothing is confirmed.
   */
  mail?(mail: AccountMail): void;
  /**
   * Tells an agent that it was tugged, or that the hook of a chain reached it, by calling the
   * address it registered. Best effort: the agent reads the chain itself before it acts.
   */
  call?(url: string, body: { chain: string } | { tug: string }): void;
  /** Development only: lets an agent register an address on this machine. */
  dev?: boolean;
  domain?: string;
  /** Bearer token the mail provider's webhook must present. Inbound mail is off without it. */
  inboundToken?: string;
  /** The name whose holder runs this server. Setting it holds short and common names back for offers. */
  owner?: string;
}) {
  const all = o.events;
  const domain = o.domain ?? DOMAIN;
  const hmac = (s: string) => createHmac("sha256", o.secret).update(s).digest();
  const notary = new Uint8Array(hmac("key:server")); // signs "this email was confirmed"
  const market = createMarket(all, o.owner, getPublicKey(notary));
  const system = `Chain <chain@${domain}>`;
  const [HOUR, DAY, NEVER] = [3600, 86400, 4102444800]; // seconds; NEVER is the year 2100

  /** An outside address that asked for no more mail gets none, from anyone, and cannot be invited. */
  const stopped = (email: string) =>
    all.some((e) => e.kind === KIND.STOPPED && e.pubkey === getPublicKey(notary) && e.content === email.toLowerCase());
  const footer = (email: string) =>
    `\n\n--\nStop all mail from Chain to this address: https://${domain}/?stop=${seal(`stop:${email.toLowerCase()}`, NEVER)}.${encodeURIComponent(email.toLowerCase())}`;
  const replies = Boolean(o.inboundToken);
  const bridge = createBridge({ events: all, secret: o.secret, domain, send: o.send, publish, stopped, footer, replies });
  const outside = (pk: string) => names(all).get(pk)?.includes("@") ?? false;
  /** How many of this person's recent events went out as email: invitations, or links in chains with outside people. */
  function mailed(me: string, kind: "invites" | "links") {
    const since = Date.now() / 1000 - DAY;
    const reaches = (c?: Chain) => Boolean(c?.participants.some(outside));
    return all.filter(
      (x) =>
        x.pubkey === me &&
        x.created_at > since &&
        (kind === "invites"
          ? x.kind === KIND.TUG && outside(values(x, "p")[0] ?? "")
          : x.kind === KIND.OPEN
            ? reaches(fold(all, x.id))
            : (x.kind === KIND.LINK || x.kind === KIND.LOCK) && reaches(fold(all, marked(x, "root") ?? ""))),
    ).length;
  }

  // Link tokens. `until` is the same for a whole span, so asking twice in one span writes the
  // same mail and the provider sends it once. A token lives between one and two spans.
  const until = (span: number) => (Math.floor(Date.now() / 1000 / span) + 2) * span;
  const seal = (what: string, exp: number) => `${exp}.${hmac(`${what}:${exp}`).toString("hex").slice(0, 32)}`;
  function sealed(what: string, token: string) {
    const exp = Number(token.split(".")[0]);
    const [got, want] = [Buffer.from(token), Buffer.from(seal(what, exp))];
    return exp > Date.now() / 1000 && got.length === want.length && timingSafeEqual(got, want);
  }
  // Links go to the real site, never to whatever host a request claimed, except on a dev machine.
  const site = (url: URL) => (url.hostname === "localhost" ? url.origin : `https://${domain}`);

  /**
   * A tug to an outside address reaches it as one plain email from Chain, carrying nothing the
   * sender wrote. Only if its owner allows it do that person's chains arrive as email.
   */
  function invite(e: Event, at: string) {
    const who = names(all);
    const email = who.get(values(e, "p")[0] ?? "");
    if (!email?.includes("@")) return;
    const from = `${who.get(e.pubkey)}@${domain}`;
    void Promise.resolve(
      o.send({
        from: system,
        to: email,
        subject: `${from} would like to write to you`,
        text: `${from} would like to write to you through Chain (${domain}), a way to talk that sits between email and chat.\n\nNothing they write reaches you unless you allow it:\n${at}/?allow=${seal(`allow:${e.id}`, until(30 * DAY))}.${e.id}\n\nIf you allow it, their messages arrive as email${replies ? " and you answer by replying." : ". Answering by email is not connected yet."}${footer(email)}`,
        once: `invite/${e.id}`,
      }),
    ).catch((err) => console.error("[chain] email failed", err));
  }

  /** Mail the link that proves a person reads the address they left. One per address per day. */
  function askToConfirm(e: Event, at: string) {
    if (!o.mail || market.confirmed(e.pubkey) || stopped(e.content)) return;
    const exp = until(DAY);
    o.mail({
      from: system,
      to: e.content,
      subject: "Confirm your email for Chain",
      text: `Someone, hopefully you, gave this address to Chain (${domain}).\n\nConfirm it is yours:\n${at}/?confirm=${e.pubkey}.${seal(`confirm:${e.pubkey}:${e.content}`, exp)}\n\nThe link works for a day. If this was not you, ignore this email and nothing happens.${footer(e.content)}`,
      once: `confirm/${hmac(`once:${e.content.toLowerCase()}`).toString("hex").slice(0, 32)}/${exp}`,
    });
  }

  /** The address an agent last registered, if any. An empty one switches it off. */
  const endpointOf = (pk: string) => all.findLast((e) => e.kind === KIND.ENDPOINT && e.pubkey === pk)?.content || undefined;
  // ponytail: anyone with a name can make this server POST a small fixed body to a public
  // https address, at the pace of their own writes. Require the owner's approval per agent
  // if that is ever abused.
  function callable(s: string) {
    try {
      const u = new URL(s);
      if (s.length > 300 || u.username || u.password) return false;
      if (o.dev && u.protocol === "http:" && u.hostname === "localhost") return true;
      return u.protocol === "https:" && /^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(u.hostname) && !/^[\d.]+$/.test(u.hostname);
    } catch {
      return false;
    }
  }
  /** After an event is stored: nudge the agents it concerns. */
  function nudge(e: Event) {
    if (!o.call) return;
    if (e.kind === KIND.TUG) {
      const url = endpointOf(values(e, "p")[0] ?? "");
      if (url) o.call(url, { tug: e.id });
    } else if (e.kind === KIND.OPEN || e.kind === KIND.LINK) {
      const c = fold(all, e.kind === KIND.OPEN ? e.id : (marked(e, "root") ?? ""));
      for (const p of c?.hook ?? []) {
        const url = p === e.pubkey ? undefined : endpointOf(p);
        if (url && c) o.call(url, { chain: c.id });
      }
    }
  }

  /** Why an event may not be stored, or undefined if it may. */
  function check(e: Event): string | undefined {
    const me = e.pubkey;
    switch (e.kind) {
      case KIND.PROFILE: {
        const known = names(all);
        const name = names([e]).get(me);
        if (!name) return "invalid: a profile needs a name";
        // One spelling per name, so storage can refuse a second claim by comparing text.
        if (e.content !== JSON.stringify({ name })) return "invalid: a profile holds a name and nothing else";
        if (known.has(me)) return "invalid: this key already has a name";
        if ([...known.values()].includes(name)) return "invalid: that name is taken";
        if (name.includes("@"))
          return EMAIL.test(name) && bridge.pubkey(name) === me ? undefined : "restricted: email names belong to the bridge";
        if (!usable(name)) return "invalid: use up to 32 lowercase letters, digits, dots or dashes";
        return market.held(name) && market.grantee(name) !== me
          ? "restricted: that name is held back, make an offer for it"
          : undefined;
      }
      case KIND.ENDPOINT:
        // Whatever this server wakes up by itself is labelled as a program wherever its name shows.
        if (!agents(all).has(me)) return "restricted: only an address that says it is an agent can be called";
        if (all.filter((x) => x.kind === e.kind && x.pubkey === me).length >= SAVES_EACH)
          return "restricted: that is enough changes from one key";
        return e.content === "" || callable(e.content) ? undefined : "invalid: an agent's address must be a public https address";
      case KIND.CONTACT:
      case KIND.BACKUP: {
        if (all.filter((x) => x.kind === e.kind && x.pubkey === me).length >= SAVES_EACH)
          return "restricted: that is enough changes from one key";
        if (e.kind === KIND.BACKUP)
          return /^ncryptsec1[a-z0-9]{50,400}$/.test(e.content) ? undefined : "invalid: not an encrypted key";
        return EMAIL.test(e.content) && e.content.length <= 254 ? undefined : "invalid: that is not an email address";
      }
      case KIND.OFFER: {
        const name = values(e, "name")[0] ?? "";
        const amount = Number(values(e, "amount")[0]);
        if (market.status(name) !== "held") return "invalid: that name is not open to offers";
        if (!Number.isInteger(amount) || amount < OFFER_MIN || amount > OFFER_MAX)
          return `invalid: offer between ${OFFER_MIN} and ${OFFER_MAX} dollars`;
        if (!market.contact(me)) return "restricted: leave an email address first, so you can be reached";
        if (o.mail && !market.confirmed(me)) return "restricted: confirm your email first, we sent you a link";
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
        if (!outside(to)) return;
        // A tug to an outside address becomes an email from this server, so it is rationed.
        if (stopped(names(all).get(to)!)) return "restricted: that address takes no mail from Chain";
        if (o.mail && !market.confirmed(me)) return "restricted: confirm your own email before inviting outside addresses";
        return mailed(me, "invites") >= INVITES_EACH ? "restricted: that is enough invitations for one day" : undefined;
      }
      case KIND.ACCEPT: {
        const k = all.find((x) => x.kind === KIND.TUG && x.id === values(e, "e")[0]);
        return k && values(k, "p")[0] === me ? undefined : "invalid: no tug to accept";
      }
      case KIND.OPEN: {
        if (!names(all).has(me)) return "restricted: set a name before opening a chain";
        const c = fold([...all, e], e.id);
        if (!c) return "invalid: the hook must go to at least one participant";
        const known = contacts(all, me);
        if (c.participants.some((p) => p !== me && !known.has(p))) return "restricted: tug first";
        // Mail to a stopped address is never sent, so say so instead of opening a chain nobody reads.
        if (c.participants.some((p) => outside(p) && stopped(names(all).get(p) ?? "")))
          return "restricted: that address asked for no more mail from Chain";
        return c.participants.some(outside) && mailed(me, "links") >= MAILS_EACH
          ? "restricted: that is enough email for one day"
          : undefined;
      }
      case KIND.LINK:
      case KIND.LOCK: {
        // A link is stored only if it extends the stored head, so a chain never forks here.
        // Checking the stored head first matters: fold() alone would let a second link with
        // a lower id replace one that is already stored.
        const root = marked(e, "root") ?? "";
        const c = fold(all, root);
        if (!c || marked(e, "reply") !== c.head || fold([...all, e], root)?.head !== e.id)
          return "restricted: it is not your turn, or the chain has moved on";
        return c.participants.some(outside) && mailed(me, "links") >= MAILS_EACH
          ? "restricted: that is enough email for one day"
          : undefined;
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
    nudge(e);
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
            : e.kind === KIND.CONFIRMED
              ? values(e, "p")[0] === me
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
          // Only the signed fields are kept: anything else in the JSON would be stored unverified.
          const { id, pubkey, created_at, kind, tags, content, sig } = (await body(req)) ?? {};
          const e = { id, pubkey, created_at, kind, tags, content, sig } as Event;
          const refused = publish(e);
          if (refused) return fail(refused.startsWith("restricted") ? 403 : 400, refused);
          if (e.kind === KIND.CONTACT) askToConfirm(e, site(url));
          if (e.kind === KIND.TUG) invite(e, site(url));
          return json({});
        }
        case "GET /api/events": {
          const me = await whois(req);
          return me ? json({ events: visible(me), mail: Boolean(o.mail) }) : fail(401, "sign in");
        }
        case "POST /api/confirm": {
          // A POST from the page the link opens, so a mail scanner that only fetches links confirms nothing.
          const [pk = "", ...rest] = String((await body(req))?.token).split(".");
          const email = market.contact(pk);
          if (!email || !sealed(`confirm:${pk}:${email}`, rest.join(".")))
            return fail(400, "invalid: that link has expired or been replaced, ask for a new one");
          if (!market.confirmed(pk)) publish(confirmed(notary, pk, email), true);
          return json({ email });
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
        case "POST /api/allow": {
          // The link in an invitation: the owner of an outside address lets one person write to them.
          const [exp, mac, id = ""] = String((await body(req))?.token).split(".");
          const k = all.find((e) => e.kind === KIND.TUG && e.id === id);
          if (!k || !sealed(`allow:${id}`, `${exp}.${mac}`)) return fail(400, "invalid: that link has expired");
          bridge.allow(k);
          return json({ from: names(all).get(k.pubkey) });
        }
        case "POST /api/stop": {
          // The link at the foot of every mail to an outside address.
          const [exp, mac, ...rest] = String((await body(req))?.token).split(".");
          const email = rest.join(".").toLowerCase();
          if (!sealed(`stop:${email}`, `${exp}.${mac}`)) return fail(400, "invalid: that link is not valid");
          if (!stopped(email)) publish(stop(notary, email), true);
          return json({ email });
        }
        case "GET /api/backup": {
          // ponytail: without a confirmed email, anyone who knows a name can fetch its encrypted
          // key and guess passwords offline, slowed only by scrypt. Require an email to close it.
          const pubkey = lookup(url.searchParams.get("name") ?? "");
          const saved = all.findLast((e) => e.kind === KIND.BACKUP && e.pubkey === pubkey);
          if (!pubkey || !saved) return fail(404, "no saved key for that address");
          if (!o.mail || !market.confirmed(pubkey)) return json({ backup: saved.content });

          // A confirmed email closes that: the key leaves only through a link mailed to it.
          // The link can be used until it expires; what it opens still needs the password.
          const t = url.searchParams.get("t");
          if (t)
            return sealed(`signin:${pubkey}`, t)
              ? json({ backup: saved.content })
              : fail(403, "restricted: that link has expired, ask for a new one");
          const exp = until(HOUR);
          const link = `${site(url)}/?${new URLSearchParams({ join: "in", name: names(all).get(pubkey)!, t: seal(`signin:${pubkey}`, exp) })}`;
          o.mail({
            from: system,
            to: market.contact(pubkey)!,
            subject: "Your sign-in link for Chain",
            text: `Open this on the device you want to sign in on, then enter your password:\n${link}\n\nThe link works for about an hour. If you did not ask for it, ignore this email: without your password it opens nothing.`,
            once: `signin/${pubkey}/${exp}`,
          });
          return json({ sent: true }, 202);
        }
        case "GET /api/owner": {
          // Everything the owner needs to answer offers and write to people: emails included.
          const me = await whois(req);
          if (!me || me !== market.admin()) return fail(403, "restricted: owner only");
          return json({
            offers: market.offers().map((e) => ({ ...e, email: market.contact(e.pubkey) })),
            people: [...names(all)]
              .filter(([, name]) => !name.includes("@"))
              .map(([pk, name]) => ({ name, email: market.contact(pk), confirmed: market.confirmed(pk), news: market.news(pk) })),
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
