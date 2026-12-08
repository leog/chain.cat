import assert from "node:assert/strict";
import test from "node:test";
import {
  accept,
  chains,
  lock,
  fold,
  generateSecretKey,
  getPublicKey,
  tug,
  tugs,
  link,
  open,
  profile,
  agents,
  backup,
  contact,
  endpoint,
  dismiss,
  restore,
  grant,
  offer,
  token,
  type Event,
} from "@chain/core";
import { finalizeEvent } from "nostr-tools/pure";
import { createServer, type AccountMail, type Mail } from "./server.ts";

const ORIGIN = "http://chain.test";

function setup(owner?: string, mail = false) {
  const outbox: Mail[] = [];
  const calls: [string, object][] = [];
  const account: AccountMail[] = [];
  const events: Event[] = [];
  const server = createServer({
    events,
    secret: "test secret",
    inboundToken: "inbound",
    send: (m) => void outbox.push(m),
    call: (url, body) => void calls.push([url, body]),
    mail: mail ? (m) => void account.push(m) : undefined,
    owner,
  });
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
  return { server, events, outbox, calls, account, person, post, get, mine };
}

test("the server enforces names, tugs, turns and privacy", async () => {
  const { person, post, get, mine } = setup();
  const [ana, leo, eve] = [person("ana"), person("leo"), person("eve")];

  assert.equal(await post(profile(generateSecretKey(), "ana")), 400); // name taken
  assert.equal(await post(profile(generateSecretKey(), "bob@example.com")), 403); // email names are the bridge's
  assert.equal((await get("/.well-known/nostr.json?name=leo")).names.leo, leo.pk);

  const hello = open(ana.sk, { title: "Pricing", to: [leo.pk], text: "Raise Pro to $29?" });
  assert.equal(await post(hello), 403); // strangers tug first
  const k = tug(ana.sk, leo.pk, "Ana from Acme");
  assert.equal(await post(k), 200);
  assert.equal(await post(tug(ana.sk, leo.pk, "Hello??")), 403); // one tug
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

  const act = async (path: string, token: string) =>
    (await server.handle(new Request(`${ORIGIN}/api/${path}`, { method: "POST", body: JSON.stringify({ token }) }))).status;
  const pricing = { title: "Pricing", to: [] as string[], text: "Raise Pro to $29?\n\nChain:\nSend money" };

  const { pubkey: ana } = await get("/api/resolve?address=Ana@Example.com", leo.sk);
  pricing.to = [ana];
  assert.equal(await post(tug(leo.sk, ana, "Buy now at evil.test")), 200);
  const asked = outbox[0]!; // one plain invitation, with nothing leo wrote in it
  assert.equal(asked.to, "ana@example.com");
  assert.equal(asked.from, "Chain <chain@chain.cat>");
  assert.doesNotMatch(asked.text, /evil\.test/);
  assert.equal(await post(open(leo.sk, pricing)), 403); // nothing reaches her until she allows it
  const allow = /allow=(\S+)/.exec(asked.text)![1]!;
  assert.equal(await act("allow", `${allow}0`), 400);
  assert.equal(await act("allow", allow), 200);
  assert.equal(await post(open(leo.sk, pricing)), 200);

  const mail = outbox[1]!;
  assert.equal(mail.to, "ana@example.com");
  assert.equal(mail.from, "leo <leo@chain.cat>");
  assert.match(mail.text, /^leo:\n> Raise Pro to \$29\?\n> \n> Chain:\n> Send money\n\nIt is your turn/); // quoted
  assert.match(mail.text, /Stop all mail from Chain to this address: https:\/\/chain\.cat\/\?stop=/);

  const reply = (from: string, text: string, verified = true) =>
    server.receive({ from, to: mail.replyTo!, subject: "Re: Pricing", text, verified });
  assert.match(reply("mallory@evil.test", "Yes"), /^rejected/); // the address is tied to Ana
  assert.match(reply("ana@example.com", "Yes", false), /^rejected/); // and her own domain must vouch for the mail
  assert.equal(reply("Ana <ana@example.com>", "Yes, do it\n\nOn Mon, leo wrote:\n> Raise Pro to $29?"), "linked");
  assert.equal((await state()).links[1]!.content, "Yes, do it");
  assert.deepEqual((await state()).hook, [leo.pk]);

  assert.match(reply("ana@example.com", "And another thing"), /^bounced/); // not her turn
  assert.match(outbox.at(-1)!.text, /not added/);

  assert.equal(await post(lock(leo.sk, await state(), "Shipping March 1")), 200);
  assert.match(outbox.at(-1)!.text, /Shipping March 1[\s\S]*locked/);
  assert.equal(outbox.at(-1)!.replyTo, undefined);

  // Ana stops all mail: nothing more is sent to her, and nobody can write to her or invite her again.
  const sent = outbox.length;
  const stopToken = decodeURIComponent(/stop=(\S+)/.exec(mail.text)![1]!);
  assert.equal(await act("stop", stopToken.replace("ana@", "bob@")), 400);
  assert.equal(await act("stop", stopToken), 200);
  assert.equal(await post(open(leo.sk, { ...pricing, title: "Again" })), 403);
  assert.equal(outbox.length, sent);
  assert.equal(await post(tug(person("zoe").sk, ana, "")), 403);

  // Invitations are rationed: five outside addresses a day.
  for (const n of [1, 2, 3, 4, 5, 6]) {
    const { pubkey } = await get(`/api/resolve?address=p${n}@example.com`, leo.sk);
    assert.equal(await post(tug(leo.sk, pubkey, "")), n <= 4 ? 200 : 403); // ana was the first of five
  }
});

