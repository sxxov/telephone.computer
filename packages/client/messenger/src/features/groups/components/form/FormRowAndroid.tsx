import {
  Checkbox,
  CircularProgressIndicator,
  Icon as ComposeIcon,
  ListItem,
  RNHostView,
  Text as ComposeText,
  TextButton,
} from "@expo/ui/jetpack-compose";
import {
  clickable,
  padding,
  semantics,
} from "@expo/ui/jetpack-compose/modifiers";
import { androidColor } from "../../../../ui/components/nativeModifiers";
import { useNativeSymbol } from "../../../../ui/symbols";
import type { Theme } from "../../../../ui/theme/theme";
import { useTheme } from "../../../../ui/theme/useTheme";
import { rowLabel, type FormRowProps, type RowButton } from "./rows";

/** The glyph before a text button's label, as Material draws it. */
const GLYPH = 18;

/** The headline's colour: the row's tone, or the quiet colour of a switched-off row. */
function headlineColor(theme: r<Theme>, props: r<FormRowProps>): string {
  const { tokens } = theme;
  if (props.disabled === true) return androidColor(tokens.disabledForeground);
  if (props.tone === "destructive") return androidColor(tokens.destructive);
  return androidColor(
    props.tone === "tint" ? tokens.primary : tokens.foreground,
  );
}

/**
 * The row's own button: Material's text button with its words (and its glyph
 * before them when it has one), in the primary colour or red when it loses
 * something. Material grows its touch target to 48 dp, and a screen reader
 * says `accessibilityLabel` when the words are not enough.
 */
function EndButton(props: r<{ button: RowButton }>) {
  const { button } = props;
  const { tokens, space } = useTheme();
  const off = button.disabled === true;
  const ink = off
    ? "disabledForeground"
    : button.destructive === true
      ? "destructive"
      : "primary";
  const symbol = useNativeSymbol(button.icon ?? "add", GLYPH, ink);
  return (
    <TextButton
      onClick={button.onPress}
      enabled={!off}
      colors={{
        contentColor:
          button.destructive === true ? tokens.destructive : tokens.primary,
        disabledContentColor: tokens.disabledForeground,
      }}
      modifiers={[
        semantics({
          contentDescription: button.accessibilityLabel ?? button.label,
        }),
      ]}
    >
      {button.icon !== undefined && symbol.android !== null && (
        <ComposeIcon
          source={symbol.android}
          size={GLYPH}
          modifiers={[padding(0, 0, space.xs, 0)]}
        />
      )}
      <ComposeText maxLines={1} overflow="ellipsis">
        {button.label}
      </ComposeText>
    </TextButton>
  );
}

/** What sits at the end of the row: its button, its value, a spinner or the checkbox of a pick. */
function Trailing(props: r<FormRowProps>) {
  const { tokens } = useTheme();
  if (props.button !== undefined) return <EndButton button={props.button} />;
  if (props.busy === true)
    return <CircularProgressIndicator color={androidColor(tokens.primary)} />;
  if (props.selected !== undefined)
    // No change handler: the row is the button, so a tap anywhere on it picks.
    return (
      <Checkbox
        value={props.selected}
        enabled={props.disabled !== true}
        colors={{
          checkedColor: tokens.primary,
          checkmarkColor: tokens.primaryForeground,
          uncheckedColor: tokens.mutedForeground,
        }}
      />
    );
  if (props.value === undefined) return null;
  return <ComposeText>{props.value}</ComposeText>;
}

/**
 * A row on Android: Material 3's `ListItem`, on the transparent container the
 * form's section gives its rounded segment. A row with a press handler is
 * clickable over its whole width, and Material gives it its own ripple and
 * 48 dp height. A leading React Native view is hosted in the leading slot.
 */
export function AndroidRow(props: r<FormRowProps>) {
  const theme = useTheme();
  const { tokens } = theme;
  const pressable = props.onPress !== undefined && props.disabled !== true;
  const hasTrailing =
    props.button !== undefined ||
    props.busy === true ||
    props.selected !== undefined ||
    props.value !== undefined;
  return (
    <ListItem
      colors={{
        containerColor: "transparent",
        contentColor: headlineColor(theme, props),
        supportingContentColor: tokens.mutedForeground,
        trailingContentColor: tokens.mutedForeground,
      }}
      modifiers={[
        ...(pressable && props.onPress !== undefined
          ? [clickable(props.onPress)]
          : []),
        semantics({ contentDescription: rowLabel(props) }),
      ]}
    >
      <ListItem.HeadlineContent>
        <ComposeText>{props.title}</ComposeText>
      </ListItem.HeadlineContent>
      {props.subtitle !== undefined && (
        <ListItem.SupportingContent>
          <ComposeText>{props.subtitle}</ComposeText>
        </ListItem.SupportingContent>
      )}
      {props.leading !== undefined && (
        <ListItem.LeadingContent>
          <RNHostView matchContents>{props.leading}</RNHostView>
        </ListItem.LeadingContent>
      )}
      {hasTrailing && (
        <ListItem.TrailingContent>
          <Trailing {...props} />
        </ListItem.TrailingContent>
      )}
    </ListItem>
  );
}
