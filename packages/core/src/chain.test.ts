import assert from "node:assert/strict";
import test from "node:test";
import { generateSecretKey, getPublicKey } from "nostr-tools/pure";
import { TUG_MAX, accept, chains, lock, contacts, fold, tug, tugs, link, open, type Event } from "./chain.ts";

const person = () => {
  const sk = generateSecretKey();
  return { sk, pk: getPublicKey(sk) };
};
const [ana, leo, eve] = [person(), person(), person()];
// What an event looks like after a trip over the network, with one field changed.
const tamper = (e: Event, content: string): Event => ({ ...JSON.parse(JSON.stringify(e)), content });

test("a chain runs from open to lock, one turn at a time", () => {
  const events = [open(ana.sk, { title: "Pricing", to: [leo.pk], text: "Raise Pro to $29?" })];
  const id = events[0]!.id;
  const now = () => fold(events, id)!;
  assert.deepEqual(now().hook, [leo.pk]);

  events.push(link(ana.sk, now(), "One more thing")); // not Ana's turn
  assert.equal(now().links.length, 1);

  events.push(link(leo.sk, now(), "Yes"));
  assert.deepEqual(now().hook, [ana.pk]);

  events.push(lock(ana.sk, now(), "Shipping March 1"));
  assert.equal(now().locked, true);
  assert.deepEqual(now().hook, []);

  events.push(link(leo.sk, now(), "Wait")); // locked chains take no more links
  assert.deepEqual(
    now().links.map((e) => e.content),
    ["Raise Pro to $29?", "Yes", "Shipping March 1"],
  );
  assert.deepEqual(fold([...events].reverse(), id), now()); // arrival order does not matter
});

test("a tampered link is dropped, and so is everything built on it", () => {
  const root = open(ana.sk, { title: "Contract", to: [leo.pk], text: "v3 attached" });
  const first = link(leo.sk, fold([root], root.id)!, "Agreed");
  const second = link(ana.sk, fold([root, first], root.id)!, "Thanks");
  assert.equal(fold([root, first, second], root.id)!.links.length, 3);
  assert.equal(fold([root, tamper(first, "Refused"), second], root.id)!.links.length, 1);
});

test("two links at one position: one wins, the other is kept as a fork", () => {
  const root = open(ana.sk, { title: "Lunch", to: [leo.pk, eve.pk], text: "Where?" });
  const c = fold([root], root.id)!;
  const chain = fold([root, link(leo.sk, c, "Pizza"), link(eve.sk, c, "Sushi")], root.id)!;
  assert.equal(chain.links.length, 2);
  assert.equal(chain.forks.length, 1);
});

test("a stranger's chain does not exist until their tug is accepted", () => {
  assert.throws(() => tug(eve.sk, leo.pk, "x".repeat(TUG_MAX + 1)));
  const first = tug(eve.sk, leo.pk, "Eve from Acme, about your talk");
  const events = [
    first,
    tug(eve.sk, leo.pk, "Hello??"),
    open(eve.sk, { title: "Offer", to: [leo.pk], text: "Buy now" }),
  ];
  assert.equal(tugs(events, leo.pk).length, 1); // one tug per stranger
  assert.equal(chains(events, leo.pk).length, 0);

  events.push(accept(ana.sk, first)); // only the person tugged on can accept
  assert.equal(chains(events, leo.pk).length, 0);

  events.push(accept(leo.sk, first));
  assert.equal(tugs(events, leo.pk).length, 0);
  assert.equal(chains(events, leo.pk).length, 1);
  assert.ok(contacts(events, eve.pk).has(leo.pk));
});
