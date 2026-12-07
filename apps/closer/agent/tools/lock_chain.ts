import { defineTool } from "eve/tools";
import { z } from "zod";
import { lockChain } from "../lib/chain";

export default defineTool({
  description:
    "Lock the chain whose hook you hold, with a closing note as its last words. Use this when the chain is ready to end. Nothing can be added to a locked chain.",
  inputSchema: z.object({
    note: z.string().min(1).max(2000).describe("The closing note: what was decided, who owes what, and what stays open."),
  }),
  endsTurn: true,
  execute: ({ note }, ctx) => lockChain(ctx.channel.continuationToken, note),
});
