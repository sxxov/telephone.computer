import { PagedSection, type PagedSectionProps } from "../../../../ui";
import type { LinkRow } from "../../invite-links";

export type ActiveLinksViewProps = {
  /** The links that can still admit people, newest first, read a page at a time. */
  read: PagedSectionProps<LinkRow>["read"];
  /** A link is being revoked. */
  busy: boolean;
  /** Asks to revoke a link: the screen confirms first. */
  onRevoke: (linkId: string) => void;
};

const FOOTER = "Revoke a link to stop it; the people it already let in stay.";

/**
 * The Space's invite links that can still admit people, under its invite
 * page, read a page at a time, each with its own Revoke, also on an iOS
 * swipe (after a confirmation). Nothing when there are none.
 */
export function ActiveLinksView(props: r<ActiveLinksViewProps>) {
  if (props.read.state === "empty") return null;
  return (
    <PagedSection
      title="Active links"
      footer={FOOTER}
      read={props.read}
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