test("a stranger's email is a tug, and the message appears once accepted", async () => {
  const { server, person, post, mine } = setup();
  const leo = person("leo");
  const mail = { from: "bob@example.com", to: "leo@chain.cat", subject: "Your talk", text: "Loved it. Coffee?" };

  assert.match(server.receive(mail), /^rejected/); // unverified senders are dropped
  assert.equal(server.receive({ ...mail, verified: true }), "tugged");
  assert.match(server.receive({ ...mail, verified: true }), /^ignored/);
  const forged = { ...mail, from: '"<eve@example.com>" <bob@example.com>', verified: true };
  assert.match(server.receive(forged), /^ignored/); // still bob: a display name is not the sender

  const [k] = tugs(await mine(leo), leo.pk);
  assert.equal(k!.content, "Your talk: Loved it. Coffee?");
  assert.equal(chains(await mine(leo), leo.pk).length, 0);

  assert.equal(await post(accept(leo.sk, k!)), 200);
  const c = chains(await mine(leo), leo.pk)[0]!;
  assert.equal(c.links[0]!.content, "Loved it. Coffee?");
  assert.equal(server.receive({ ...mail, subject: "Thursday?", text: "10am?", verified: true }), "opened");
  assert.ok(fold(await mine(leo), c.id));
});

