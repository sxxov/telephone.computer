import { Callout, FormBlock, type CalloutProps } from "../../../../ui";
import type { HistoryBanner } from "../../../sync/usage-text";
import type { SeatsBanner } from "../../seats";

export type SpaceBannersViewProps = {
  /** The banner of a Space over its plan's seats; null while it is within them. */
  seats: SeatsBanner | null;
  /** Upgrade, on the seats banner. */
  onUpgrade: () => void;
  /** The banner of a history that paused itself; null in every other state. */
  history: HistoryBanner | null;
  /** The history call that is running, so its button waits and the other is off; null when none runs. */
  historyBusy: "continue" | "pause" | null;
  onContinue: () => void;
  onKeepPaused: () => void;
  /** What the last history call failed with, in words, or "". */
  historyFailure: string;
};

/** The history banner: Continue lets history use the rest of the month, Keep paused is the person's own pause. */
function historyCallout(props: r<SpaceBannersViewProps>): CalloutProps | null {
  const { history } = props;
  if (history === null) return null;
  const running = props.historyBusy !== null;
  return {
    icon: "pause",
    title: history.title,
    body: history.body,
    ...(history.choice
      ? {
          action: {
            label: "Continue",
            busy: props.historyBusy === "continue",
            disabled: running,
            onPress: props.onContinue,
          },
          secondaryAction: {
            label: "Keep paused",
            busy: props.historyBusy === "pause",
            disabled: running,
            onPress: props.onKeepPaused,
          },
        }
      : {}),
  };
}

/**
 * The banners at the top of the Space screen (C134), callouts that are there
 * for as long as their state lasts: the seats banner when a downgrade left
 * the Space with more members than its plan holds (the owner is offered
 * Upgrade), and the history banner when history paused itself to save usage
 * (Continue or Keep paused, with the figures), with what the last history
 * call failed with under it.
 */
export function SpaceBannersView(props: r<SpaceBannersViewProps>) {
  const history = historyCallout(props);
  return (
    <>
      {props.seats !== null && (
        <FormBlock>
          <Callout
            tone="destructive"
            body={props.seats.text}
            {...(props.seats.upgrade
              ? { action: { label: "Upgrade", onPress: props.onUpgrade } }
              : {})}
          />
        </FormBlock>
      )}
      {history !== null && (
        <FormBlock>
          <Callout {...history} />
        </FormBlock>
      )}
      {history !== null && props.historyFailure !== "" && (
        <FormBlock>
          <Callout tone="destructive" body={props.historyFailure} />
        </FormBlock>
      )}
    </>
  );
}
