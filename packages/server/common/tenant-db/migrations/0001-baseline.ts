import { calendarStatements } from "./0001-baseline/calendar";
import { memoryStatements } from "./0001-baseline/memories";
import { processingStatements } from "./0001-baseline/processing";
import { retrievalStatements } from "./0001-baseline/retrieval";
import { sourceStatements } from "./0001-baseline/sources";

export const baselineStatements: readonly string[] = [
  ...sourceStatements,
  ...memoryStatements,
  ...calendarStatements,
  ...retrievalStatements,
  ...processingStatements,
];
