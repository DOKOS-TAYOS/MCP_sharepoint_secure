import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { boundedBytes } from "./http-body.js";
import {
  assistantInput,
  assistantInstructions,
  validateProposal,
} from "./studio-ai.js";
import { syntheticPolicy } from "./studio-redact.js";
import { parseConfigText } from "./yaml.js";

export interface CloudAiSettings {
  readonly model: string;
  readonly key: string;
  readonly requestLimit: number;
}

export function cloudAiSettings(
  env: NodeJS.ProcessEnv,
): CloudAiSettings | undefined {
  const model = env.STUDIO_CLOUD_AI_MODEL;
  const key = env.STUDIO_CLOUD_AI_KEY;
  const limit = env.STUDIO_CLOUD_AI_REQUEST_LIMIT;
  if (model === undefined && key === undefined && limit === undefined)
    return undefined;
  if (
    !model?.trim() ||
    model.length > 128 ||
    !key?.trim() ||
    !limit ||
    !/^[1-9]$|^10$/.test(limit)
  ) {
    throw new Error("Invalid cloud assistant settings.");
  }
  return { model, key, requestLimit: Number(limit) };
}

const message = z.object({
  type: z.literal("message"),
  status: z.literal("completed"),
  role: z.literal("assistant"),
  content: z
    .array(z.object({ type: z.literal("output_text"), text: z.string() }))
    .min(1),
});
const responseSchema = z.object({
  status: z.literal("completed"),
  output: z.array(
    z.union([message, z.object({ type: z.literal("reasoning") })]),
  ),
});

export function createCloudAssistant(
  settings: CloudAiSettings,
  transport: typeof fetch = fetch,
) {
  if (
    !Number.isInteger(settings.requestLimit) ||
    settings.requestLimit < 1 ||
    settings.requestLimit > 10 ||
    !settings.model.trim() ||
    settings.model.length > 128 ||
    !settings.key.trim()
  ) {
    throw new Error("Invalid cloud assistant settings.");
  }
  let remaining = settings.requestLimit;
  let busy = false;

  async function ask(text: string) {
    if (busy || remaining === 0)
      throw new Error("Cloud request budget exhausted or busy.");
    const request = assistantInput.parse(parseConfigText(text));
    if (Buffer.byteLength(request.policy) > 24 * 1024) {
      throw new Error("Synthetic policy exceeds cloud input limit.");
    }
    const original = parseConfigText(request.policy);
    const synthetic = syntheticPolicy(original);
    // Only the locally generated synthetic representation can be sent.
    if (!isDeepStrictEqual(original, synthetic)) {
      throw new Error("Cloud requests require a generated synthetic policy.");
    }
    busy = true;
    remaining--;
    try {
      const response = await transport("https://api.openai.com/v1/responses", {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(60_000),
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${settings.key}`,
        },
        body: JSON.stringify({
          model: settings.model,
          instructions: assistantInstructions,
          input: JSON.stringify({
            instruction: request.instruction,
            current_policy: synthetic,
          }),
          store: false,
          max_output_tokens: 4096,
          tools: [],
        }),
      });
      if (!response.ok) {
        void response.body?.cancel().catch(() => {});
        throw new Error("Cloud request failed.");
      }
      const bytes = await boundedBytes(response, 128 * 1024);
      const result = responseSchema.parse(
        JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)),
      );
      const messages = result.output.filter((item) => item.type === "message");
      if (messages.length !== 1) throw new Error("Invalid cloud proposal.");
      const proposal = messages[0]?.content.map((item) => item.text).join("");
      if (!proposal || Buffer.byteLength(proposal) > 64 * 1024) {
        throw new Error("Invalid cloud proposal.");
      }
      return { ...validateProposal(synthetic, proposal), remaining };
    } finally {
      busy = false;
    }
  }

  return { ask, remaining: () => remaining };
}
