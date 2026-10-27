import {
  Callout,
  Sheet,
  SpaceIconPicker,
  Stack,
  type SpaceIconChoice,
} from "../../../../ui";
import { type ReadyAccount } from "../../api";
import { useSetGroupIcon } from "../../hooks/useSetGroupIcon";
import { chooseIcon, COLOR_OPTIONS, GLYPH_OPTIONS } from "../../icon";
import type { GroupItem } from "../../requests";
import { errorText } from "../../text";

/**
 * The Space's icon to change, for its owner (AD0-113): the Space's page opens on its profile header, whose icon
 * carries the (+) that opens this sheet (R3-47), with the kit's Space icon picker, the one Space Details has, and
 * what the change failed with under it. The header behind the sheet shows the choice at once; the Space's own
 * icon follows once the server has it.
 */
export function SpaceIconSheet(
  props: r<{
    account: ReadyAccount;
    group: GroupItem;
    open: boolean;
    onDismiss: () => void;
  }>,
) {
  const { group } = props;
  const set = useSetGroupIcon(props.account, group.groupId);
  const value: SpaceIconChoice | null = set.isPending
    ? (set.variables ?? null)
    : (group.icon ?? null);
  const failed = set.isError || set.data === "not_authorized";
  return (
    <Sheet
      open={props.open}
      onDismiss={props.onDismiss}
      title="Space icon"
      detents={["large"]}
    >
      <Stack gap="item">
        <SpaceIconPicker
          name={group.name}
          glyphs={GLYPH_OPTIONS}
          colors={COLOR_OPTIONS}
          value={value}
          onChange={(choice) => chooseIcon(choice, (icon) => set.mutate(icon))}
        />
        {failed && (
          <Callout
            tone="destructive"
            body={
              set.isError
                ? errorText(set.error)
                : "Only the Space's owner can change its icon."
            }
          />
        )}
      </Stack>
    </Sheet>
  );
}
