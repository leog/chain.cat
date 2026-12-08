// The email bridge. An email address takes part in chains through a key the bridge
// holds for it. It gets an email when the hook reaches it, and its reply becomes a link.
import { createHmac, timingSafeEqual } from "node:crypto";
import {
  KIND,
  TUG_MAX,
  accept,
  contacts,
  fold,
  getPublicKey,
  tug,
  link,
  marked,
  names,
  open,
  profile,
  values,
  type Event,
} from "@chain/core";

/** The same `once` with the same mail must go out only once, however often it is handed over. */
export type Mail = { from: string; to: string; subject: string; text: string; replyTo?: string; once?: string };
/** `verified` means the mail provider confirmed the sender's domain (DMARC pass). */
export type Inbound = { from: string; to: string; subject: string; text: string; verified?: boolean };

// ponytail: ASCII only, so look-alike and invisible characters cannot pass for another address.
// Widen it deliberately if international addresses are ever needed.
export const EMAIL = /^[a-z0-9._%+-]+@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/i;
// The address is the last <…>: a display name may itself contain a forged one.
const bare = (s: string) => (/<([^<>]+)>\s*$/.exec(s)?.[1] ?? s).trim().toLowerCase();
const oneLine = (s: string) => s.replace(/[\r\n]+/g, " ").trim();

// ponytail: naive quote stripping. Swap for a real reply parser once real mail clients disagree.
function strip(text: string) {
  const lines = text.replace(/\r/g, "").split("\n");
  const cut = lines.findIndex(
    (l) => l.startsWith(">") || /^On .+ wrote:$/.test(l.trim()) || /^-+ ?Original Message ?-+$/i.test(l.trim()) || l === "-- ",
  );
  return (cut < 0 ? lines : lines.slice(0, cut)).join("\n").trim();
}

