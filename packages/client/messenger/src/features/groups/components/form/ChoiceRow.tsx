import {
  ListItem,
  RadioButton,
  Text as ComposeText,
} from "@expo/ui/jetpack-compose";
import { selectable, semantics } from "@expo/ui/jetpack-compose/modifiers";
import { androidColor } from "../../../../ui/components/nativeModifiers";
import { FormRow } from "../../../../ui/form/FormRow";
import { useTheme } from "../../../../ui/theme/useTheme";

export type ChoiceRowProps = {
  title: string;
  subtitle: string;
  selected: boolean;
  onPress: () => void;
  accessibilityLabel: string;
};

function AndroidChoice(props: r<ChoiceRowProps>) {
  const { tokens } = useTheme();
  return (
    <ListItem
      colors={{
        containerColor: "transparent",
        contentColor: androidColor(tokens.foreground),
        supportingContentColor: tokens.mutedForeground,
      }}
      modifiers={[
        selectable(props.selected, props.onPress, "radioButton"),
        semantics({ contentDescription: props.accessibilityLabel }),
      ]}
    >
      <ListItem.LeadingContent>
        <RadioButton
          selected={props.selected}
          colors={{
            selectedColor: tokens.primary,
            unselectedColor: tokens.mutedForeground,
          }}
        />
      </ListItem.LeadingContent>
      <ListItem.HeadlineContent>
        <ComposeText>{props.title}</ComposeText>
      </ListItem.HeadlineContent>
      <ListItem.SupportingContent>
        <ComposeText>{props.subtitle}</ComposeText>
      </ListItem.SupportingContent>
    </ListItem>
  );
}

/**
 * One option of a single choice, such as a plan on All Plans (C137: "this should be a radio"): Material's radio
 * button at the start of the list item on Android, the row selectable as a radio for TalkBack; on iOS the system's
 * single choice in a list, a check mark at the end of the picked row (iOS has no radio button). A candidate for
 * the kit (DR-01, DR-08).
 */
export function ChoiceRow(props: r<ChoiceRowProps>) {
  if (useTheme().platform === "android") return <AndroidChoice {...props} />;
  return (
    <FormRow
      title={props.title}
      subtitle={props.subtitle}
      selected={props.selected}
      accessibilityLabel={props.accessibilityLabel}
      onPress={props.onPress}
    />
  );
}
