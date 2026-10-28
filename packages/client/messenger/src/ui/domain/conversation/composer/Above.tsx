import type { ReactNode } from "react";
import { Chip } from "../../../controls/Chip";
import { tieEnd } from "../../../../lib/tie";
import { Callout } from "../../../feedback/Callout";
import type { ComposerProps } from "./types";

/** Whether the composer has anything to draw above its row. */
export function hasAbove(
  props: r<Pick<ComposerProps, "notices" | "attachment">>,
): boolean {
  return (props.notices?.length ?? 0) > 0 || props.attachment !== undefined;
}

/**
 * What floats above the composer's row, one piece over the next: what the person is told (a callout each: a send waiting for the
 * network, a refusal, a problem) and what is attached (a chip whose press
 * takes it off). A notice's last two words are tied, so none ends a line alone
 * ("MB.", AD0-52).
 */
export function ComposerAbove(
  props: r<Pick<ComposerProps, "notices" | "attachment">>,
): ReactNode {
  const { attachment } = props;
  return (
    <>
      {props.notices?.map((notice) => (
        <Callout
          key={notice.key}
          tone={notice.tone}
          body={tieEnd(notice.text)}
          {...(notice.icon === undefined ? {} : { icon: notice.icon })}
          {...(notice.action === undefined ? {} : { action: notice.action })}
        />
      ))}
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
