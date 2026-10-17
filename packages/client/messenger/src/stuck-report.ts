import * as Sentry from "@sentry/react-native";
import { STUCK_REPORT_GAP_MS } from "./limits";
import {
  SetupStuckError,
  StuckReporter,
  stuckContext,
  type StuckReport,
} from "./stuck";

const reporter = new StuckReporter(
  Date.now,
  STUCK_REPORT_GAP_MS,
  (report: r<StuckReport>) =>
    Sentry.captureException(new SetupStuckError(), {
      contexts: { setup: stuckContext(report) },
    }),
);

/** Tells Sentry a first-run wait went past its budget (target §10); content-free. */
export function reportStuck(report: r<StuckReport>): void {
  reporter.report(report);
}
