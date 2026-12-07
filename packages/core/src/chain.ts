// Chain protocol v0: tugs, the hook, locking. Every event is a signed Nostr event (NIP-01).
import { decrypt, encrypt } from "nostr-tools/nip49";
import { getToken } from "nostr-tools/nip98";
import {
  finalizeEvent,
  generateSecretKey,
  getPublicKey,
  validateEvent,
  verifyEvent,
  type Event,
} from "nostr-tools/pure";

export type { Event };
export { generateSecretKey, getPublicKey };

export const DOMAIN = "chain.cat";
// 0 is the standard Nostr profile. The rest are unallocated in the NIPs kind table as of 2026-12-06.
export const KIND = {
  PROFILE: 0,
  TUG: 3400,
  ACCEPT: 3401,
  OPEN: 3410,
  LINK: 3411,
  LOCK: 3412,
  // Between a person and their home server, not part of a chain:
  OFFER: 3420,
  GRANT: 3421,
  DISMISS: 3422,
  CONTACT: 3430,
  BACKUP: 3431,
  CONFIRMED: 3432,
  STOPPED: 3433,
  ENDPOINT: 3440,
} as const;
export const TUG_MAX = 280;

export type Chain = {
  id: string; // id of the opening event
  title: string;
  participants: string[];
  links: Event[]; // in chain order, opening event first
  head: string; // the next link must point here
  hook: string[]; // who may add the next link; empty once locked
  locked: boolean;
  follows?: string; // the locked chain this one continues
  forks: Event[]; // valid links that lost the race for a position
};

export const values = (e: Event, name: string) =>
  e.tags.filter((t) => t[0] === name && t[1]).map((t) => t[1]!);
export const marked = (e: Event, marker: string) =>
  e.tags.find((t) => t[0] === "e" && t[3] === marker)?.[1];
const uniq = (xs: string[]) => [...new Set(xs)];
const isTug = (e: Event) => e.kind === KIND.TUG && e.content.length <= TUG_MAX;

/** Trust boundary: is this a well-formed event with a matching id and signature? */
export const valid = (e: Event) => validateEvent(e) && verifyEvent(e);
const clean = (events: Event[]) => [...new Map(events.filter(valid).map((e) => [e.id, e])).values()];

const sign = (sk: Uint8Array, kind: number, tags: string[][], content: string) =>
  finalizeEvent({ kind, tags, content, created_at: Math.floor(Date.now() / 1000) }, sk);
const position = (c: Chain) => [
  ["e", c.id, "", "root"],
  ["e", c.head, "", "reply"],
];

export const keyToHex = (sk: Uint8Array) => Array.from(sk, (b) => b.toString(16).padStart(2, "0")).join("");
export const keyFromHex = (hex: string) =>
  Uint8Array.from(hex.match(/../g) ?? [], (h) => Number.parseInt(h, 16));

/** An `Authorization` header value proving who is asking (NIP-98). */
export const token = (sk: Uint8Array, url: string, method: string) =>
  getToken(url, method, (e) => finalizeEvent(e, sk), true);

/** Claim a name. People are `name@chain.cat`; a name with an "@" is an email person. */
/** `agent` says the key belongs to a program, not a person. A tag, so a name keeps one spelling. */
export const profile = (sk: Uint8Array, name: string, agent = false) =>
  sign(sk, KIND.PROFILE, agent ? [["agent", "1"]] : [], JSON.stringify({ name }));

/** Leave an email address with the home server. It is never shown to other people. */
export const contact = (sk: Uint8Array, email: string, news = false) =>
  sign(sk, KIND.CONTACT, news ? [["news", "1"]] : [], email);

/** The home server's word that `pk` proved it reads `email`. Only the server's own key counts. */
export const confirmed = (sk: Uint8Array, pk: string, email: string) => sign(sk, KIND.CONFIRMED, [["p", pk]], email);

/** The home server's record that `email` asked for no more mail. Only the server's own key counts. */
export const stop = (sk: Uint8Array, email: string) => sign(sk, KIND.STOPPED, [], email);

/**
 * Where an agent wants to be told that it was tugged or that the hook reached it: an https
 * address the home server calls. Only a key whose profile says it is an agent may register one. The call is only a nudge, and proves nothing by itself.
 */
export const endpoint = (sk: Uint8Array, url: string) => sign(sk, KIND.ENDPOINT, [], url);

/** Leave a copy of the key with the home server, encrypted with a password it never sees (NIP-49). */
export const backup = (sk: Uint8Array, password: string) => sign(sk, KIND.BACKUP, [], encrypt(sk, password));
/** The key inside a backup. Throws if the password is wrong. */
export const restore = (encrypted: string, password: string): Uint8Array => decrypt(encrypted, password);

/** Offer whole dollars for a name the home server holds back. Not binding. */
export const offer = (sk: Uint8Array, name: string, amount: number) =>
  sign(sk, KIND.OFFER, [["name", name], ["amount", String(amount)]], "");

/** The server's owner lets one key claim a held-back name. */
export const grant = (sk: Uint8Array, name: string, to: string) =>
  sign(sk, KIND.GRANT, [["name", name], ["p", to]], "");

/** The server's owner removes an offer from the board. */
export const dismiss = (sk: Uint8Array, offerId: string) => sign(sk, KIND.DISMISS, [["e", offerId]], "");

export const address = (name: string) => (name.includes("@") ? name : `${name}@${DOMAIN}`);

/** pubkey → name, from the first profile each key published. */
export function names(events: Event[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const e of clean(events)) {
    if (e.kind !== KIND.PROFILE || out.has(e.pubkey)) continue;
    try {
      const name = JSON.parse(e.content)?.name;
      if (typeof name === "string" && name) out.set(e.pubkey, name);
    } catch {}
  }
  return out;
}

