import { IconButton } from "../controls/IconButton";
import type { IconName } from "../icons";
import { Stack } from "../primitives/Stack";
import { Text } from "../primitives/Text";
import type { ActionTone } from "../primitives/vocabulary";

/** An action on what is selected; its glyph is drawn, its label is what a screen reader says. */
type SelectionAction = {
  key: string;
  label: string;
  icon: IconName;
  tone?: ActionTone;
  onPress: () => void;
  disabled?: boolean;
};

export type SelectionBarProps = {
  /** What is selected: "3 selected". */
  title: string;
  actions: readonly SelectionAction[];
  /** Leaves selection mode. */
  onClose: () => void;
};

/**
 * The bar of selection mode: Android's contextual top bar, iOS's selection
 * toolbar. Stub: the close button, the count and the actions in a row;
 * UL-16 draws each platform's bar.
 */
export function SelectionBar(props: r<SelectionBarProps>) {
  return (
    <Stack direction="horizontal" gap="item" align="center" padding="item">
      <IconButton
        icon="close"
        accessibilityLabel="Cancel selection"
        emphasis="tertiary"
        onPress={props.onClose}
      />
      <Text textStyle="sectionHeader" layout={{ flex: "fill" }}>
        {props.title}
      </Text>
      {props.actions.map((action: r<SelectionAction>) => (
        <IconButton
          key={action.key}
          icon={action.icon}
          accessibilityLabel={action.label}
          emphasis="tertiary"
          onPress={action.onPress}
          {...(action.tone === undefined ? {} : { tone: action.tone })}
          {...(action.disabled === undefined
            ? {}
            : { disabled: action.disabled })}
        />
      ))}
    </Stack>
  );
}
