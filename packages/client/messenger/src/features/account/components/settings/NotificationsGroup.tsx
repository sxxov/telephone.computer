import { IconTile } from "../../../../ui/components/IconTile";
import { ListGroup } from "../../../../ui/components/ListGroup";
import { SectionHeader } from "../../../../ui/components/SectionHeader";
import { ToggleRow } from "../../../../ui/components/ToggleRow";

export type NotificationsViewProps = {
  /** Whether notifications show the sender and a preview; undefined until read. */
  previews: boolean | undefined;
  saving: boolean;
  /** What the switch does, or why it did not change. */
  caption: string;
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
    </>
  );
}
