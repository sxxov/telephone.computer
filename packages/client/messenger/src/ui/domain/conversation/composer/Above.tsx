import type { ReactNode } from "react";
import { Chip } from "../../../controls/Chip";
import { tieEnd } from "../../../../lib/tie";
import { Callout } from "../../../feedback/Callout";
import { InlineSnackbar } from "../../../overlays/InlineSnackbar";
import type { ComposerProps } from "./types";

/** Whether the composer has anything to draw above its row. */
export function hasAbove(
  props: r<Pick<ComposerProps, "notices" | "attachment">>,
): boolean {
  return (props.notices?.length ?? 0) > 0 || props.attachment !== undefined;
}

/**
 * What floats above the composer's row, one piece over the next: what the person is told and what is attached (a chip whose press
 * takes it off). What waits (a send for the network) is the kit's notice form, a snackbar that stands there while the wait
 * does (T17, UL-75); what went wrong (a refusal, a problem) is a callout each. A callout's last two words are tied, so none
 * ends a line alone ("MB.", AD0-52).
 */
export function ComposerAbove(
  props: r<Pick<ComposerProps, "notices" | "attachment">>,
): ReactNode {
  const { attachment } = props;
  return (
    <>
      {props.notices?.map((notice) =>
        notice.tone === "warning" ? (
          // A change of its words is a new snackbar, not a second one behind the first.
          <InlineSnackbar
            key={`${notice.key}:${notice.text}`}
            text={notice.text}
            {...(notice.action === undefined ? {} : { action: notice.action })}
          />
        ) : (
          <Callout
            key={notice.key}
            tone={notice.tone}
            body={tieEnd(notice.text)}
            {...(notice.icon === undefined ? {} : { icon: notice.icon })}
            {...(notice.action === undefined ? {} : { action: notice.action })}
          />
        ),
      )}
      {attachment === undefined ? null : (
        <Chip
          label={attachment.label}
          icon={attachment.icon}
          onRemove={attachment.onRemove}
          accessibilityLabel={attachment.accessibilityLabel}
          layout={{ align: "start" }}
        />
      )}
    </>
  );
}
