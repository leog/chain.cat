import assert from "node:assert/strict";
import test from "node:test";
import {
  accept,
  chains,
  close,
  fold,
  generateSecretKey,
  getPublicKey,
  knock,
  knocks,
  link,
  open,
  profile,
  token,
  type Event,
} from "./chain.ts";
import { createServer, type Mail } from "./server.ts";

const ORIGIN = "http://chain.test";

function setup() {
  const outbox: Mail[] = [];
  const server = createServer({ events: [], secret: "test secret", send: (m) => void outbox.push(m) });
  const person = (name: string) => {
    const sk = generateSecretKey();
    assert.equal(server.publish(profile(sk, name)), undefined);
    return { sk, pk: getPublicKey(sk) };
  };
  const post = async (e: Event) =>
    (await server.handle(new Request(`${ORIGIN}/api/events`, { method: "POST", body: JSON.stringify(e) }))).status;
  const get = async (path: string, sk?: Uint8Array): Promise<Record<string, any>> => {
    const url = ORIGIN + path;
    const headers = sk ? { authorization: await token(sk, url, "GET") } : undefined;
    const res = await server.handle(new Request(url, { headers }));
    return { status: res.status, ...((await res.json()) as Record<string, any>) };
  };
  const mine = async (p: { sk: Uint8Array }): Promise<Event[]> => (await get("/api/events", p.sk)).events;
  return { server, outbox, person, post, get, mine };
}

test("the server enforces names, knocks, turns and privacy", async () => {
  const { person, post, get, mine } = setup();
  const [ana, leo, eve] = [person("ana"), person("leo"), person("eve")];

  assert.equal(await post(profile(generateSecretKey(), "ana")), 400); // name taken
  assert.equal(await post(profile(generateSecretKey(), "bob@example.com")), 403); // email names are the bridge's
  assert.equal((await get("/.well-known/nostr.json?name=leo")).names.leo, leo.pk);

  const hello = open(ana.sk, { title: "Pricing", to: [leo.pk], text: "Raise Pro to $29?" });
  assert.equal(await post(hello), 403); // strangers knock first
  const k = knock(ana.sk, leo.pk, "Ana from Acme");
  assert.equal(await post(k), 200);
  assert.equal(await post(knock(ana.sk, leo.pk, "Hello??")), 403); // one knock
  assert.equal(await post(accept(leo.sk, k)), 200);
  assert.equal(await post(hello), 200);

  assert.equal((await get("/api/events")).status, 401);
  assert.equal(chains(await mine(eve), eve.pk).length, 0); // not in the chain, sees nothing of it
  assert.ok(!(await mine(eve)).some((e) => e.id === hello.id));
  const c = chains(await mine(leo), leo.pk)[0]!;
  assert.equal(c.title, "Pricing");

  assert.equal(await post(link(ana.sk, c, "One more thing")), 403); // not Ana's turn
  assert.equal(await post(link(leo.sk, c, "Yes")), 200);
  assert.equal(await post(link(leo.sk, c, "Actually no")), 403); // a second link at one position
  assert.equal(chains(await mine(ana), ana.pk)[0]!.links.length, 2);
});

test("an email person gets mail on their turn and replies by email", async () => {
  const { server, outbox, person, post, get, mine } = setup();
  const leo = person("leo");
  const state = async () => chains(await mine(leo), leo.pk)[0]!;

  const { pubkey: ana } = await get("/api/resolve?address=Ana@Example.com", leo.sk);
  assert.equal(await post(knock(leo.sk, ana, "")), 200); // the bridge accepts for email people
  assert.equal(await post(open(leo.sk, { title: "Pricing", to: [ana], text: "Raise Pro to $29?" })), 200);

  const mail = outbox[0]!;
  assert.equal(mail.to, "ana@example.com");
  assert.equal(mail.from, "leo <leo@chain.cat>");
  assert.match(mail.text, /Raise Pro to \$29\?/);

  const reply = (from: string, text: string) => server.receive({ from, to: mail.replyTo!, subject: "Re: Pricing", text });
  assert.match(reply("mallory@evil.test", "Yes"), /^rejected/); // the address is tied to Ana
  assert.equal(reply("Ana <ana@example.com>", "Yes, do it\n\nOn Mon, leo wrote:\n> Raise Pro to $29?"), "linked");
  assert.equal((await state()).links[1]!.content, "Yes, do it");
  assert.deepEqual((await state()).ball, [leo.pk]);

  assert.match(reply("ana@example.com", "And another thing"), /^bounced/); // not her turn
  assert.match(outbox.at(-1)!.text, /not added/);

  assert.equal(await post(close(leo.sk, await state(), "Shipping March 1")), 200);
  assert.match(outbox.at(-1)!.text, /Shipping March 1[\s\S]*closed/);
  assert.equal(outbox.at(-1)!.replyTo, undefined);
});

test("a stranger's email is a knock, and the message appears once accepted", async () => {
  const { server, person, post, mine } = setup();
  const leo = person("leo");
  const mail = { from: "bob@example.com", to: "leo@chain.cat", subject: "Your talk", text: "Loved it. Coffee?" };

  assert.match(server.receive(mail), /^rejected/); // unverified senders are dropped
  assert.equal(server.receive({ ...mail, verified: true }), "knocked");
  assert.match(server.receive({ ...mail, verified: true }), /^ignored/);

  const [k] = knocks(await mine(leo), leo.pk);
  assert.equal(k!.content, "Your talk: Loved it. Coffee?");
  assert.equal(chains(await mine(leo), leo.pk).length, 0);

  assert.equal(await post(accept(leo.sk, k!)), 200);
  const c = chains(await mine(leo), leo.pk)[0]!;
  assert.equal(c.links[0]!.content, "Loved it. Coffee?");
  assert.equal(server.receive({ ...mail, subject: "Thursday?", text: "10am?", verified: true }), "opened");
  assert.ok(fold(await mine(leo), c.id));
});