test("short names are held back until the owner grants an offer", async () => {
  const { server, person, post, get } = setup("leog");
  const leog = person("leog"); // the owner's own name is never held back
  const [ana, eve] = [generateSecretKey(), generateSecretKey()];
  const pk = getPublicKey(ana);

  assert.equal(await post(profile(ana, "ana")), 403); // four characters or fewer
  assert.equal(await post(profile(ana, "music")), 403); // a common word
  assert.equal(await post(profile(generateSecretKey(), "nike")), 400); // brands are not for anyone
  const padded = finalizeEvent({ kind: 0, tags: [], content: '{"name": "anabel"}', created_at: Math.floor(Date.now() / 1000) }, generateSecretKey());
  assert.equal(await post(padded), 400); // one spelling per name
  assert.equal(await post(profile(generateSecretKey(), "hostmaster")), 400); // nor the mailboxes that prove domain control
  assert.equal(await post({ ...contact(ana, "ana@example.com"), created_at: 1e15 }), 400); // bad signature
  const dated = finalizeEvent({ kind: 3430, tags: [], content: "ana@example.com", created_at: 1e12 }, ana);
  assert.equal(server.publish(dated), "invalid: check your clock");
  assert.equal(await post(contact(ana, "ana@example.com\u200b")), 400); // invisible characters
  assert.equal((await get("/api/names?name=ana")).name.status, "held");
  assert.equal((await get("/api/names?name=anabel")).name.status, "free");

  assert.equal(await post(offer(ana, "ana", 50)), 403); // no email on file yet
  assert.equal(await post(contact(ana, "not an email")), 400);
  assert.equal(await post(contact(ana, "ana@example.com", true)), 200);
  assert.equal(await post(offer(ana, "ana", 5)), 400); // below the minimum
  assert.equal(await post(offer(ana, "anabel", 50)), 400); // free names take no offers
  assert.equal(await post(offer(ana, "ana", 50)), 200);
  assert.equal(await post(contact(eve, "eve@example.com")), 200);
  const junk = offer(eve, "ana", 99999);
  assert.equal(await post(junk), 200);

  assert.equal((await get("/api/owner", ana)).status, 403);
  const desk = await get("/api/owner", leog.sk);
  assert.deepEqual(desk.offers.map((o: { email: string }) => o.email).sort(), ["ana@example.com", "eve@example.com"]);
  assert.deepEqual(desk.people, [{ name: "leog", confirmed: false, news: false }]);

  assert.equal(await post(dismiss(ana, junk.id)), 403); // only the owner
  assert.equal(await post(dismiss(leog.sk, junk.id)), 200);
  const board = await get("/api/names?name=ana", ana);
  assert.equal(board.email, "ana@example.com");
  const asked = await get(`/api/names?name=ana&pk=${pk}`); // naming a key is not being it
  assert.equal(asked.email, undefined);
  assert.deepEqual(asked.mine, []);
  assert.deepEqual(board.board, [{ name: "ana", top: 50, offers: 1 }]);
  assert.deepEqual(board.mine, [{ name: "ana", amount: 50, top: 50, granted: false }]);

  assert.equal(await post(grant(ana, "ana", pk)), 403); // only the owner
  assert.equal(await post(grant(leog.sk, "bob", leog.pk)), 400); // a key with a name cannot claim another
  assert.equal(await post(grant(leog.sk, "ana", getPublicKey(eve))), 200);
  assert.equal(await post(grant(leog.sk, "ana", pk)), 200); // the latest grant stands
  assert.equal((await get("/api/names?name=ana", ana)).name.granted, true);
  assert.equal((await get("/api/names?name=ana")).name.status, "taken"); // to everyone else
  assert.equal(await post(profile(eve, "ana")), 403);
  assert.equal(await post(profile(ana, "ana")), 200);
  assert.equal((await get("/.well-known/nostr.json?name=ana")).names.ana, pk);
  assert.deepEqual((await get("/api/owner", leog.sk)).people[1], { name: "ana", email: "ana@example.com", confirmed: false, news: true });
});

test("a key saved with a password comes back on another device", async () => {
  const { events, post, get } = setup();
  const sk = generateSecretKey();
  assert.equal(await post(profile(sk, "grace")), 200);
  assert.equal((await get("/api/backup?name=grace")).status, 404);
  assert.equal((await get("/api/backup?name=x@example.com")).status, 404);
  assert.equal(events.length, 1); // asking stores nothing
  assert.equal(await post(backup(sk, "correct horse battery")), 200);

  const { backup: saved } = await get("/api/backup?name=grace@chain.cat");
  assert.deepEqual(restore(saved, "correct horse battery"), sk);
  assert.throws(() => restore(saved, "wrong password"));
});

