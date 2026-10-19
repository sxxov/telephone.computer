import { SectionGap } from "../form/SectionGap";
import { IconTile } from "../../../../ui/components/IconTile";
import type { HistoryBanner } from "../../../sync/usage-text";
import type { SeatsBanner } from "../../seats";
import { FormRow } from "../../../../ui/form/FormRow";
import { FormSection } from "../../../../ui/form/FormSection";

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

/** The history banner's buttons: Continue lets history use the rest of the month, Keep paused is the person's own pause. */
function HistoryActions(
  props: r<
    Pick<SpaceBannersViewProps, "historyBusy" | "onContinue" | "onKeepPaused">
  >,
) {
  const running = props.historyBusy !== null;
  return (
    <>
      <FormRow
        tone="tint"
        title="Continue"
        busy={props.historyBusy === "continue"}
        disabled={running}
        onPress={props.onContinue}
      />
      <FormRow
        tone="tint"
        title="Keep paused"
        busy={props.historyBusy === "pause"}
        disabled={running}
        onPress={props.onKeepPaused}
      />
    </>
  );
}

/**
 * The banners at the top of the Space screen (C134), each its own section and
 * each there for as long as its state lasts: the seats banner when a downgrade
 * left the Space with more members than its plan holds (the owner is offered
 * Upgrade), and the history banner when history paused itself to save usage
 * (Continue or Keep paused, with the figures).
 */
export function SpaceBannersView(props: r<SpaceBannersViewProps>) {
  return (
    <>
      {props.seats !== null && <SectionGap />}
      {props.seats !== null && (
        <FormSection>
          <FormRow
            title={props.seats.text}
            leading={<IconTile icon="warning" tone="destructive" />}
          />
          {props.seats.upgrade && (
            <FormRow
              tone="tint"
              title="Upgrade"
              chevron
              onPress={props.onUpgrade}
            />
          )}
        </FormSection>
      )}
      {props.history !== null && <SectionGap />}
      {props.history !== null && (
        <FormSection>
          <FormRow
            title={props.history.title}
            subtitle={props.history.body}
            leading={<IconTile icon="pause" tone="tint" />}
          />
          {props.history.choice && (
            <HistoryActions
              historyBusy={props.historyBusy}
              onContinue={props.onContinue}
              onKeepPaused={props.onKeepPaused}
            />
          )}
          {props.historyFailure !== "" && (
            <FormRow title={props.historyFailure} tone="destructive" />
          )}
        </FormSection>
      )}
    </>
  );
}