export function createBridge(o: {
  events: Event[];
  secret: string;
  domain: string;
  send(mail: Mail): void | Promise<void>;
  /** Store an event. Returns why it was refused, if it was. `trusted` skips the write rules. */
  publish(e: Event, trusted?: boolean): string | undefined;
  /** Has this address asked for no more mail? */
  stopped(email: string): boolean;
  /** The closing lines of every mail to an outside address: how to stop them all. */
  footer(email: string): string;
  /** Is incoming mail connected? Without it no mail offers a reply address or says to reply. */
  replies: boolean;
}) {
  const hmac = (s: string) => createHmac("sha256", o.secret).update(s).digest();
  // ponytail: every email person's key derives from one server secret, so nothing is stored
  // but rotating the secret changes every email identity. Store per-person keys before rotating.
  const key = (email: string) => new Uint8Array(hmac(`key:${email}`));
  const pubkey = (email: string) => getPublicKey(key(email));
  const mac = (chain: string, email: string) => hmac(`reply:${chain}:${email}`).toString("hex").slice(0, 24);
  const send = (mail: Mail) =>
    o.stopped(mail.to) ||
    void Promise.resolve(o.send({ ...mail, text: mail.text + o.footer(mail.to) })).catch((err) =>
      console.error("[chain] email failed", err),
    );
  const system = `Chain <chain@${o.domain}>`;

  /** The key for an email address, announcing it the first time it is used. */
  function person(email: string) {
    const pk = pubkey(email);
    if (!names(o.events).has(pk)) o.publish(profile(key(email), email));
    return pk;
  }

  /** The owner of an outside address said yes to this tug, through the link they were mailed. */
  function allow(k: Event) {
    const to = values(k, "p")[0] ?? "";
    const email = names(o.events).get(to);
    if (email?.includes("@") && !contacts(o.events, to).has(k.pubkey)) o.publish(accept(key(email), k));
  }

  /** After an event is stored: email whoever now holds the hook. */
  function onEvent(e: Event) {
    const who = names(o.events);
    const emailOf = (pk: string) => (who.get(pk)?.includes("@") ? who.get(pk) : undefined);
    const id = e.kind === KIND.OPEN ? e.id : e.kind === KIND.LINK || e.kind === KIND.LOCK ? marked(e, "root") : undefined;
    const c = id ? fold(o.events, id) : undefined;
    if (!c) return;

    const author = who.get(e.pubkey);
    for (const p of c.participants) {
      const email = emailOf(p);
      if (!email || p === e.pubkey || !(c.locked || c.hook.includes(p))) continue;
      const unseen = c.links.slice(c.links.findLastIndex((l) => l.pubkey === p) + 1);
      send({
        from: author && !author.includes("@") ? `${author} <${author}@${o.domain}>` : system,
        to: email,
        replyTo: c.locked || !o.replies ? undefined : `reply+${c.id.slice(0, 24)}.${mac(c.id, email)}@${o.domain}`,
        subject: oneLine(`${c.links.length > 1 ? "Re: " : ""}${c.title || "(untitled)"}`),
        // What people wrote is quoted, so nothing in it can pass for another speaker or for Chain.
        text: [
          ...unseen.map((l) => `${who.get(l.pubkey) ?? "Someone"}:\n${l.content.replace(/^/gm, "> ")}`),
          c.locked
            ? "This chain is locked."
            : o.replies
              ? "It is your turn. Reply to this email to add your link."
              : "Answering by email is not connected yet, so a reply to this email will not arrive.",
        ].join("\n\n"),
        once: `chain/${e.id}/${p.slice(0, 16)}`,
      });
    }
  }

  /** Turn an incoming email into events. Returns what happened, starting with the outcome word. */
  function receive(m: Inbound): string {
    const from = bare(m.from);
    const to = bare(m.to);
    const text = strip(m.text);
    if (!EMAIL.test(from)) return "rejected: bad sender";
    if (!text) return "rejected: empty message";

    // A reply address never changes, so anyone who has seen one could write "from" its owner.
    if (!m.verified) return "rejected: sender not verified";
    const reply = /^reply\+([0-9a-f]{24})\.([0-9a-f]{24})@/.exec(to);
    if (reply) {
      const root = o.events.find((e) => e.kind === KIND.OPEN && e.id.startsWith(reply[1]!));
      if (!root || !timingSafeEqual(Buffer.from(mac(root.id, from)), Buffer.from(reply[2]!)))
        return "rejected: this reply address is not yours";
      const c = fold(o.events, root.id);
      const refused = c ? o.publish(link(key(from), c, text)) : "invalid: no such chain";
      if (!refused) return "linked";
      send({
        from: system,
        to: from,
        subject: oneLine(`Re: ${c?.title || "(untitled)"}`),
        text: "Your reply was not added. It is not your turn in this chain, or the chain is locked.",
        once: `bounce/${root.id.slice(0, 24)}/${Math.floor(Date.now() / 3_600_000)}/${mac(root.id, from)}`,
      });
      return `bounced: ${refused}`;
    }

    const local = to.endsWith(`@${o.domain}`) ? to.slice(0, -o.domain.length - 1) : undefined;
    const user = [...names(o.events)].find(([, name]) => name === local)?.[0];
    if (!user) return "rejected: nobody at that address";

    const me = person(from);
    const first = open(key(from), { title: oneLine(m.subject) || "(no subject)", to: [user], text });
    if (contacts(o.events, user).has(me)) return o.publish(first) ?? "opened";
    if (o.events.some((k) => k.kind === KIND.TUG && k.pubkey === me && values(k, "p")[0] === user))
      return "ignored: a tug is already waiting";
    // A stranger's email is a tug. The full message is stored but stays invisible until accepted.
    const refused = o.publish(tug(key(from), user, `${oneLine(m.subject)}: ${text}`.slice(0, TUG_MAX)));
    if (refused) return `rejected: ${refused}`;
    o.publish(first, true);
    return "tugged";
  }

  return { person, pubkey, allow, onEvent, receive };
}
