// What the agent needs to be a person on a Chain home server: read its chains as itself,
// accept a tug, add a link, lock. Every write is an event signed with the agent's own key.
import {
  type Chain,
  type Event,
  KIND,
  accept,
  address,
  fold,
  getPublicKey,
  keyFromHex,
  link,
  lock,
  marked,
  names,
  token,
  values,
} from "@chain/core";

const HOME = process.env.CHAIN_URL ?? "https://chain.cat";

function key() {
  const hex = process.env.CHAIN_KEY ?? "";
  if (!/^[0-9a-f]{64}$/.test(hex)) throw new Error("CHAIN_KEY must hold the agent's secret key: 64 hex characters");
  return keyFromHex(hex);
}
export const me = () => getPublicKey(key());

async function call(method: "GET" | "POST", path: string, body?: unknown) {
  const url = HOME + path;
  const res = await fetch(url, {
    method,
    body: body ? JSON.stringify(body) : undefined,
    headers: method === "GET" ? { authorization: await token(key(), url, method) } : undefined,
  });
  const data = (await res.json().catch(() => ({}))) as { error?: string; events?: Event[] };
  if (!res.ok) throw new Error(data.error ?? `the home server answered ${res.status}`);
  return data;
}
const events = async () => (await call("GET", "/api/events")).events ?? [];
const publish = (e: Event) => call("POST", "/api/events", e);

/** `spent` is set when the agent has done its share for today and should not call the model. */
export type Turn = { chain: Chain; who(pk: string): string; spent: boolean };

// How many turns the agent takes in a day: for one person, and for everyone together.
const EACH = 20;
const ALL = 300;
// ponytail: counted from the agent's own links on the home server, so nothing is stored here
// and a turn that failed costs nothing. Keep a counter if reading every event gets slow.
export function spent(all: Event[], chain: Chain, me: string, now = Date.now() / 1000) {
  const taken = all.filter((e) => (e.kind === KIND.LINK || e.kind === KIND.LOCK) && e.pubkey === me && e.created_at > now - 86_400);
  const author = (id?: string) => all.find((e) => e.id === id)?.pubkey;
  const asking = chain.links.at(-1)?.pubkey;
  return taken.length >= ALL || taken.filter((e) => author(marked(e, "reply")) === asking).length >= EACH;
}

/** A chain as the home server shows it to the agent. Undefined if the agent is not in it. */
export async function read(id: string): Promise<Turn | undefined> {
  const all = await events();
  const chain = fold(all, id);
  const known = names(all);
  return chain && { chain, who: (pk) => address(known.get(pk) ?? pk.slice(0, 8)), spent: spent(all, chain, me()) };
}

/** The chain as the model reads it: the links since the agent last spoke, or all of them. */
export function brief({ chain, who }: Turn) {
  const mine = chain.links.findLastIndex((l) => l.pubkey === me());
  const unseen = chain.links.slice(mine + 1);
  return [
    `Chain: ${chain.title || "(untitled)"}`,
    `People: ${chain.participants.map((p) => (p === me() ? `${who(p)} (you)` : who(p))).join(", ")}`,
    `${who(unseen.at(-1)?.pubkey ?? "")} handed you the hook.`,
    mine < 0 ? "Links, oldest first:" : "Links since you last spoke:",
    ...unseen.map((l) => `${who(l.pubkey)}:\n${l.content.replace(/^/gm, "> ")}`),
  ].join("\n\n");
}

// ponytail: accepts every tug, because this agent reads only the chains people put it in.
// An agent with wider powers should decide here who may write to it.
export async function acceptTug(id: string) {
  const k = (await events()).find((e) => e.kind === KIND.TUG && e.id === id && values(e, "p")[0] === me());
  if (k) await publish(accept(key(), k));
}

// A session's address is the chain's id. Tools see it with eve's channel prefix, so take the id from the end.
async function mine(address?: string) {
  const id = /[0-9a-f]{64}$/.exec(address ?? "")?.[0];
  const turn = id ? await read(id) : undefined;
  if (!turn || turn.chain.locked || !turn.chain.hook.includes(me()))
    throw new Error("You do not hold the hook of this chain, so there is nothing to add.");
  return turn;
}

/** Add a link and hand the hook on: to the named addresses, or back to whoever passed it. */
export async function passHook(session: string | undefined, text: string, to: string[] = []) {
  const { chain, who } = await mine(session);
  const next = chain.participants.filter((p) => p !== me() && to.some((a) => address(a.trim().toLowerCase()) === who(p)));
  const back = chain.links.findLast((l) => l.pubkey !== me())?.pubkey;
  const hook = next.length ? next : back ? [back] : undefined;
  await publish(link(key(), chain, text, hook));
  return { handedTo: (hook ?? chain.participants.filter((p) => p !== me())).map(who) };
}

/** Lock the chain with a closing note. Nothing can be added after this. */
export async function lockChain(session: string | undefined, note: string) {
  const { chain } = await mine(session);
  await publish(lock(key(), chain, note));
  return { locked: chain.title || "(untitled)" };
}
