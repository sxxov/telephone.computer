import {
  Checkbox,
  CircularProgressIndicator,
  Icon as ComposeIcon,
  ListItem,
  RadioButton,
  RNHostView,
  Row,
  Switch,
  Text as ComposeText,
  TextButton,
} from "@expo/ui/jetpack-compose";
import {
  clickable,
  selectable,
  semantics,
  toggleable,
} from "@expo/ui/jetpack-compose/modifiers";
import type { ReactElement } from "react";
import { androidColor } from "../components/nativeModifiers";
import { Badge } from "../identity/Badge";
import type { TrailingButton } from "../lists/RowContent";
import { leadingView } from "../lists/rowParts";
import { useNativeSymbol } from "../symbols";
import type { Theme } from "../theme/theme";
import { nativeFont } from "../theme/typeStyles";
import { useTheme } from "../theme/useTheme";
import {
  markColor,
  rowSpoken,
  titleColor,
  type NativeRowProps,
} from "./contentRow";

/** The colours of a choice control: the accent when chosen, the secondary tone when not. */
function choiceColors(theme: r<Theme>) {
  return {
    selected: androidColor(markColor(theme, true, false)),
    unselected: androidColor(markColor(theme, false, false)),
  };
}

/** What leads the row, hosted: an avatar, a logo, or a symbol in its 40 dp circle (ui.md 1.10). */
function leadingOf(row: r<NativeRowProps>): ReactElement | null {
  const leading = row.leading;
  if (leading === undefined) return null;
  return (
    <RNHostView matchContents>
      {leadingView(leading, "list", { circled: true })}
    </RNHostView>
  );
}

/** A radio leads the row (§0 R-5): Material's `RadioButton`, drawn only; the row is the control. */
function radioOf(row: r<NativeRowProps>, theme: r<Theme>): ReactElement | null {
  if (row.selection?.kind !== "single") return null;
  const colors = choiceColors(theme);
  return (
    <RadioButton
      selected={row.selection.selected}
      enabled={row.disabled !== true}
      colors={{
        selectedColor: colors.selected,
        unselectedColor: colors.unselected,
      }}
    />
  );
}

/** The row's own button: Material's text button, red when it loses something. */
function EndButton(props: r<{ button: TrailingButton; theme: Theme }>) {
  const { button, theme } = props;
  const off = button.disabled === true || button.busy === true;
  return (
    <TextButton
      onClick={button.onPress}
      enabled={!off}
      colors={{
        contentColor: androidColor(
          button.tone === "destructive"
            ? theme.color.status.destructive
            : theme.color.text.primary,
        ),
        disabledContentColor: androidColor(theme.color.text.disabled),
      }}
      modifiers={[
        semantics({
          contentDescription: button.accessibilityLabel ?? button.label,
        }),
      ]}
    >
      <ComposeText maxLines={1} overflow="ellipsis">
        {button.label}
      </ComposeText>
    </TextButton>
  );
}

/** What trails the row: a value, a count, a spinner, M3's chevron, its button, a switch or a checkbox. */
function trailingOf(
  row: r<NativeRowProps>,
  theme: r<Theme>,
  chevron: r<ReactElement> | null,
): ReactElement | null {
  const trailing = row.trailing;
  const colors = choiceColors(theme);
  if (row.busy === true)
    return (
      <CircularProgressIndicator
        color={androidColor(theme.color.text.primary)}
      />
    );
  if (row.selection?.kind === "multi")
    return (
      <Checkbox
        value={row.selection.selected}
        enabled={row.disabled !== true}
        colors={{
          checkedColor: colors.selected,
          checkmarkColor: androidColor(theme.color.text.onAccent),
          uncheckedColor: colors.unselected,
        }}
      />
    );
  switch (trailing?.kind) {
    case undefined:
      return null;
    case "value":
      return <ComposeText>{trailing.value}</ComposeText>;
    case "badge":
      return (
        <RNHostView matchContents>
          <Badge count={trailing.count} />
        </RNHostView>
      );
    case "chevron":
      return chevron;
    case "button":
      return <EndButton button={trailing} theme={theme} />;
    case "switch":
      return (
        <Switch
          value={trailing.value}
          enabled={row.disabled !== true && trailing.disabled !== true}
        />
      );
  }
}

/** The row's press: a radio or checkbox for a choice, a switch for a switch row, else a click; none when it is off. */
function pressOf(row: r<NativeRowProps>) {
  const trailing = row.trailing;
  if (row.disabled === true || row.busy === true) return [];
  if (trailing?.kind === "switch") {
    if (trailing.disabled === true) return [];
    const { value, onChange } = trailing;
    return [toggleable(value, () => onChange(!value), { role: "switch" })];
  }
  if (row.onPress === undefined) return [];
  if (row.selection !== undefined)
    return [
      selectable(
        row.selection.selected,
        row.onPress,
        row.selection.kind === "single" ? "radioButton" : "checkbox",
      ),
    ];
  return [clickable(row.onPress)];
}

/** The leading slot: the radio and what leads the row, side by side. */
function LeadingSlot(
  props: r<{
    radio: ReactElement | null;
    leading: ReactElement | null;
    gap: number;
  }>,
) {
  if (props.radio === null) return props.leading;
  if (props.leading === null) return props.radio;
  return (
    <Row
      verticalAlignment="center"
      horizontalArrangement={{ spacedBy: props.gap }}
    >
      {props.radio}
      {props.leading}
    </Row>
  );
}

/**
 * A row of a native form on Android: Material 3's `ListItem` on the
 * transparent container its section's segment gives it, drawn by Compose
 * with its ripple, its 56 and 72 dp heights and its type. The whole row is
 * the control (a click, a radio, a checkbox or a switch), so TalkBack reads
 * its words with its state.
 */
export function AndroidContentRow(props: r<NativeRowProps>) {
  const theme = useTheme();
  const chevron = useNativeSymbol(
    "forward",
    theme.size.icon.row.glyph,
    "mutedForeground",
  );
  const radio = radioOf(props, theme);
  const leading = leadingOf(props);
  const trailing = trailingOf(
    props,
    theme,
    chevron.android === null ? null : (
      <ComposeIcon source={chevron.android} size={theme.size.icon.row.glyph} />
    ),
  );
  return (
    <ListItem
      colors={{
        containerColor: "transparent",
        contentColor: androidColor(titleColor(theme, props)),
        supportingContentColor: androidColor(theme.color.text.secondary),
        trailingContentColor: androidColor(theme.color.text.secondary),
      }}
      modifiers={[
        ...pressOf(props),
        semantics({ contentDescription: rowSpoken(props) }),
      ]}
    >
      <ListItem.HeadlineContent>
        <ComposeText style={nativeFont("rowTitle", "android")}>
          {props.title}
        </ComposeText>
      </ListItem.HeadlineContent>
      {props.subtitle !== undefined && (
        <ListItem.SupportingContent>
          <ComposeText style={nativeFont("supporting", "android")}>
            {props.subtitle}
          </ComposeText>
        </ListItem.SupportingContent>
      )}
      {(radio !== null || leading !== null) && (
        <ListItem.LeadingContent>
          <LeadingSlot
            radio={radio}
            leading={leading}
            gap={theme.layout.rowLeadingGap}
          />
        </ListItem.LeadingContent>
      )}
      {trailing !== null && (
        <ListItem.TrailingContent>{trailing}</ListItem.TrailingContent>
      )}
    </ListItem>
  );
}
