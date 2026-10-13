import { createLogger } from "@server/common/platform/logger";
import { extractStep } from "./pipeline/extract";
import { mediaStep } from "./pipeline/media";
import { replyabilityStep } from "./pipeline/replyability";
import { windowSteps } from "./pipeline";
import { runWorkerProcess } from "./process";

const logger = createLogger({ service: "ingest-worker" });

// A window's steps: validation, media to text, extraction, replyability, embedding the new memories, the commit.
await runWorkerProcess((admitted, api, llm) =>
  windowSteps(
    admitted,
    api,
    [mediaStep(llm, logger), extractStep(llm, api), replyabilityStep(llm)],
    llm,
  ),
);