/** The keys that said, when they took their name, that a program writes for them. */
export function agents(events: Event[]): Set<string> {
  const seen = new Set<string>();
  const out = new Set<string>();
  for (const e of clean(events)) {
    if (e.kind !== KIND.PROFILE || seen.has(e.pubkey)) continue;
    seen.add(e.pubkey);
    if (e.tags.some((t) => t[0] === "agent")) out.add(e.pubkey);
  }
  return out;
}

/** A stranger's one short request to talk. */
export function tug(sk: Uint8Array, to: string, text: string) {
  if (text.length > TUG_MAX) throw new Error(`a tug is limited to ${TUG_MAX} characters`);
  return sign(sk, KIND.TUG, [["p", to]], text);
}

export const accept = (sk: Uint8Array, k: Event) =>
  sign(sk, KIND.ACCEPT, [["e", k.id], ["p", k.pubkey]], "");

/** Start a chain. The hook goes to everyone invited unless `hook` says otherwise. */
export const open = (
  sk: Uint8Array,
  o: { title: string; to: string[]; text: string; hook?: string[]; follows?: string },
) =>
  sign(
    sk,
    KIND.OPEN,
    [
      ["title", o.title],
      ...o.to.map((p) => ["p", p]),
      ...(o.hook ?? o.to).map((p) => ["hook", p]),
      ...(o.follows ? [["follows", o.follows]] : []),
    ],
    o.text,
  );

/** Add a link at the head. The hook goes to everyone else unless `hook` says otherwise. */
export function link(sk: Uint8Array, c: Chain, text: string, hook?: string[]) {
  const me = getPublicKey(sk);
  const next = hook ?? c.participants.filter((p) => p !== me);
  return sign(sk, KIND.LINK, [...position(c), ...next.map((p) => ["hook", p])], text);
}

export const lock = (sk: Uint8Array, c: Chain, text = "") => sign(sk, KIND.LOCK, position(c), text);

/**
 * Rebuild one chain from a pile of events, in any order. Order comes from each
 * link pointing at the one before it, never from timestamps. Returns undefined
 * if the opening event is missing or invalid.
 */
export function fold(events: Event[], id: string): Chain | undefined {
  const all = clean(events);
  const root = all.find((e) => e.id === id && e.kind === KIND.OPEN);
  if (!root) return;
  const participants = uniq([root.pubkey, ...values(root, "p")]);
  const allowed = (hook: string[]) => hook.length > 0 && hook.every((p) => participants.includes(p));
  const hook = uniq(values(root, "hook"));
  if (!allowed(hook)) return;

  const chain: Chain = {
    id,
    title: values(root, "title")[0] ?? "",
    participants,
    links: [root],
    head: id,
    hook,
    locked: false,
    follows: values(root, "follows")[0],
    forks: [],
  };
  const at = Map.groupBy(
    all.filter((e) => marked(e, "root") === id),
    (e) => marked(e, "reply"),
  );
  while (!chain.locked) {
    // ponytail: lowest id wins a fork, so a hook holder who signs twice can still swap
    // history from that point. Upgrade: a home relay that refuses a second link at a position.
    const [winner, ...lost] = (at.get(chain.head) ?? [])
      .filter(
        (e) =>
          chain.hook.includes(e.pubkey) &&
          (e.kind === KIND.LOCK || (e.kind === KIND.LINK && allowed(values(e, "hook")))),
      )
      .sort((a, b) => (a.id < b.id ? -1 : 1));
    if (!winner) break;
    chain.forks.push(...lost);
    chain.links.push(winner);
    chain.head = winner.id;
    chain.locked = winner.kind === KIND.LOCK;
    chain.hook = chain.locked ? [] : uniq(values(winner, "hook"));
  }
  return chain;
}

/** People `me` has agreed to talk with: one side tugged and the other accepted. */
export function contacts(events: Event[], me: string): Set<string> {
  const all = clean(events);
  const tugged = new Map(all.filter(isTug).map((k) => [k.id, k]));
  const out = new Set<string>();
  for (const a of all.filter((e) => e.kind === KIND.ACCEPT)) {
    const k = tugged.get(values(a, "e")[0] ?? "");
    if (!k || values(k, "p")[0] !== a.pubkey) continue; // only the person tugged on can accept
    if (k.pubkey === me) out.add(a.pubkey);
    if (a.pubkey === me) out.add(k.pubkey);
  }
  return out;
}

/** Tugs waiting on `me`: the earliest one from each stranger. */
export function tugs(events: Event[], me: string): Event[] {
  const known = contacts(events, me);
  const first = new Map<string, Event>();
  const byTime = (a: Event, b: Event) => a.created_at - b.created_at || (a.id < b.id ? -1 : 1);
  for (const k of clean(events).filter(isTug).sort(byTime)) {
    const forMe = values(k, "p")[0] === me && k.pubkey !== me;
    if (forMe && !known.has(k.pubkey) && !first.has(k.pubkey)) first.set(k.pubkey, k);
  }
  return [...first.values()];
}

/**
 * Chains `me` takes part in. A chain opened by a stranger does not exist for
 * `me` until `me` accepts their tug.
 */
export function chains(events: Event[], me: string): Chain[] {
  const known = contacts(events, me);
  // ponytail: every call rescans all events; index by chain once a mailbox gets large.
  return clean(events)
    .filter((e) => e.kind === KIND.OPEN && (e.pubkey === me || known.has(e.pubkey)))
    .map((e) => fold(events, e.id))
    .filter((c): c is Chain => !!c && c.participants.includes(me));
}
