# Chain

A way to talk that sits between email and chat. A conversation is a **chain**, and each reply is a **link** that is signed by its author and points at the link before it.

Home: `chain.cat`. People are addressed as `name@chain.cat`.

## The three ideas

- **Knocks.** A stranger cannot write to you. They can send one short request, a knock, and a chain with them exists only after you accept it.
- **The ball.** Every open chain says whose turn it is. Only someone holding the ball can add the next link, and they say who gets it next.
- **Closing.** A chain ends. Once closed it takes no more links, and a follow-up is a new chain that points back at it.

## Protocol v0

Everything is a [Nostr](https://github.com/nostr-protocol/nips) event, so any Nostr relay can store and forward it.

| Kind | Name | Author | Tags | Content |
|---|---|---|---|---|
| 3400 | knock | stranger | `p` recipient | the request, 280 characters at most |
| 3401 | accept | recipient | `e` the knock, `p` its author | empty |
| 3410 | open | anyone | `title`, `p` per invitee, `ball` per holder, optional `follows` | first message |
| 3411 | link | a ball holder | `e` root, `e` previous link, `ball` per next holder | the reply |
| 3412 | close | a ball holder | `e` root, `e` previous link | optional closing note |

Rules a reader applies when rebuilding a chain (`fold` in `src/chain.ts`):

- Events with a bad id or signature are ignored.
- Order comes from each link pointing at the previous one, never from timestamps or arrival order.
- A link counts only if its author holds the ball and it points at the current head.
- The ball can only go to participants, and to at least one of them.
- If two valid links point at the same head, the lowest id wins and the other is kept as a fork.
- Nothing counts after a close.
- A chain opened by someone you have not exchanged a knock and accept with does not exist for you.

## Run

```bash
bun install
bun run test
bun run typecheck
```

Needs Node 22.18 or later, which runs TypeScript directly.

## Not built yet

- Talking to a relay. The core only builds, signs and rebuilds events in memory.
- Encryption. Events are plain text, so do not publish real conversations to public relays.
- An authority on forks. Until a home relay refuses a second link at one position, a ball holder who signs two links can change which one wins.
- Adding people to an open chain, typed links (ask, decision), branches, agents, the email bridge.

## License

Apache-2.0. See `LICENSE`.
