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
import { FormPlain } from "../../../../ui/form/FormPlain";
import { FormRow } from "../../../../ui/form/FormRow";
import { FormScreen } from "../../../../ui/form/FormScreen";
import { FormSection } from "../../../../ui/form/FormSection";
import { FormTextField } from "../../../../ui/form/FormTextField";
import { PlainNote } from "./PlainNote";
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
 * Android, in M3 Expressive: the Space's icon on the page in its 9-sided
 * cookie (ui.md 1.10), the name as Material's outlined field with what members
 * see as its supporting text, and what sharing means as a note under it, with
 * no cards around any of them.
 */
function AndroidDetails(props: r<DetailsViewProps>) {
  const theme = useTheme();
  return (
    <>
      <FormPlain>
        <IconPicker
          name={props.name}
          glyphs={GLYPH_OPTIONS}
          colors={COLOR_OPTIONS}
          value={props.icon}
          onChange={props.onIcon}
          shape={{ role: "space" }}
          layout={{ marginTop: theme.space.xxl }}
        />
      </FormPlain>
      <FormSection fields>
        <FormTextField
          label="Space name"
          placeholder="e.g. Family"
          value={props.name}
          onChange={props.onName}
          kind="name"
          maxLength={GROUP_NAME_MAX_LENGTH}
          disabled={props.pendingName !== null}
          supporting={helperText(props.pendingName)}
        />
      </FormSection>
      <FormPlain>
        <PlainNote icon="lock" text={SHARING_NOTE} />
      </FormPlain>
    </>
  );
}

/** iOS: the form's own sections, the icon in a row, the labelled name field and the note as a row. */
function IosDetails(props: r<DetailsViewProps>) {
  const theme = useTheme();
  return (
    <>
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
      <FormSection>
        <FormRow
          title={SHARING_NOTE}
          leading={<IconTile icon="lock" tone="tint" />}
        />
      </FormSection>
    </>
  );
}

/**
 * Step 2, a native form under the bar: the Space's icon, its name (labelled,
 * with what members see), and what sharing it means. Continue waits for a
 * name. The kit's sections space the groups themselves (24 dp on Android).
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
        {theme.platform === "android" ? (
          <AndroidDetails {...props} />
        ) : (
          <IosDetails {...props} />
        )}
      </FormScreen>
    </StepFrame>
  );
}
