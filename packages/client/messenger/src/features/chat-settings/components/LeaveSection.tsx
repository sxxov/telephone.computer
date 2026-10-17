import type { SourceNetwork } from "@common/contracts/source";
import * as Sentry from "@sentry/react-native";
import { useMutation } from "@tanstack/react-query";
import { useConfirm } from "../../groups/components/form/ConfirmHost";
import { useAnnounce } from "../announce";
import { exitQuestion, reportQuestion } from "../confirmations";
import {
  hasLeaveOptions,
  leaveFailure,
  leaveStateOf,
  type LeaveAction,
  type SourceFeatures,
} from "../source-features";
import { LeaveView } from "./SourceViews";

/** Runs one of the source's leave actions, if it has it; a failure is reported and shown on its row. */
function useLeave(action: (() => Promise<void>) | undefined) {
  return useMutation({
    mutationFn: async () => {
      await action?.();
    },
    onError: (error: unknown) => Sentry.captureException(error),
  });
}

/**
 * Exit group and Report group, behind the screen's native confirmation. The
 * source's connector supplies what each does; a failure is announced.
 */
export function LeaveSection(
  props: r<{ features: SourceFeatures; network: SourceNetwork; title: string }>,
) {
  const { features } = props;
  const ask = useConfirm();
  const exit = useLeave(features.exit);
  const report = useLeave(features.report);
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
      onAsk={(action: LeaveAction) =>
        ask(
          action === "exit"
            ? exitQuestion(props.title, props.network, () => exit.mutate())
            : reportQuestion(props.network, () => report.mutate()),
        )
      }
    />
  );
}
