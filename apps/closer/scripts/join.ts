// Gives the agent its address on the home server and tells the server where to nudge it.
//   CHAIN_KEY=<64 hex> bun scripts/join.ts <name> <https address of /eve/v1/chain/nudge>
import { endpoint, getPublicKey, keyFromHex, profile } from "@chain/core";

const [name, url] = process.argv.slice(2);
const home = process.env.CHAIN_URL ?? "https://chain.cat";
const sk = keyFromHex(process.env.CHAIN_KEY ?? "");
if (!name || !url || sk.length !== 32) throw new Error("usage: CHAIN_KEY=<64 hex> bun scripts/join.ts <name> <nudge address>");

for (const [what, e] of [["name", profile(sk, name, true)], ["address", endpoint(sk, url)]] as const) {
  const res = await fetch(`${home}/api/events`, { method: "POST", body: JSON.stringify(e) });
  console.log(what, res.status, res.ok ? "" : ((await res.json()) as { error?: string }).error);
}
console.log(`${name} is ${getPublicKey(sk)} on ${home}`);
