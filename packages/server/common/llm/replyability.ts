import { type } from "arktype";

// classify_replyability (P2-06): one call classifies every incoming message of a window
// that the suggest module lists as a target, with the window's messages as context. It
// replaces the legacy one-message `replyability-v1` call
// (legacy/packages/suggest/src/openai-replyability.ts), which saw one target and at most
// eight preceding messages. The suggest module checks that the answer names each target
// once and no other message.

export const REPLYABILITY_SCHEMA = {
  type: "object",
  properties: {
    targets: {
      type: "array",
      items: {
        type: "object",
        properties: {
          id: { type: "string" },
          replyable: { type: "boolean" },
        },
        required: ["id", "replyable"],
        additionalProperties: false,
      },
    },
  },
  required: ["targets"],
  additionalProperties: false,
} as const;

const Output = type({
  "+": "reject",
  targets: type({ "+": "reject", id: "string", replyable: "boolean" }).array(),
});

/** The model's answer: one entry per target, by the ref the input gave it. */
export type ReplyabilityOutput = typeof Output.infer;

// The response body is already bounded (LLM_MAX_RESPONSE_BYTES); this checks the shape.
export function parseReplyability(
  _text: string,
  decoded: unknown,
): ReplyabilityOutput | undefined {
  const parsed = Output(decoded);
  return parsed instanceof type.errors ? undefined : parsed;
}
