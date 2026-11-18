import { z } from "zod";
import { matchApplication } from "../applications.ts";
import { defineTool } from "../tool.ts";
import { notFound } from "./shared.ts";

export const findApplicationTool = defineTool({
  name: "find_application",
  description:
    "Look up the recorded name of an application from an approximate name. Use it before " +
    "asking for an application's history when unsure of the exact name.",
  input: z.object({ query: z.string().min(1).describe("Approximate application name") }),
  run(input, context) {
    const match = matchApplication(context.metrics, input.query);
    if (match.exact === null) {
      return notFound(context, input.query);
    }
    return { ok: true, data: { application: match.exact, similar: match.close } };
  },
});
