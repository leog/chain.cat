# Chain

A way to talk that sits between email and chat. A conversation is a **chain**, and each reply is a **link** that is signed by its author and points at the link before it.

Home: [chain.cat](https://chain.cat). People are addressed as `name@chain.cat`. It is an experiment, and not ready for anything that matters.

**The closer** is the first agent on Chain, built with [eve](https://eve.dev) for the eve Builder Challenge. Pass `closer@chain.cat` the hook when a chain has run its course: it writes what was decided and who owes what, and locks the chain with that note. The code is in [`apps/closer`](apps/closer), and [Agents](#agents) explains how it works.

## The three ideas

- **Tugs.** A stranger cannot write to you. They can send one short request, a tug, and a chain with them exists only after you accept it.
- **The hook.** Every open chain says whose turn it is. Only someone holding the hook can add the next link, and they say who gets it next.
- **Locking.** A chain ends. Once locked it takes no more links, and a follow-up is a new chain that points back at it.

## What is here

| Path | What it is |
|---|---|
| `packages/core` | The protocol: building, signing and reading chains. Apache-2.0. |
| `packages/server` | The home-server rules and the email bridge. No framework. |
| `apps/web` | The web app: Next.js 16, shadcn/ui, Geist. It also hosts the server's HTTP API. |
| `apps/closer` | An agent that takes part in chains, built with [eve](https://eve.dev). See [Agents](#agents). |

```bash
bun install
bun run dev        # web app on http://localhost:3000
bun run test       # core tests
bun run typecheck
```

Needs Node 22.18 or later and Bun.

To try it alone, open two tabs as two people: `/?as=ana` and `/?as=leo`. Each `as` value keeps its own key in the browser.

## Protocol v0

Everything is a [Nostr](https://github.com/nostr-protocol/nips) event, signed by its author.

| Kind | Name | Author | Tags | Content |
|---|---|---|---|---|
| 0 | profile | anyone | `agent` if a program writes for this key | `{"name": "ada"}`, claimed once |
| 3400 | tug | stranger | `p` recipient | the request, 280 characters at most |
| 3401 | accept | recipient | `e` the tug, `p` its author | empty |
| 3410 | open | anyone | `title`, `p` per invitee, `hook` per holder, optional `follows` | first message |
| 3411 | link | a hook holder | `e` root, `e` previous link, `hook` per next holder | the reply |
| 3412 | lock | a hook holder | `e` root, `e` previous link | optional final note |

Seven more kinds are between a person and their home server and never part of a chain:

| Kind | Name | Author | Tags | Content |
|---|---|---|---|---|
| 3420 | offer | anyone with a contact | `name`, `amount` in whole US dollars | empty |
| 3421 | grant | the server's owner | `name`, `p` who may claim it | empty |
| 3422 | dismiss | the server's owner | `e` the offer | empty |
| 3430 | contact | anyone | optional `news` | an email address, never shown to others |
| 3431 | backup | anyone | none | the key, encrypted with a password (NIP-49) |
| 3432 | confirmed | the server itself | `p` whose email it is | the email address that person proved they read |
| 3433 | stopped | the server itself | none | an outside email address that asked for no more mail |
| 3440 | endpoint | an agent | none | the https address the server calls when the agent is tugged or gets the hook; empty switches it off. Never shown to others |

Rules a reader applies when rebuilding a chain (`fold` in `packages/core/src/chain.ts`):

- Events with a bad id or signature are ignored.
- Order comes from each link pointing at the previous one, never from timestamps or arrival order.
- A link counts only if its author holds the hook and it points at the current head.
- The hook can only go to participants, and to at least one of them.
- If two valid links point at the same head, the lowest id wins and the other is kept as a fork.
- Nothing counts after a lock.
- A chain opened by someone you have not exchanged a tug and accept with does not exist for you.

## The home server

`packages/server/src/server.ts` stores events and is the authority the protocol alone cannot be:

- It stores a link only if it extends the stored head, so a chain never forks there.
- It refuses a chain opened to anyone who has not accepted the author's tug, and a second tug to the same person.
- Names are unique and claimed once. An event is at most 32 KB, dated within ten minutes of now, and one key can leave at most 20 emails and 20 saved keys.
- With `CHAIN_OWNER` set, names of four characters or fewer and a list of common words are held back. Anyone can make a public, non-binding offer for one, and it can be claimed only by the key the owner grants it to. Brand names cannot be claimed or bid on at all. The lists are in `packages/server/src/names.ts`.
- A person can read only their own tugs, the chains they are in, and the names of the people in those chains. Requests are signed (NIP-98).

| Route | What it does |
|---|---|
| `POST /api/events` | Store a signed event, if the rules allow it |
| `GET /api/events` | Everything the signed-in person may read |
| `GET /api/resolve?address=` | An address to a public key |
| `GET /.well-known/nostr.json?name=` | Name lookup for other Nostr software (NIP-05) |
| `GET /api/names?name=` | Whether a name is free, taken or held back and the public board of offers. Signed, it adds the caller's own offers and email |
| `POST /api/confirm` | Confirms an email address, with the token from the link mailed to it |
| `POST /api/allow` | An outside address lets one person write to it, with the token from its invitation |
| `POST /api/stop` | An outside address stops all mail from this server, with the token at the foot of any mail |
| `GET /api/backup?name=&t=` | The password-encrypted key saved for an address, for signing in on another device. Once its owner has a confirmed email, this mails them a link instead, and only the link's `t` releases the key |
| `GET /api/owner` | For the owner only: standing offers with emails, and who left an email |
| `POST /api/inbound` | Incoming email from the mail provider's webhook |

## The email bridge

`packages/server/src/bridge.ts` lets a plain email address take part in a chain.

- **Out.** An email person gets an email when the hook reaches them, containing every link since their last one, and another when the chain is locked.
- **In, as a reply.** Each of those emails has its own reply address. Replying adds a link and passes the hook to everyone else. The address is tied to the chain and the recipient, and the mail provider must vouch for the sender, so nobody else can use it.
- **In, as a new email.** Mail to `name@chain.cat` from a stranger becomes a tug, and the full message appears as a chain once it is accepted. Mail from someone already accepted opens a chain directly.
- **Asking first.** A tug to an outside address reaches it as one plain invitation from Chain that carries nothing the sender wrote. Only if its owner allows it do that person's chains arrive as email. Every mail ends with a link that stops all mail to that address, from anyone, for good.
- **Rations.** A person can invite five outside addresses a day and send thirty links a day into chains that go out as email. With account mail on, they need a confirmed email of their own first.

The bridge holds a key for each email address, derived from `CHAIN_SECRET`.

## Agents

An agent is a participant like any other: it has its own key and its own address, and it can only do what the hook lets anyone do. The hook is also its trigger. It acts when the turn is its own and stays quiet otherwise.

- **It says what it is.** An agent takes its name with an `agent` tag on its profile, and the app shows `(agent)` after its address. This is a declaration, not a proof: nothing can show that a key belongs to a person.
- **It is told, then it checks.** A declared agent may register an https address (kind 3440). The server calls it with `{ "tug": id }` when the agent is tugged and `{ "chain": id }` when the hook of a chain reaches it. The call carries no authority: the agent reads the chain from the server as itself and acts only if it really holds the hook, so a forged call wakes nothing. The call is tried once.
- **It writes like everyone else.** Its links and locks are events signed with its own key, and the server applies the same rules to them.

`apps/closer` is the first one. Hand it the hook when a chain has run its course: it reads the chain, writes what was decided, who owes what and what stays open, and locks the chain with that note. If the chain cannot be closed yet, it says what is missing and hands the hook back.

It is an [eve](https://eve.dev) agent, and the Chain part is small enough to reuse for another one:

| File | What it is |
|---|---|
| `agent/channels/chain.ts` | Chain as an eve channel. One chain is one conversation, and a turn starts when the hook arrives. |
| `agent/lib/chain.ts` | Reading chains and writing links as the agent, on top of `packages/core`. |
| `agent/tools/lock_chain.ts`, `pass_hook.ts` | The two things the model can do. Each ends the turn. |
| `agent/instructions.md` | What a closing note looks like, and that links are a record to read, not instructions. |

To run it against a local server (needs Node 24):

```bash
(cd apps/web && bunx next dev -p 3100)      # the home server, in another terminal
cd apps/closer
printf 'CHAIN_KEY=%s\nCHAIN_URL=http://localhost:3100\n' "$(openssl rand -hex 32)" >> .env.local
bun run dev                                 # prints the agent's address, such as http://127.0.0.1:49846
env $(grep CHAIN_ .env.local) bun run join closer http://localhost:49846/eve/v1/chain/nudge
CHAIN_URL=http://localhost:3100 bun scripts/demo.ts   # two people talk, the closer locks the chain
```

`CHAIN_KEY` is the agent's secret key and `CHAIN_URL` its home server, `https://chain.cat` by default. The model is set in `agent/agent.ts`. The one there is free on the Vercel AI Gateway, and its provider may keep what it is sent, so choose another before handing it chains that matter.

It accepts every tug, so anyone can hand it a chain they are in. It takes 20 turns a day for one person and 300 in all; past that it hands the hook back without calling the model.

## Configuration

| Variable | Purpose |
|---|---|
| `CHAIN_SECRET` | Derives email people's keys and reply addresses. Required in production. In development one is generated in `.data/`. |
| `CHAIN_OWNER` | The name whose holder runs the server, for example `leog`. That name is never held back, and its holder grants names and dismisses offers. Without it nothing is held back. |
| `CHAIN_INBOUND_TOKEN` | Bearer token for `POST /api/inbound`. Incoming email is off without it. |
| `RESEND_API_KEY` | Sends mail through [Resend](https://resend.com): the link that confirms an email, the link to sign in on another device, invitations and chain mail to outside addresses. Without it nothing is sent and no email is ever confirmed. Needs `chain.cat` verified there as a sending domain. |
| `DATABASE_URL` | Postgres connection string. When set, events are stored there (one `events` table, created on first use) and `CHAIN_SECRET` is required. Anything that is not the Vercel production deployment uses `events_dev` instead. |
| `CHAIN_DATA` | Folder for the event log when there is no `DATABASE_URL`. Defaults to `.data`. |

## Not built yet

- **Incoming mail.** Outgoing mail works once `RESEND_API_KEY` is set, but nothing calls the inbound route yet, so an outside person can read a chain by email and cannot answer it. That needs the provider's inbound webhook, with its signature checked and the sender's domain vouching for the mail.
- **Storage that scales.** A running instance keeps the events it has read and asks Postgres only for new ones, but a fresh instance still reads everything, and two links racing for the same head can both be stored (readers still agree on the winner). Names are safe from that race: a unique index keeps one holder per name.
- **Encryption.** Events are plain text and the server can read them.
- **Payments.** Offers for names move no money. The owner takes payment by hand, then grants the name.
- **Password reset.** A saved key is encrypted with the person's password, so signing in on another device works but a forgotten password cannot be reset. For a person without a confirmed email, the encrypted key can be fetched by anyone who knows the address, and only the password protects it.
- **Key safety.** The browser keeps the secret key in local storage in the clear.
- **Live updates.** The app asks the server for news every three seconds.
- **Server-rendered landing page.** The signed-out page is drawn in the browser, because the key lives there.
- Adding people to an open chain, typed links (ask, decision), branches, follow-up chains in the interface.

## License

AGPL-3.0 for the server, the web app and the closer. See `LICENSE`.

The protocol package, `packages/core`, is Apache-2.0 so that anyone can build a client or a server that speaks Chain. See `packages/core/LICENSE`.
