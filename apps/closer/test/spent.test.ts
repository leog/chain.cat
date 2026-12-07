import assert from "node:assert/strict";
import { test } from "node:test";
import { type Event, fold, generateSecretKey, getPublicKey, lock, open } from "@chain/core";
import { spent } from "../agent/lib/chain.ts";

test("the closer stops calling the model once one person has had their share", () => {
  const [leo, ana, bot] = [generateSecretKey(), generateSecretKey(), generateSecretKey()];
  const me = getPublicKey(bot);
  const all: Event[] = [];
  // Leo hands the closer a chain, and the closer locks it: one turn taken for Leo.
  let n = 0;
  const handed = (from: Uint8Array) => {
    const first = open(from, { title: `chain ${n++}`, to: [me], text: "close this" });
    all.push(first);
    return fold(all, first.id)!;
  };
  for (let i = 0; i < 20; i++) {
    const c = handed(leo);
    assert.equal(spent(all, c, me), false, `turn ${i + 1}`);
    all.push(lock(bot, c, "Decided: yes."));
  }
  assert.equal(spent(all, handed(leo), me), true); // the 21st in a day
  assert.equal(spent(all, handed(ana), me), false); // someone else is still served
  assert.equal(spent(all, handed(leo), me, Date.now() / 1000 + 90_000), false); // and Leo is tomorrow
});
