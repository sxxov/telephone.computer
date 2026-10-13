import {
  COMMIT_RESULT_DOMAIN,
  ORIGINAL_REVISION,
  commitResultValue,
  type CommitJob,
} from "@common/contracts/http/internal/commit";
import { digest } from "@server/common/platform/digest";

export const FAKE_MODEL = "fake-model";
export const FAKE_PROMPT = "fake-prompt";

type Window = {
  chatKey: string;
  fromSeq: number;
  throughSeq: number;
  messageCount: number;
  digest: string;
};
type Source = CommitJob["sourceMessages"][number];
type SourceRef = Pick<Source, "sourceMessageId" | "revision" | "sentAt">;
export type FakeResults = Omit<
  CommitJob,
  | "leaseGeneration"
  | "fenceGeneration"
  | "resultDigest"
  | "windowRef"
  | "sourceMessages"
>;

/** The instant the synthetic message at `sequence` was sent. */
export function sentAtOf(sequence: number): string {
  return new Date(Date.UTC(2026, 9, 1) + sequence * 60_000).toISOString();
}

/** The extraction key P2-05 defines: window inputs plus model and prompt. */
export function extractionKeyOf(window: r<Window>): string {
  return digest("extraction.v1", {
    chatKey: window.chatKey,
    windowDigest: window.digest,
    model: FAKE_MODEL,
    promptRev: FAKE_PROMPT,
  });
}

/** One source identity per sequence of the window, as a worker would list them. */
export function windowSources(window: r<Window>): Source[] {
  return Array.from(
    { length: window.throughSeq - window.fromSeq + 1 },
    (_, index) => {
      const sequence = window.fromSeq + index;
      return {
        sourceMessageId: `m-${sequence}`,
        revision: ORIGINAL_REVISION,
        sentAt: sentAtOf(sequence),
        senderRef: digest("sender", sequence % 3),
        contentDigest: digest("content", [window.chatKey, sequence]),
      };
    },
  );
}

/**
 * A fake model's results for one window: valid, and different on every call
 * (`variant` is fresh randomness in a worker), so a retried window carries
 * another digest under the same extraction key.
 */
export function fakeExtraction(
  window: r<Window>,
  sources: readonly r<SourceRef>[],
  variant: string,
): FakeResults {
  const roll = Number.parseInt(digest("roll", variant).slice(0, 8), 16);
  const count = Math.min(sources.length, 1 + (roll % 3));
  const memories = Array.from({ length: count }, (_, index) => {
    const cited = sources[index]!;
    return {
      content: `Fact ${index} from call ${variant}`,
      sourceStartAt: cited.sentAt,
      sourceEndAt: new Date(Date.parse(cited.sentAt) + 1000).toISOString(),
    };
  });
  return {
    extractionKey: extractionKeyOf(window),
    modelRev: FAKE_MODEL,
    promptRev: FAKE_PROMPT,
    memories,
    citations: memories.map((_, index) => ({
      memory: index,
      sourceMessageId: sources[index]!.sourceMessageId,
      revision: sources[index]!.revision,
    })),
    supersessions: [],
    invalidations: [],
    calendar:
      count === 0
        ? []
        : [
            {
              memory: 0,
              kind: "date" as const,
              previousEntryId: null,
              fromDate: "2026-10-20",
              toDate: "2026-10-21",
            },
          ],
    replyability: sources
      .filter((_, index) => index % 2 === 1)
      .map((source) => ({ sourceMessageId: source.sourceMessageId })),
    suggestions: [],
    usage: [
      {
        task: "extract_window",
        model: FAKE_MODEL,
        usageKnown: true,
        inputTokens: 100 + (roll % 50),
        outputTokens: 20 + (roll % 7),
        reasoningTokens: 0,
        cachedTokens: 0,
        costMicros: 3,
        reservedCostMicros: 0,
      },
    ],
  };
}

/** A whole commit request for `window` with these results. */
export function commitRequest(
  window: r<Window>,
  lease: r<{ leaseGeneration: number; fenceGeneration: number }>,
  results: r<FakeResults>,
  sources: readonly r<Source>[] = windowSources(window),
): r<CommitJob> {
  const body: r<CommitJob> = {
    ...results,
    ...lease,
    windowRef: window,
    sourceMessages: sources,
    resultDigest: "",
  };
  return {
    ...body,
    resultDigest: digest(COMMIT_RESULT_DOMAIN, commitResultValue(body)),
  };
}
