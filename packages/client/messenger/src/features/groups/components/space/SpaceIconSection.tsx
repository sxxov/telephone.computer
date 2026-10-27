import {
  Callout,
  FormBlock,
  SpaceIcon,
  SpaceIconPicker,
  Stack,
  type SpaceIconChoice,
} from "../../../../ui";
import { type ReadyAccount } from "../../api";
import { useSetGroupIcon } from "../../hooks/useSetGroupIcon";
import { chooseIcon, COLOR_OPTIONS, GLYPH_OPTIONS, iconLook } from "../../icon";
import type { GroupItem } from "../../requests";
import { errorText } from "../../text";

/**
 * The Space's icon, at the top of its page (AD0-113): for its owner to
 * change, the kit's Space icon picker, the one Space Details has, with what
 * the change failed with under it; for everyone else the icon itself, at the
 * same size.
 */
export function SpaceIconSection(
  props: r<{ account: ReadyAccount; group: GroupItem }>,
) {
  const { group } = props;
  const set = useSetGroupIcon(props.account, group.groupId);
  if (group.role !== "owner" || group.status === "expired")
    return (
      <FormBlock>
        <Stack align="center">
          <SpaceIcon
            look={iconLook(group.icon)}
            name={group.name}
            size="header"
          />
        </Stack>
      </FormBlock>
    );
  // The choice shows at once; the Space's own icon follows once the server has it.
  const value: SpaceIconChoice | null = set.isPending
    ? (set.variables ?? null)
    : (group.icon ?? null);
  const failed = set.isError || set.data === "not_authorized";
  return (
    <>
      <FormBlock>
        <SpaceIconPicker
          name={group.name}
          glyphs={GLYPH_OPTIONS}
          colors={COLOR_OPTIONS}
          value={value}
          onChange={(choice) => chooseIcon(choice, (icon) => set.mutate(icon))}
        />
      </FormBlock>
      {failed && (
        <FormBlock>
          <Callout
            tone="destructive"
            body={
              set.isError
                ? errorText(set.error)
                : "Only the Space's owner can change its icon."
            }
          />
        </FormBlock>
      )}
    </>
  );
}
