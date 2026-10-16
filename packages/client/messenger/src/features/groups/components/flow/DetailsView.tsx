import { ScrollView, View } from "react-native";
import { GlassCard } from "../../../../ui/components/GlassCard";
import { Icon } from "../../../../ui/components/Icon";
import {
  IconPicker,
  type IconChoice,
} from "../../../../ui/components/IconPicker";
import { Text } from "../../../../ui/components/Text";
import { FieldRow } from "../../../../ui/components/FieldRow";
import { ListGroup } from "../../../../ui/components/ListGroup";
import { GROUP_NAME_MAX_LENGTH } from "@common/contracts/limits";
import { useTheme } from "../../../../ui/theme/useTheme";
import { COLOR_OPTIONS, GLYPH_OPTIONS } from "../../icon";
import { StepFrame, StepHeading, useFrameInsets } from "./StepFrame";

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
  onBack: () => void;
};

const SHARING_NOTE =
  "Memories from the chats you add are shared with the members you invite. Raw messages never leave your phone.";

function helperText(pendingName: string | null): string {
  return pendingName === null
    ? "Members see this name. You can change it any time."
    : `Creating “${pendingName}” was not confirmed. Trying again sends the same request, so only one Space is made.`;
}

/**
 * Step 2: the Space's icon and name, and what sharing it means. Continue
 * waits for a name.
 */
export function DetailsView(props: r<DetailsViewProps>) {
  const theme = useTheme();
  const inset = useFrameInsets();
  return (
    <StepFrame
      title="Space Details"
      leading={{ label: "Back", icon: "back", onPress: props.onBack }}
      primary={{
        label: "Continue",
        onPress: props.onContinue,
        disabled: !props.canContinue,
      }}
    >
      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{
          paddingTop: inset.top,
          paddingBottom: inset.bottom,
        }}
      >
        <StepHeading title="Space Details" step="details" />
        <IconPicker
          name={props.name}
          glyphs={GLYPH_OPTIONS}
          colors={COLOR_OPTIONS}
          value={props.icon}
          onChange={props.onIcon}
          layout={{ marginTop: theme.space.xxl }}
        />
        <View
          style={{
            marginTop: theme.space.lg,
            marginHorizontal: theme.space.lg,
          }}
        >
          <ListGroup footer={helperText(props.pendingName)}>
            <FieldRow
              stacked
              label="Space name"
              value={props.name}
              onChangeText={props.onName}
              placeholder="e.g. Family"
              kind="title"
              maxLength={GROUP_NAME_MAX_LENGTH}
              disabled={props.pendingName !== null}
            />
          </ListGroup>
        </View>
        <GlassCard
          layout={{
            marginTop: theme.space.xxl,
            marginHorizontal: theme.space.lg,
          }}
        >
          <View style={{ flexDirection: "row", gap: theme.space.md }}>
            <Icon name="lock" color="tint" />
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text role="callout">{SHARING_NOTE}</Text>
            </View>
          </View>
        </GlassCard>
      </ScrollView>
    </StepFrame>
  );
}
