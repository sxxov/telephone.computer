import { extractStep } from "./pipeline/extract";
import { windowSteps } from "./pipeline";
import { runWorkerProcess } from "./process";

// A window's steps: validation, extraction, embedding the new memories, the commit.
await runWorkerProcess((admitted, api, llm) =>
  windowSteps(admitted, api, [extractStep(llm, api)], llm),
);
