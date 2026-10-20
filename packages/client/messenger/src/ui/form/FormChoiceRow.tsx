import {
  ListItem,
  RadioButton,
  Text as ComposeText,
} from "@expo/ui/jetpack-compose";
import { selectable, semantics } from "@expo/ui/jetpack-compose/modifiers";
import { androidColor } from "../components/nativeModifiers";
import { useTheme } from "../theme/useTheme";
import { FormRow } from "./FormRow";

export type FormChoiceRowProps = {
  title: string;
  /** Lines under the title, in the quiet colour; a line break starts a new line. */
  subtitle: string;
  /** Android: short text at the end of the row, such as a price, in titleMedium. iOS ignores it. */
  value?: string;
  selected: boolean;
  onPress: () => void;
  accessibilityLabel: string;
};

function AndroidChoice(props: r<FormChoiceRowProps>) {
  const { tokens } = useTheme();
  return (
    <ListItem
      colors={{
        // The chosen option takes the container colour, a step darker than the segments, as a menu's chosen item
        // does (ui.md 1.10), so the choice reads at a glance as well as by its radio; text on that fill is the label
        // colour (ui.md 1.9).
        containerColor: props.selected ? tokens.container : "transparent",
        contentColor: androidColor(tokens.foreground),
        supportingContentColor: props.selected
          ? tokens.foreground
          : tokens.mutedForeground,
        trailingContentColor: tokens.foreground,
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
      {props.value !== undefined && (
        <ListItem.TrailingContent>
          <ComposeText style={{ typography: "titleMedium" }}>
            {props.value}
          </ComposeText>
        </ListItem.TrailingContent>
      )}
    </ListItem>
  );
}

/**
 * One option of a single choice in a native form, such as a plan (C137: "this
 * should be a radio"). Android: M3's radio button at the start of the list
 * item, the whole row selectable as a radio for TalkBack (ui.md 1.10). iOS has
 * no radio button: the system's single choice in a list, a check mark at the
 * end of the picked row. Folded from the groups feature (DR-08).
 * @deprecated Use `FormRow` with a `single` selection. Kept for the features that import it until their screen card moves them (UL-30).
 */
export function FormChoiceRow(props: r<FormChoiceRowProps>) {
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
