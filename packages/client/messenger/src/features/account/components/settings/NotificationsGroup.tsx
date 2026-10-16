import { IconTile } from "../../../../ui/components/IconTile";
import { ListGroup } from "../../../../ui/components/ListGroup";
import { ListRow } from "../../../../ui/components/ListRow";
import { SectionHeader } from "../../../../ui/components/SectionHeader";
import { ToggleRow } from "../../../../ui/components/ToggleRow";

export type NotificationsViewProps = {
  /** Whether notifications show the sender and a preview; undefined until read. */
  previews: boolean | undefined;
  saving: boolean;
  /** What the switch does, or why it did not change. */
  caption: string;
  /** How many chats the source muted, as the row shows it ("2", "2+"); null until known. */
  muted: string | null;
  onChange: (previews: boolean) => void;
};

/**
 * This phone's notification setting (C123): whether a notification shows the
 * sender and a preview. It is kept on this phone and not synced.
 */
export function NotificationsGroup(props: r<NotificationsViewProps>) {
  return (
    <>
      <SectionHeader title="Notifications" />
      <ListGroup inset="icon" footer={props.caption}>
        <ToggleRow
          label="Show sender and message preview"
          value={props.previews ?? true}
          disabled={props.previews === undefined || props.saving}
          leading={<IconTile icon="bell" tone={{ kind: 1 }} />}
          onValueChange={props.onChange}
        />
      </ListGroup>
      {props.muted !== null && (
        <ListGroup inset="icon">
          <ListRow
            title="Muted chats"
            value={props.muted}
            leading={<IconTile icon="mute" tone={{ kind: 1 }} />}
          />
        </ListGroup>
      )}
    </>
  );
}
