import type { SourceNetwork } from "@common/contracts/source";
import * as Sentry from "@sentry/react-native";
import { useMutation } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import {
  leaveStateOf,
  type LeaveAction,
  type SourceFeatures,
} from "../source-features";
import { SourceGroups } from "./SourceGroups";

type SourceSectionProps = {
  features: SourceFeatures;
  network: SourceNetwork;
  title: string;
  /** The groups between the source's description and its settings. */
  children?: ReactNode;
};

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
 * The source's own options, with the confirmation that runs Exit group or
 * Report group. The source's connector supplies what each does.
 */
export function SourceSection(props: r<SourceSectionProps>) {
  const { features } = props;
  const exit = useLeave(features.exit);
  const report = useLeave(features.report);
  const [asking, setAsking] = useState<LeaveAction | null>(null);
  return (
    <SourceGroups
      features={features}
      network={props.network}
      title={props.title}
      exit={leaveStateOf(exit.status)}
      report={leaveStateOf(report.status)}
      asking={asking}
      onAsk={setAsking}
      onConfirm={(action: LeaveAction) => {
        setAsking(null);
        (action === "exit" ? exit : report).mutate();
      }}
      onCancel={() => setAsking(null)}
    >
      {props.children}
    </SourceGroups>
  );
}
