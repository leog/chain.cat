import { defineTool } from "eve/tools";
import { z } from "zod";
import { passHook } from "../lib/chain";

export default defineTool({
  description:
    "Add a link to the chain whose hook you hold and hand the hook to someone in it, instead of locking. Use this when the chain cannot be closed yet.",
  inputSchema: z.object({
    text: z.string().min(1).max(2000).describe("What you add to the chain: say what is missing before it can be closed."),
    to: z
      .array(z.string())
      .optional()
      .describe("Addresses of the people who get the hook next, such as ana@chain.cat. Leave out to hand it back to whoever passed it to you."),
  }),
  endsTurn: true,
  execute: ({ text, to }, ctx) => passHook(ctx.channel.continuationToken, text, to),
});
