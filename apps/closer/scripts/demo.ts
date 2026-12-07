// The check for the whole loop: two people talk on a home server, hand the hook to the
// closer, and the chain must come back locked by it. Needs the agent running and joined.
//   CHAIN_URL=http://localhost:3100 bun scripts/demo.ts [agent name]
import { type Event, accept, chains, generateSecretKey, getPublicKey, link, open, profile, token, tug } from "@chain/core";

const home = process.env.CHAIN_URL ?? "http://localhost:3100";
const post = async (e: Event) => {
  const res = await fetch(`${home}/api/events`, { method: "POST", body: JSON.stringify(e) });
  if (!res.ok) throw new Error(`${res.status} ${((await res.json()) as { error?: string }).error}`);
};
const get = async (sk: Uint8Array, path: string) => {
  const url = home + path;
  return (await fetch(url, { headers: { authorization: await token(sk, url, "GET") } })).json() as Promise<any>;
};
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = async (what: string, done: () => Promise<boolean>, tries = 60) => {
  for (let i = 0; i < tries; i++, await wait(1000)) if (await done()) return;
  throw new Error(`gave up waiting: ${what}`);
};

const tag = Date.now().toString(36).slice(-4);
const [leo, ana] = [generateSecretKey(), generateSecretKey()];
await post(profile(leo, `leo${tag}`));
await post(profile(ana, `ana${tag}`));
const closer: string = (await get(leo, `/api/resolve?address=${process.argv[2] ?? "closer"}`)).pubkey;

const toCloser = tug(leo, closer, "Close chains for me?");
const toAna = tug(leo, getPublicKey(ana), "It's Leo");
await post(toCloser);
await post(toAna);
await post(accept(ana, toAna));
await until("the closer accepts the tug", async () =>
  (await get(leo, "/api/events")).events.some((e: Event) => e.kind === 3401 && e.pubkey === closer),
);

const first = open(leo, {
  title: "Pro pricing",
  to: [getPublicKey(ana), closer],
  hook: [getPublicKey(ana)],
  text: "Should we raise Pro to $29? Ana, can you check churn first?",
});
await post(first);
const state = async (sk: Uint8Array) =>
  chains((await get(sk, "/api/events")).events, getPublicKey(sk)).find((c) => c.id === first.id)!;
await post(link(ana, await state(ana), "Churn is 2.1% and flat. I am fine with $29. I can update the pricing page by Friday.", [getPublicKey(leo)]));
await post(link(leo, await state(leo), "Good. Let's do it from March 1. Closer, wrap this up.", [closer]));

await until("the closer locks the chain", async () => (await state(leo)).locked);
const last = (await state(leo)).links.at(-1)!;
if (last.pubkey !== closer) throw new Error("the chain was locked by someone else");
console.log(`locked by the closer:\n\n${last.content}`);
