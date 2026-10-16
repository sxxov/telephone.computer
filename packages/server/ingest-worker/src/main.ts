import { createLogger } from "@server/common/platform/logger";
import { committedStep } from "./pipeline/committed";
import { extractStep } from "./pipeline/extract";
import { mediaStep } from "./pipeline/media";
import { replyabilityStep } from "./pipeline/replyability";
import { suggestionStep } from "./pipeline/suggest";
import { unlessRemember, windowSteps } from "./pipeline";
import { runWorkerProcess } from "./process";

const logger = createLogger({ service: "ingest-worker" });

// A window's steps: validation, the check that another device has not already uploaded it, media to text,
// extraction, replyability, suggestion options for the flagged targets, embedding the new memories, the commit.
// A window that carries a remember request skips the upload check, replyability and suggestions (P3-18).
await runWorkerProcess((admitted, api, llm) =>
  windowSteps(
    admitted,
    api,
    [
      unlessRemember(committedStep(llm, api)),
      mediaStep(llm, logger),
      extractStep(llm, api),
      unlessRemember(replyabilityStep(llm)),
      unlessRemember(suggestionStep(llm, api)),
    ],
    llm,
  ),
);