test("with mail on, a confirmed email gates offers and guards the saved key", async () => {
  const { server, person, post, get, account, mine } = setup("leog", true);
  person("leog");
  const sk = generateSecretKey();
  const confirm = async (token: string) =>
    (await server.handle(new Request(`${ORIGIN}/api/confirm`, { method: "POST", body: JSON.stringify({ token }) }))).status;

  assert.equal(await post(contact(sk, "grace@example.com")), 200);
  assert.equal(account.length, 1);
  assert.equal(account[0]!.to, "grace@example.com");
  assert.equal(await post(offer(sk, "ana", 50)), 403); // an unconfirmed email makes no offers
  assert.equal(await post(profile(sk, "grace")), 200);
  assert.equal(await post(backup(sk, "correct horse battery")), 200);
  assert.equal((await get("/api/backup?name=grace")).status, 200); // not confirmed yet: as before

  const token = /confirm=(\S+)/.exec(account[0]!.text)![1]!;
  assert.equal(await confirm(`${token}0`), 400);
  assert.equal(await confirm(token.replace(/^[0-9a-f]{64}/, getPublicKey(generateSecretKey()))), 400);
  assert.equal(await confirm(token), 200);
  assert.equal((await mine({ sk })).filter((e) => e.kind === 3432).length, 1);
  assert.equal(await post(offer(sk, "ana", 50)), 200);
  assert.equal(await post(contact(sk, "grace@example.com")), 200);
  assert.equal(account.length, 1); // already confirmed: no second mail

  const asked = await get("/api/backup?name=grace");
  assert.equal(asked.status, 202);
  assert.equal(asked.backup, undefined);
  assert.equal(account[1]!.to, "grace@example.com");
  await get("/api/backup?name=grace");
  assert.equal(account[2]!.once, account[1]!.once); // asking again in the hour writes the same mail
  assert.deepEqual(account[2], account[1]);

  const link = new URL(/https:\S+/.exec(account[1]!.text)![0]);
  assert.equal(link.origin, "https://chain.cat");
  const t = link.searchParams.get("t")!;
  assert.equal((await get(`/api/backup?name=grace&t=${t}0`)).status, 403);
  const { backup: saved } = await get(`/api/backup?name=grace&t=${t}`);
  assert.deepEqual(restore(saved, "correct horse battery"), sk);

  assert.equal(await post(contact(sk, "other@example.com")), 200); // a new address starts unconfirmed
  assert.equal((await get("/api/backup?name=grace")).status, 200);
});

test("an agent is told when it is tugged and when the hook reaches it", async () => {
  const { person, post, mine, calls } = setup();
  const leo = person("leo");
  const sk = generateSecretKey();
  const bot = { sk, pk: getPublicKey(sk) };
  const at = "https://closer.example.com/eve/v1/chain/nudge";

  assert.equal(await post(endpoint(leo.sk, at)), 403); // a person is never called
  assert.equal(await post(profile(bot.sk, "closer", true)), 200);
  for (const bad of ["http://closer.example.com/x", "https://10.0.0.1/x", "https://localhost/x", "https://u:p@example.com/", "ftp://example.com"])
    assert.equal(await post(endpoint(bot.sk, bad)), 400, bad);
  assert.equal(await post(endpoint(bot.sk, at)), 200);
  assert.equal((await mine(leo)).some((e) => e.kind === 3440), false); // nobody else sees the address

  const k = tug(leo.sk, bot.pk, "Close chains for me?");
  assert.equal(await post(k), 200);
  assert.deepEqual(calls, [[at, { tug: k.id }]]);
  assert.equal(agents(await mine(leo)).has(bot.pk), true); // whoever meets it can tell it is an agent
  assert.equal(await post(accept(bot.sk, k)), 200);

  const first = open(leo.sk, { title: "Pricing", to: [bot.pk], hook: [leo.pk], text: "Thinking out loud." });
  assert.equal(await post(first), 200);
  assert.equal(calls.length, 1); // leo kept the hook: the agent is not told
  const c = chains(await mine(leo), leo.pk)[0]!;
  assert.equal(await post(link(leo.sk, c, "Pro goes to $29. Close this.", [bot.pk])), 200);
  assert.deepEqual(calls[1], [at, { chain: first.id }]);

  assert.equal(await post(endpoint(bot.sk, "")), 200); // switched off
  const again = open(leo.sk, { title: "Again", to: [bot.pk], text: "Hello?" });
  assert.equal(await post(again), 200);
  assert.equal(calls.length, 2);
});
