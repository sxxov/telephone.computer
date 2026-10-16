import { IconTile } from "../../../../ui/components/IconTile";
import { ListGroup } from "../../../../ui/components/ListGroup";
import { ListRow } from "../../../../ui/components/ListRow";
import { RowAction } from "../../../../ui/components/RowAction";
import { SectionHeader } from "../../../../ui/components/SectionHeader";

const IDLE = "They load again when you open them.";

export type StorageViewProps = {
  /** What the cache holds now ("84.0 MB"); "" until known. */
  size: string;
  /** What the last clear freed, or "" before one ran. */
  result: string;
  /** No linked app has a cache to clear, or a clear is running. */
  disabled: boolean;
  onClear: () => void;
};

/** The photos and files read from the apps and kept on this phone, and the way to clear them. */
export function StorageGroup(props: r<StorageViewProps>) {
  return (
    <>
      <SectionHeader title="Storage" />
      <ListGroup
        inset="icon"
        {...(props.result === "" ? {} : { footer: props.result })}
      >
        <ListRow
          title="Cached photos and media"
          subtitle={props.size === "" ? IDLE : props.size}
          leading={<IconTile icon="photo" tone={{ kind: 5 }} />}
          trailing={
            <RowAction
              label="Clear"
              accessibilityLabel="Clear cached photos and media"
              disabled={props.disabled}
              onPress={props.onClear}
            />
          }
        />
      </ListGroup>
    </>
  );
}
