import { createLlmGateway } from "@server/common/llm/gateway";
import { openAiTransport } from "@server/common/llm/openai";
import { EMBEDDING_DIMS } from "@server/common/llm/tasks";
import { systemClock } from "@server/common/platform/clock";
import { createLogger } from "@server/common/platform/logger";
import { expect, test } from "bun:test";
import { describeLive } from "../../../support/live";
import { pngWithText, spokenWav } from "../../../support/llm-media";

// One real, paid call per task. Runs only through `bun run test:live`; each call's
// content-free `llm.call` line (tokens, costMicros) is the usage evidence.

const TIMEOUT_MS = 60_000;

function gateway() {
  const apiKey = process.env.OPENAI_API_KEY;
  if (apiKey === undefined) throw new Error("OPENAI_API_KEY is required");
  const logger = createLogger({
    service: "llm-live",
    strict: true,
    sink: (line: string) => {
      process.stdout.write(line);
    },
  });
  return createLlmGateway(apiKey, openAiTransport, systemClock, logger, {
    // One attempt: a live run must not repeat paid requests.
    retry: { attempts: 1 },
  });
}

function options(task: string) {
  return {
    tenantId: "live-tenant",
    idempotencyKey: `live.${task}.${Date.now()}`,
    signal: AbortSignal.timeout(TIMEOUT_MS),
  };
}

describeLive("OpenAI gateway, one call per task", ["OPENAI_API_KEY"], () => {
  test(
    "extract_window",
    async () => {
      const result = await gateway().callStructured(
        "extract_window",
        {
          maxMemories: 32,
          participants: [{ id: "p1", name: "Aisha", self: false }],
          messages: [
            {
              id: "s1",
              sentAt: "2026-09-30T01:00:00.000Z",
              sender: "p1",
              text: "The workshop is on 2026-10-05. No time is specified.",
            },
          ],
          memories: [],
        },
        options("extract_window"),
      );
      expect(result.kind).toBe("ok");
    },
    TIMEOUT_MS,
  );

  test(
    "classify_replyability",
    async () => {
      const result = await gateway().callStructured(
        "classify_replyability",
        {
          participants: [
            { id: "p1", name: "Aisha", self: false },
            { id: "p2", name: "Me", self: true },
          ],
          messages: [
            {
              id: "s1",
              sentAt: "2026-10-12T10:00:00.000Z",
              sender: "p1",
              text: "We are meeting at 6 pm.",
            },
            {
              id: "s2",
              sentAt: "2026-10-12T10:01:00.000Z",
              sender: "p1",
              text: "Can you join us tomorrow?",
            },
            {
              id: "s3",
              sentAt: "2026-10-12T10:02:00.000Z",
              sender: "p2",
              text: "Yes, I can make it.",
            },
            {
              id: "s4",
              sentAt: "2026-10-12T10:03:00.000Z",
              sender: "p1",
              text: "ok 👍",
            },
          ],
          targets: ["s1", "s2", "s4"],
        },
        options("classify_replyability"),
      );
      if (result.kind !== "ok") throw new Error(result.kind);
      // The question needs an answer and the thumbs-up does not; the notice may go either way.
      const answers = new Map(
        result.value.targets.map((item) => [item.id, item.replyable]),
      );
      expect([...answers.keys()].sort()).toEqual(["s1", "s2", "s4"]);
      expect([answers.get("s2"), answers.get("s4")]).toEqual([true, false]);
    },
    TIMEOUT_MS,
  );

  test(
    "generate_suggestion",
    async () => {
      const result = await gateway().callStructured(
        "generate_suggestion",
        {
          replyLanguage: "en",
          target: "What time does the cafe open on Wednesday?",
          observedReplies: [],
          memories: ["The cafe opens at 14:00 on Wednesdays."],
        },
        options("generate_suggestion"),
      );
      expect(result.kind).toBe("ok");
      if (result.kind === "ok")
        expect(result.value.options.length).toBeGreaterThan(0);
    },
    TIMEOUT_MS,
  );

  test(
    "judge_suggestions",
    async () => {
      const result = await gateway().callStructured(
        "judge_suggestions",
        {
          replyLanguage: "en",
          target: "What time does the cafe open on Wednesday?",
          observedReplies: [],
          memories: ["The cafe opens at 14:00 on Wednesdays."],
          notes: "A good reply states 14:00.",
          options: ["It opens at 14:00.", "14:00 on Wednesdays, want to go?"],
        },
        options("judge_suggestions"),
      );
      expect(result.kind).toBe("ok");
    },
    TIMEOUT_MS,
  );

  test(
    "refine_suggestion",
    async () => {
      const result = await gateway().callStructured(
        "refine_suggestion",
        {
          replyLanguage: "en",
          target: "What time does the cafe open on Wednesday?",
          draft: "it opens 2pm",
          instruction: "Make it a little more polite.",
          memories: ["The cafe opens at 14:00 on Wednesdays."],
        },
        options("refine_suggestion"),
      );
      expect(result.kind).toBe("ok");
    },
    TIMEOUT_MS,
  );

  test(
    "judge_refinement",
    async () => {
      const result = await gateway().callStructured(
        "judge_refinement",
        {
          replyLanguage: "en",
          target: "What time does the cafe open on Wednesday?",
          draft: "it opens 2pm",
          instruction: "Make it a little more polite.",
          memories: ["The cafe opens at 14:00 on Wednesdays."],
          notes: "A good revision keeps 2pm and is politer.",
          revision: "It opens at 2pm on Wednesdays, hope that helps!",
        },
        options("judge_refinement"),
      );
      expect(result.kind).toBe("ok");
    },
    TIMEOUT_MS,
  );

  test(
    "describe_media",
    async () => {
      const result = await gateway().callStructured(
        "describe_media",
        { mediaType: "image/png", bytes: pngWithText("CAFE OPENS 14:00") },
        options("describe_media"),
      );
      expect(result.kind).toBe("ok");
    },
    TIMEOUT_MS,
  );

  test(
    "embed",
    async () => {
      const result = await gateway().embed(
        [
          "What time does the cafe open on Wednesday?",
          "这家咖啡馆周三14:00开门。",
          "Kafe ini dibuka pada pukul 14:00 hari Rabu.",
        ],
        options("embed"),
      );
      expect(result.kind).toBe("ok");
      if (result.kind === "ok")
        for (const vector of result.value)
          expect(vector).toHaveLength(EMBEDDING_DIMS);
    },
    TIMEOUT_MS,
  );

  test(
    "transcribe",
    async () => {
      const audio = await spokenWav(
        "The cafe opens at two in the afternoon on Wednesday.",
      );
      const result = await gateway().transcribe(
        { mediaType: "audio/wav", ...audio, languages: ["en"] },
        options("transcribe"),
      );
      expect(result.kind).toBe("ok");
    },
    TIMEOUT_MS,
  );
});
