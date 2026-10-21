import { GROUP_NAME_MAX_LENGTH } from "@common/contracts/limits";
import {
  FlowPage,
  FormSection,
  SpaceIconPicker,
  TextField,
  type SpaceIconChoice,
} from "../../../../ui";
import { COLOR_OPTIONS, GLYPH_OPTIONS } from "../../icon";
import { stepOf } from "../../steps";

export type DetailsViewProps = {
  name: string;
  onName: (name: string) => void;
  /** The icon chosen, or null for none. */
  icon: r<SpaceIconChoice> | null;
  onIcon: (icon: r<SpaceIconChoice> | null) => void;
  /**
   * The name of a creation this phone has not seen confirmed. While one
   * waits, trying again repeats that request, so the name cannot change.
   */
  pendingName: string | null;
  canContinue: boolean;
  onContinue: () => void;
};

/** What sharing a Space's chats means (C136: only what the system does), in a callout (R3-48). */
const SHARING_NOTE =
  "To make memories, messages from these chats are processed on our servers and by OpenAI, then discarded. Only the memories are kept, and they're shared with the members you invite.";

function helperText(pendingName: string | null): string {
  return pendingName === null
    ? "Members see this name. You can change it any time."
    : `Creating “${pendingName}” was not confirmed. Trying again sends the same request, so only one Space is made.`;
}

/**
 * Step 2, "Space Details", a native form, the same on both platforms: the
 * Space's icon with the (+) that chooses one (R3-47), its name (labelled,
 * with what members see), and what sharing it means as a callout under the
 * field (R3-48). Continue waits for a name.
 */
export function DetailsView(props: r<DetailsViewProps>) {
  return (
    <FlowPage
      title="Space Details"
      step={stepOf("details")}
      form
      lead={
        <SpaceIconPicker
          name={props.name}
          glyphs={GLYPH_OPTIONS}
          colors={COLOR_OPTIONS}
          value={props.icon}
          onChange={props.onIcon}
        />
      }
      callout={{ icon: "lock", body: SHARING_NOTE }}
      action={{
        primary: {
          label: "Continue",
          onPress: props.onContinue,
          disabled: !props.canContinue,
        },
      }}
    >
      <FormSection fields>
        <TextField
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
    </FlowPage>
  );
}
