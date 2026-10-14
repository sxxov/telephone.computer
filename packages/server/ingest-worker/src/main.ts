import { createLogger } from "@server/common/platform/logger";
import { committedStep } from "./pipeline/committed";
import { extractStep } from "./pipeline/extract";
import { mediaStep } from "./pipeline/media";
import { replyabilityStep } from "./pipeline/replyability";
import { suggestionStep } from "./pipeline/suggest";
import { windowSteps } from "./pipeline";
import { runWorkerProcess } from "./process";

const logger = createLogger({ service: "ingest-worker" });

// A window's steps: validation, the check that another device has not already uploaded it, media to text,
// extraction, replyability, suggestion options for the flagged targets, embedding the new memories, the commit.
await runWorkerProcess((admitted, api, llm) =>
  windowSteps(
    admitted,
    api,
    [
      committedStep(llm, api),
      mediaStep(llm, logger),
      extractStep(llm, api),
      replyabilityStep(llm),
      suggestionStep(llm, api),
    ],
    llm,
  ),
);
