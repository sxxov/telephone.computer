import { Callout, Stack } from "../../../ui";
import type { HistoryBanner } from "../usage-text";

export type HistoryNoticeProps = {
  banner: r<HistoryBanner>;
  /** The history call that is running; its button waits and both are off. */
  busy: "continue" | "pause" | null;
  onContinue: () => void;
  onKeepPaused: () => void;
  /** What the last call failed with, in words, or "". */
  failure: string;
};

/**
 * The history banner on a Space's Chats tab (C134), above its chats: a
 * callout (§0 R-10) saying that history paused itself to save usage, with
 * the figures, and for the owner or an admin Continue or Keep paused as its
 * two quiet actions. A call that failed says why in a callout under it.
 */
export function HistoryNotice(props: r<HistoryNoticeProps>) {
  const running = props.busy !== null;
  const choice = props.banner.choice
    ? {
        action: {
          label: props.busy === "continue" ? "Continuing…" : "Continue",
          disabled: running,
          busy: props.busy === "continue",
          onPress: props.onContinue,
        },
        secondaryAction: {
          label: props.busy === "pause" ? "Pausing…" : "Keep paused",
          disabled: running,
          busy: props.busy === "pause",
          onPress: props.onKeepPaused,
        },
      }
    : {};
  return (
    <Stack
      gap="item"
      layout={{ margin: { horizontal: "screenMargin", bottom: "item" } }}
    >
      <Callout
        tone="info"
        title={props.banner.title}
        body={props.banner.body}
        {...choice}
      />
      {props.failure === "" ? null : (
        <Callout tone="destructive" body={props.failure} />
      )}
    </Stack>
  );
}
