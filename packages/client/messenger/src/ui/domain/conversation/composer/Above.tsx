import type { ReactNode } from "react";
import { Chip } from "../../../controls/Chip";
import { Callout } from "../../../feedback/Callout";
import type { ComposerProps } from "./types";

/** Whether the composer has anything to draw above its row. */
export function hasAbove(
  props: r<Pick<ComposerProps, "strip" | "notices" | "attachment">>,
): boolean {
  return (
    (props.strip !== undefined && props.strip !== null) ||
    (props.notices?.length ?? 0) > 0 ||
    props.attachment !== undefined
  );
}

/**
 * What floats above the composer's row, one piece over the next: the reply's
 * strip, what the person is told (a callout each: a send waiting for the
 * network, a refusal, a problem) and what is attached (a chip whose press
 * takes it off).
 */
export function ComposerAbove(
  props: r<Pick<ComposerProps, "strip" | "notices" | "attachment">>,
): ReactNode {
  const { attachment } = props;
  return (
    <>
      {props.strip}
      {props.notices?.map((notice) => (
        <Callout
          key={notice.key}
          tone={notice.tone}
          body={notice.text}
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
