// Chain as a channel: the agent is a person on a Chain home server, and each chain it is in
// is one conversation. It speaks only when the hook is its own.
import { defineChannel, POST } from "eve/channels";
import { acceptTug, brief, me, passHook, read } from "../lib/chain";

export default defineChannel({
  routes: [
    // The home server calls this when the agent is tugged or the hook of a chain reaches it.
    // The call is only a nudge and is trusted for nothing: the agent reads the chain itself,
    // as itself, and acts only if it really holds the hook. A forged call wakes nothing.
    POST("/eve/v1/chain/nudge", async (request, { from }) => {
      const body = (await request.json().catch(() => ({}))) as { tug?: unknown; chain?: unknown };
      const id = /^[0-9a-f]{64}$/;
      if (typeof body.tug === "string" && id.test(body.tug)) {
        await acceptTug(body.tug);
        return Response.json({ ok: true });
      }
      if (typeof body.chain !== "string" || !id.test(body.chain))
        return Response.json({ ok: false, error: "not a nudge" }, { status: 400 });

      const turn = await read(body.chain);
      if (!turn || turn.chain.locked || !turn.chain.hook.includes(me())) return Response.json({ ok: true, turn: false });
      // Past its share for the day it answers without the model, so the hook is never stuck here.
      if (turn.spent) {
        await passHook(turn.chain.id, "I have closed enough chains for today. Lock this one yourself, or pass me the hook again tomorrow.");
        return Response.json({ ok: true, turn: false });
      }
      // One turn per position in the chain, however often the nudge is repeated.
      await from(turn.chain.id).send(brief(turn), { auth: null, idempotencyKey: `head:${turn.chain.head}` });
      return Response.json({ ok: true, turn: true }, { status: 202 });
    }),
  ],

  events: {
    // An agent that answers in words instead of calling a tool still takes its turn: the
    // answer becomes a link, and the hook goes back to whoever passed it.
    async "content.completed"(event, ctx) {
      const chain = ctx.channel.continuation?.token;
      if (event.data.phase !== "reply" || typeof event.data.value !== "string" || !event.data.value.trim() || !chain) return;
      await passHook(chain, event.data.value.trim()).catch((err) =>
        console.error("[chain] reply not added", err),
      );
    },
  },
});
