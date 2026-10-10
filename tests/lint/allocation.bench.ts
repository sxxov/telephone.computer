import os from "node:os";

import {
  scanMessages,
  type MessageRef,
  type MessageSelector,
  type ScanResult,
} from "./ownership";

const MESSAGE_COUNT = 2_000;
const WARMUP_ITERATIONS = 100;
const MEASURED_ITERATIONS = 1_000;
const CONVERSATION_ID = "chat-7";

const messages: r<MessageRef[]> = Array.from(
  { length: MESSAGE_COUNT },
  (_, index) => ({
    conversationId: `chat-${index % 16}`,
    sentAt: index,
    senderId: index % 2 === 0 ? "me" : "peer",
    body: `synthetic message ${index}`,
  }),
);
const selector: r<MessageSelector> = (message: r<MessageRef>) =>
  message.senderId === "peer";

function scanFreshResult(
  input: r<MessageRef[]>,
  conversationId: string,
  select: r<MessageSelector>,
): ScanResult {
  let count = 0;
  let newestAt = 0;
  let bodyChars = 0;

  for (let index = 0; index < input.length; index++) {
    const message = input[index];
    if (
      message !== undefined &&
      message.conversationId === conversationId &&
      select(message)
    ) {
      count++;
      newestAt = Math.max(newestAt, message.sentAt);
      bodyChars += message.body.length;
    }
  }

  return { count, newestAt, bodyChars };
}

const reusedOutput: wr<ScanResult> = { count: 0, newestAt: 0, bodyChars: 0 };
let consumed = 0;

for (let iteration = 0; iteration < WARMUP_ITERATIONS; iteration++) {
  consumed += scanMessages(messages, CONVERSATION_ID, selector, reusedOutput);
  consumed += scanFreshResult(messages, CONVERSATION_ID, selector).count;
}

const reuseHeapBefore = process.memoryUsage().heapUsed;
const reuseStart = performance.now();
for (let iteration = 0; iteration < MEASURED_ITERATIONS; iteration++) {
  consumed += scanMessages(messages, CONVERSATION_ID, selector, reusedOutput);
}
const reuseElapsedMs = performance.now() - reuseStart;
const reuseHeapAfter = process.memoryUsage().heapUsed;

const freshHeapBefore = process.memoryUsage().heapUsed;
const freshStart = performance.now();
for (let iteration = 0; iteration < MEASURED_ITERATIONS; iteration++) {
  consumed += scanFreshResult(messages, CONVERSATION_ID, selector).count;
}
const freshElapsedMs = performance.now() - freshStart;
const freshHeapAfter = process.memoryUsage().heapUsed;

process.stdout.write(
  JSON.stringify({
    runtime: `Bun ${Bun.version} / JavaScriptCore`,
    platform: `${process.platform} ${process.arch}`,
    cpu: os.cpus()[0]?.model ?? "unavailable",
    workload: {
      messageCount: MESSAGE_COUNT,
      conversationId: CONVERSATION_ID,
      warmupIterations: WARMUP_ITERATIONS,
      measuredIterations: MEASURED_ITERATIONS,
    },
    results: {
      callerOwned: {
        elapsedMs: reuseElapsedMs,
        heapUsedBefore: reuseHeapBefore,
        heapUsedAfter: reuseHeapAfter,
      },
      freshResult: {
        elapsedMs: freshElapsedMs,
        heapUsedBefore: freshHeapBefore,
        heapUsedAfter: freshHeapAfter,
      },
    },
    gcObservation:
      "No GC counter or forced collection sampled; heap deltas are point-in-time retention observations, not cumulative allocation counts.",
    consumed,
    limitation:
      "Single-process microbenchmark on synthetic data; timing and heap deltas are not production performance evidence.",
  }) + "\n",
);
