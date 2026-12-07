// Chain protocol v0: knocks, the ball, closing. Every event is a signed Nostr event (NIP-01).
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
export const KIND = { PROFILE: 0, KNOCK: 3400, ACCEPT: 3401, OPEN: 3410, LINK: 3411, CLOSE: 3412 } as const;
export const KNOCK_MAX = 280;

export type Chain = {
  id: string; // id of the opening event
  title: string;
  participants: string[];
  links: Event[]; // in chain order, opening event first
  head: string; // the next link must point here
  ball: string[]; // who may add the next link; empty once closed
  closed: boolean;
  follows?: string; // the closed chain this one continues
  forks: Event[]; // valid links that lost the race for a position
};

export const values = (e: Event, name: string) =>
  e.tags.filter((t) => t[0] === name && t[1]).map((t) => t[1]!);
export const marked = (e: Event, marker: string) =>
  e.tags.find((t) => t[0] === "e" && t[3] === marker)?.[1];
const uniq = (xs: string[]) => [...new Set(xs)];
const isKnock = (e: Event) => e.kind === KIND.KNOCK && e.content.length <= KNOCK_MAX;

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
export const profile = (sk: Uint8Array, name: string) =>
  sign(sk, KIND.PROFILE, [], JSON.stringify({ name }));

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

/** A stranger's one short request to talk. */
export function knock(sk: Uint8Array, to: string, text: string) {
  if (text.length > KNOCK_MAX) throw new Error(`a knock is limited to ${KNOCK_MAX} characters`);
  return sign(sk, KIND.KNOCK, [["p", to]], text);
}

export const accept = (sk: Uint8Array, k: Event) =>
  sign(sk, KIND.ACCEPT, [["e", k.id], ["p", k.pubkey]], "");

/** Start a chain. The ball goes to everyone invited unless `ball` says otherwise. */
export const open = (
  sk: Uint8Array,
  o: { title: string; to: string[]; text: string; ball?: string[]; follows?: string },
) =>
  sign(
    sk,
    KIND.OPEN,
    [
      ["title", o.title],
      ...o.to.map((p) => ["p", p]),
      ...(o.ball ?? o.to).map((p) => ["ball", p]),
      ...(o.follows ? [["follows", o.follows]] : []),
    ],
    o.text,
  );

/** Add a link at the head. The ball goes to everyone else unless `ball` says otherwise. */
export function link(sk: Uint8Array, c: Chain, text: string, ball?: string[]) {
  const me = getPublicKey(sk);
  const next = ball ?? c.participants.filter((p) => p !== me);
  return sign(sk, KIND.LINK, [...position(c), ...next.map((p) => ["ball", p])], text);
}

export const close = (sk: Uint8Array, c: Chain, text = "") => sign(sk, KIND.CLOSE, position(c), text);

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
  const allowed = (ball: string[]) => ball.length > 0 && ball.every((p) => participants.includes(p));
  const ball = uniq(values(root, "ball"));
  if (!allowed(ball)) return;

  const chain: Chain = {
    id,
    title: values(root, "title")[0] ?? "",
    participants,
    links: [root],
    head: id,
    ball,
    closed: false,
    follows: values(root, "follows")[0],
    forks: [],
  };
  const at = Map.groupBy(
    all.filter((e) => marked(e, "root") === id),
    (e) => marked(e, "reply"),
  );
  while (!chain.closed) {
    // ponytail: lowest id wins a fork, so a ball holder who signs twice can still swap
    // history from that point. Upgrade: a home relay that refuses a second link at a position.
    const [winner, ...lost] = (at.get(chain.head) ?? [])
      .filter(
        (e) =>
          chain.ball.includes(e.pubkey) &&
          (e.kind === KIND.CLOSE || (e.kind === KIND.LINK && allowed(values(e, "ball")))),
      )
      .sort((a, b) => (a.id < b.id ? -1 : 1));
    if (!winner) break;
    chain.forks.push(...lost);
    chain.links.push(winner);
    chain.head = winner.id;
    chain.closed = winner.kind === KIND.CLOSE;
    chain.ball = chain.closed ? [] : uniq(values(winner, "ball"));
  }
  return chain;
}

/** People `me` has agreed to talk with: one side knocked and the other accepted. */
export function contacts(events: Event[], me: string): Set<string> {
  const all = clean(events);
  const knocked = new Map(all.filter(isKnock).map((k) => [k.id, k]));
  const out = new Set<string>();
  for (const a of all.filter((e) => e.kind === KIND.ACCEPT)) {
    const k = knocked.get(values(a, "e")[0] ?? "");
    if (!k || values(k, "p")[0] !== a.pubkey) continue; // only the person knocked on can accept
    if (k.pubkey === me) out.add(a.pubkey);
    if (a.pubkey === me) out.add(k.pubkey);
  }
  return out;
}

/** Knocks waiting on `me`: the earliest one from each stranger. */
export function knocks(events: Event[], me: string): Event[] {
  const known = contacts(events, me);
  const first = new Map<string, Event>();
  const byTime = (a: Event, b: Event) => a.created_at - b.created_at || (a.id < b.id ? -1 : 1);
  for (const k of clean(events).filter(isKnock).sort(byTime)) {
    const forMe = values(k, "p")[0] === me && k.pubkey !== me;
    if (forMe && !known.has(k.pubkey) && !first.has(k.pubkey)) first.set(k.pubkey, k);
  }
  return [...first.values()];
}

/**
 * Chains `me` takes part in. A chain opened by a stranger does not exist for
 * `me` until `me` accepts their knock.
 */
export function chains(events: Event[], me: string): Chain[] {
  const known = contacts(events, me);
  // ponytail: every call rescans all events; index by chain once a mailbox gets large.
  return clean(events)
    .filter((e) => e.kind === KIND.OPEN && (e.pubkey === me || known.has(e.pubkey)))
    .map((e) => fold(events, e.id))
    .filter((c): c is Chain => !!c && c.participants.includes(me));
}
