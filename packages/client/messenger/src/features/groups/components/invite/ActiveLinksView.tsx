import { PagedSection, type PagedSectionProps } from "../../../../ui";
import { useRememberedShape } from "../../../last-known";
import type { LinkRow } from "../../invite-links";

export type ActiveLinksViewProps = {
  /** The links that can still admit people, newest first, read a page at a time. */
  read: PagedSectionProps<LinkRow>["read"];
  /** A link is being revoked. */
  busy: boolean;
  /** Asks to revoke a link: the screen confirms first. */
  onRevoke: (linkId: string) => void;
  /** The name this Space's link count is kept under, so the next opening draws as many placeholders (C146). */
  remember: string;
};

/**
 * What a link's row will be while the links are read: its link glyph, its words and the Revoke at its end. A Space with
 * none has no section, so the first opening draws none and later openings as many as the Space had.
 */
const LINK_ROWS = {
  leading: "tile",
  subtitle: true,
  trailing: "button",
  button: { label: "Revoke" },
  rows: 0,
  label: "Loading links",
} as const;

const FOOTER = "Revoke a link to stop it; the people it already let in stay.";

/**
 * The Space's invite links that can still admit people, under its invite
 * page, read a page at a time, each with its own Revoke, also on an iOS
 * swipe (after a confirmation). Nothing when there are none.
 */
export function ActiveLinksView(props: r<ActiveLinksViewProps>) {
  const skeleton = useRememberedShape(LINK_ROWS, props.remember, props.read);
  if (
    props.read.state === "empty" ||
    (props.read.state === "pending" && skeleton.rows === 0)
  )
    return null;
  return (
    <PagedSection
      title="Active links"
      leadingColumn="glyph"
      footer={FOOTER}
      read={props.read}
      skeleton={skeleton}
      noun="links"
      empty="No active links."
      row={(row: r<LinkRow>) => ({
        key: row.linkId,
        title: "Invite link",
        subtitle: row.subtitle,
        leading: { kind: "icon", icon: "link" },
        swipe: [
          {
            label: "Revoke",
            tone: "destructive",
            onPress: () => props.onRevoke(row.linkId),
          },
        ],
        trailing: {
          kind: "button",
          label: "Revoke",
          tone: "destructive",
          accessibilityLabel: row.revokeLabel,
          disabled: props.busy,
          onPress: () => props.onRevoke(row.linkId),
        },
      })}
    />
  );
}
