import type { SourceNetwork } from "@common/contracts/source";
import { useAnnounce } from "../../../ui";
import { useLeaveAction } from "../api";
import { askFirst } from "../ask";
import { exitQuestion, reportQuestion } from "../confirmations";
import {
  hasLeaveOptions,
  leaveFailure,
  leaveStateOf,
  type LeaveAction,
  type SourceFeatures,
} from "../source-features";
import { LeaveView } from "./SourceViews";

/**
 * Exit group and Report group, each behind the app's confirmation dialog. The
 * source's connector supplies what each does; a failure is announced.
 */
export function LeaveSection(
  props: r<{ features: SourceFeatures; network: SourceNetwork; title: string }>,
) {
  const { features } = props;
  const exit = useLeaveAction(features.exit);
  const report = useLeaveAction(features.report);
  const state = {
    exit: leaveStateOf(exit.status),
    report: leaveStateOf(report.status),
  };
  const status = leaveFailure(state.exit, state.report);
  useAnnounce(status);
  if (!hasLeaveOptions(features)) return null;
  return (
    <LeaveView
      features={features}
      network={props.network}
      exit={state.exit}
      report={state.report}
      status={status ?? ""}
      onAsk={(action: LeaveAction) => {
        if (action === "exit")
          askFirst(exitQuestion(props.title, props.network), () =>
            exit.mutate(),
          );
        else askFirst(reportQuestion(props.network), () => report.mutate());
      }}
    />
  );
}
