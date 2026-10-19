import { IconPicker } from "../../../../ui/components/IconPicker";
import { useTheme } from "../../../../ui/theme/useTheme";
import { type ReadyAccount } from "../../api";
import { useSetGroupIcon } from "../../hooks/useSetGroupIcon";
import { chooseIcon, COLOR_OPTIONS, GLYPH_OPTIONS } from "../../icon";
import type { GroupItem } from "../../requests";
import { errorText } from "../../text";
import { FormCustom } from "../../../../ui/form/FormCustom";
import { FormRow } from "../../../../ui/form/FormRow";
import { FormSection } from "../../../../ui/form/FormSection";

/** The picker's circle on the Space screen: smaller than in the new Space flow. */
const SIZE = 72;

/** The Space's icon for its owner to change; nothing for anyone else. */
export function SpaceIconSection(
  props: r<{ account: ReadyAccount; group: GroupItem }>,
) {
  const theme = useTheme();
  const { group } = props;
  const set = useSetGroupIcon(props.account, group.groupId);
  if (group.role !== "owner" || group.status === "expired") return null;
  // The choice shows at once; the Space's own icon follows once the server has it.
  const value = set.isPending ? (set.variables ?? null) : (group.icon ?? null);
  const failed = set.isError || set.data === "not_authorized";
  return (
    <FormSection title="Space icon">
      <FormCustom>
        <IconPicker
          name={group.name}
          glyphs={GLYPH_OPTIONS}
          colors={COLOR_OPTIONS}
          value={value}
          size={SIZE}
          shape={{ role: "space" }}
          onChange={(choice) => chooseIcon(choice, (icon) => set.mutate(icon))}
          layout={{ marginVertical: theme.space.md }}
        />
      </FormCustom>
      {failed && (
        <FormRow
          tone="destructive"
          title={
            set.isError
              ? errorText(set.error)
              : "Only the Space's owner can change its icon."
          }
        />
      )}
    </FormSection>
  );
}
