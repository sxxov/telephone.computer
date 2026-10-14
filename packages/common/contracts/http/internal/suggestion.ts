import { type } from "arktype";
import { MAX_COMMIT_USAGE_TASKS, SUGGESTION_OPTIONS } from "../../limits";
import { GeneratedOptions } from "./commit";
import { TaskUsage } from "./jobs";

// `POST /internal/v2/jobs/{id}/suggestion`: a `suggest` job's one target's
// options for the job's group (target §4.2). Derived text and ids only; the
// target and the messages before it stay in the worker.

const Count = type("number.integer >= 0").atMost(Number.MAX_SAFE_INTEGER);
const Positive = type("number.integer > 0").atMost(Number.MAX_SAFE_INTEGER);

/**
 * The options, the search they came from and the attempt's usage; the API
 * caches them in the batch that completes the job, only while the group's
 * access epoch is the searched one and no dependency was invalidated since.
 * `shortfall` counts the valid options short of `SUGGESTION_OPTIONS`.
 */
export const CompleteSuggestion = GeneratedOptions.merge({
  "+": "reject",
  leaseGeneration: Positive,
  shortfall: Count.atMost(SUGGESTION_OPTIONS - 1),
  usage: TaskUsage.array().atMostLength(MAX_COMMIT_USAGE_TASKS),
}).narrow(
  (body) =>
    new Set(body.usage.map((entry) => entry.task)).size === body.usage.length &&
    body.options.length + body.shortfall === SUGGESTION_OPTIONS,
);
export type CompleteSuggestion = typeof CompleteSuggestion.infer;
