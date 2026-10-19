import { GROUP_NAME_MAX_LENGTH } from "@common/contracts/limits";
import {
  IconPicker,
  type IconChoice,
} from "../../../../ui/components/IconPicker";
import { IconTile } from "../../../../ui/components/IconTile";
import { useTheme } from "../../../../ui/theme/useTheme";
import { COLOR_OPTIONS, GLYPH_OPTIONS } from "../../icon";
import { FormCustom } from "../../../../ui/form/FormCustom";
import { FormField } from "../../../../ui/form/FormField";
import { FormRow } from "../../../../ui/form/FormRow";
import { FormScreen } from "../../../../ui/form/FormScreen";
import { FormSection } from "../../../../ui/form/FormSection";
import { SectionGap } from "../form/SectionGap";
import { StepFrame, StepProgressSection, useFrameBottom } from "./StepFrame";

export type DetailsViewProps = {
  name: string;
  onName: (name: string) => void;
  /** The icon chosen, or null for none. */
  icon: r<IconChoice> | null;
  onIcon: (icon: r<IconChoice> | null) => void;
  /**
   * The name of a creation this phone has not seen confirmed. While one
   * waits, trying again repeats that request, so the name cannot change.
   */
  pendingName: string | null;
  canContinue: boolean;
  onContinue: () => void;
};

const SHARING_NOTE =
  "To make memories, messages from these chats are processed on our servers and by OpenAI, then discarded. Only the memories are kept, and they're shared with the members you invite.";

function helperText(pendingName: string | null): string {
  return pendingName === null
    ? "Members see this name. You can change it any time."
    : `Creating “${pendingName}” was not confirmed. Trying again sends the same request, so only one Space is made.`;
}

/**
 * Step 2, a native form under the bar's large title: the Space's icon, its
 * name (labelled, with what members see), and what sharing it means. Continue
 * waits for a name.
 */
export function DetailsView(props: r<DetailsViewProps>) {
  const theme = useTheme();
  const bottom = useFrameBottom();
  return (
    <StepFrame
      primary={{
        label: "Continue",
        onPress: props.onContinue,
        disabled: !props.canContinue,
      }}
    >
      <FormScreen bottomInset={bottom}>
        <StepProgressSection step="details" />
        <SectionGap />
        <FormSection>
          <FormCustom>
            <IconPicker
              name={props.name}
              glyphs={GLYPH_OPTIONS}
              colors={COLOR_OPTIONS}
              value={props.icon}
              onChange={props.onIcon}
              layout={{ marginVertical: theme.space.md }}
            />
          </FormCustom>
        </FormSection>
        <SectionGap />
        <FormSection footer={helperText(props.pendingName)}>
          <FormField
            label="Space name"
            placeholder="e.g. Family"
            initial={props.name}
            onChange={props.onName}
            maxLength={GROUP_NAME_MAX_LENGTH}
            disabled={props.pendingName !== null}
            resetKey={props.pendingName === null ? 0 : 1}
          />
        </FormSection>
        <SectionGap />
        <FormSection>
          <FormRow
            title={SHARING_NOTE}
            leading={<IconTile icon="lock" tone="tint" />}
          />
        </FormSection>
      </FormScreen>
    </StepFrame>
  );
}
