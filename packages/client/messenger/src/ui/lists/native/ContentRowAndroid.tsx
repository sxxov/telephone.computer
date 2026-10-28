import {
  AnimatedVisibility,
  Box,
  Checkbox,
  Column,
  EnterTransition,
  ExitTransition,
  LoadingIndicator,
  Icon as ComposeIcon,
  LinearProgressIndicator,
  ListItem,
  RadioButton,
  RNHostView,
  Row,
  Switch,
  Text as ComposeText,
} from "@expo/ui/jetpack-compose";
import {
  alpha,
  background,
  clickable,
  clip,
  Shapes,
  defaultMinSize,
  onSizeChanged,
  selectable,
  semantics,
  size,
  toggleable,
  width,
} from "@expo/ui/jetpack-compose/modifiers";
import type { ReactElement } from "react";
import { androidColor } from "../../primitives/nativeModifiers";
import { Badge } from "../../identity/Badge";
import { leadingView } from "../rowParts";
import { ArrivingSlot } from "./arrivingSlot";
import { Pending, useSubtitleBox } from "../../feedback/pending";
import { useLoaderVisible } from "../../feedback/useLoaderVisible";
import { tieLines } from "../../../lib/tie";
import { useNativeSymbol } from "../../symbols";
import type { SurfaceInfo } from "../../primitives/surfaceContext";
import type { Theme } from "../../theme/theme";
import { nativeFont } from "../../theme/typeStyles";
import { useTheme } from "../../theme/useTheme";
import { ComposeButtonPart } from "../../controls/native/ButtonAndroid";
import {
  markColor,
  progressDone,
  rowButtonLook,
  rowSpoken,
  titleColor,
  titleParts,
  type NativeRowProps,
} from "./contentRow";
import { useLeadingColumn, type LeadingColumn } from "./leadingColumn";
import { useTrailingUnder } from "./trailingUnder";
import { useGroupSurface } from "./groupSurface";

/** The colours of a choice control: the accent when chosen, the secondary tone when not. */
function choiceColors(theme: r<Theme>) {
  return {
    selected: androidColor(markColor(theme, true, false)),
    unselected: androidColor(markColor(theme, false, false)),
  };
}

/**
 * What leads the row, hosted: an avatar, a logo, or a symbol in its 40 dp
 * circle (ui.md 1.10), all one width; a row with nothing to lead in a group
 * whose other rows lead keeps that column empty, so its title starts on the
 * others' edge (AD0-74), unless it is a choice, whose title follows its mark
 * (AD1-24). A row that is off dims its picture (AD0-114).
 */
function leadingOf(
  row: r<NativeRowProps>,
  theme: r<Theme>,
  column: LeadingColumn,
  surface: r<SurfaceInfo>,
): ReactElement | null {
  const leading = row.leading;
  // A choice with nothing to lead ("Select all chats") has its title right after its mark, not a hole where an avatar would be (AD1-24).
  if (leading === undefined)
    return column === "none" || row.selection !== undefined ? null : (
      <Row modifiers={[size(theme.size.avatar.list, theme.size.avatar.list)]}>
        {null}
      </Row>
    );
  return (
    <RNHostView
      matchContents
      modifiers={
        row.disabled === true ? [alpha(theme.state.disabledOpacity)] : []
      }
    >
      {leadingView(leading, "list", { circled: true, surface })}
    </RNHostView>
  );
}

/** What leads the row, drawn on the group's card (`groupSurface`). */
function useLeading(row: r<NativeRowProps>, theme: r<Theme>) {
  return leadingOf(row, theme, useLeadingColumn(), useGroupSurface());
}

/**
 * The choice's mark leads the row (§0 R-5, R-12): Material's `RadioButton`
 * or `Checkbox`, drawn only; the row is the control.
 */
function markOf(row: r<NativeRowProps>, theme: r<Theme>): ReactElement | null {
  if (row.selection === undefined) return null;
  const selection = row.selection;
  const colors = choiceColors(theme);
  // The mark still being read is its ink, which cross-fades into the radio or checkbox when it is known.
  return (
    <ArrivingSlot
      pending={selection.pending === true}
      ink={() => (
        <RNHostView matchContents>
          <Pending.Mark />
        </RNHostView>
      )}
      words={() =>
        selection.kind === "multi" ? (
          <Checkbox
            value={selection.selected}
            enabled={row.disabled !== true}
            colors={{
              checkedColor: colors.selected,
              checkmarkColor: androidColor(theme.color.text.onAccent),
              uncheckedColor: colors.unselected,
            }}
          />
        ) : (
          <RadioButton
            selected={selection.selected}
            enabled={row.disabled !== true}
            colors={{
              selectedColor: colors.selected,
              unselectedColor: colors.unselected,
            }}
          />
        )
      }
      align="center"
    />
  );
}

/** A value still on its way (C146): its ink bar at the value's size. */
function valueInk(chars: number): ReactElement {
  // The words' own line sets the height: an unseen no-break space, the bar beside it.
  return (
    <Box contentAlignment="centerEnd">
      <ComposeText modifiers={[alpha(0)]}>{"\u00A0"}</ComposeText>
      <RNHostView matchContents>
        <Pending.Value chars={chars} />
      </RNHostView>
    </Box>
  );
}

/**
 * A value at the row's end, or its ink while it is on its way, before M3's chevron when the row opens a page. The
 * chevron is outside the slot that cross-fades, so it stays whole as the ink gives way to the words.
 */
function valueOf(
  trailing: r<
    | { kind: "value"; value: string; chevron?: boolean }
    | { kind: "pending"; chars: number; chevron?: boolean }
  >,
  theme: r<Theme>,
  chevron: r<ReactElement> | null,
): ReactElement {
  const slot = (
    <ArrivingSlot
      pending={trailing.kind === "pending"}
      ink={() => valueInk(trailing.kind === "pending" ? trailing.chars : 0)}
      words={() =>
        trailing.kind === "value" ? (
          <ComposeText>{trailing.value}</ComposeText>
        ) : null
      }
      align="centerEnd"
    />
  );
  if (trailing.chevron !== true || chevron === null) return slot;
  return (
    <Row
      verticalAlignment="center"
      horizontalArrangement={{ spacedBy: theme.spacing[2] }}
    >
      {slot}
      {chevron}
    </Row>
  );
}

/**
 * A subtitle's ink bar, drawn by Compose itself in the skeleton's ink at the bar's final size. It is not a hosted React
 * Native view: two rows that each led with a hosted symbol and showed a hosted subtitle bar put the main thread into a
 * requestLayout loop (`ExpoView.requestLayout` posting `measureAndLayout` inside the lazy list, 100 % of the thread, no
 * frame drawn, and every later link stayed on the previous screen; the catalogue's "Pending rows" page was the case, UL-72
 * rounds 4 to 6). The bar stands still: the one shimmer sweeps the bars that React Native draws.
 */
function SubtitleInk() {
  const theme = useTheme();
  const box = useSubtitleBox();
  return (
    <Box
      modifiers={[
        size(box.width, box.height),
        clip(Shapes.RoundedCorner(box.height / 2)),
        background(androidColor(theme.color.skeleton.ink)),
      ]}
    />
  );
}

/** A subtitle still on its way (C146): its ink bar beside the unseen words that set the line's height. */
function pendingSubtitle(): ReactElement {
  return (
    <Box contentAlignment="centerStart">
      <ComposeText
        style={nativeFont("supporting", "android")}
        modifiers={[alpha(0)]}
      >
        {"\u00A0"}
      </ComposeText>
      <SubtitleInk />
    </Box>
  );
}

/** M3's linear bar at the row's end: a share done, or moving while it cannot be told (`null`). */
function progressOf(value: number | null, theme: r<Theme>): ReactElement {
  return (
    <LinearProgressIndicator
      {...(value === null ? {} : { progress: value })}
      color={androidColor(theme.color.accent.fill)}
      trackColor={androidColor(theme.color.surface.screen.inset)}
      modifiers={[width(theme.size.control.progress)]}
    />
  );
}

/**
 * A busy row's mark (UL-73-SPACE-4): M3 Expressive's loading indicator at the trailing icon's size in the secondary tone,
 * which comes up only once the wait has lasted 300 ms and stays at least 500 ms (the loader's rule, `useLoaderVisible`),
 * fading in and out. Its room is always there, so the row does not change when it comes or goes.
 */
function BusyMark() {
  const theme = useTheme();
  const shown = useLoaderVisible(true);
  const room = theme.size.icon.row;
  const box = room.kind === "alone" ? room.glyph : theme.size.hit;
  return (
    <Box modifiers={[size(box, box)]}>
      <AnimatedVisibility
        visible={shown}
        enterTransition={EnterTransition.fadeIn()}
        exitTransition={ExitTransition.fadeOut()}
      >
        <LoadingIndicator
          color={androidColor(theme.color.text.secondary)}
          modifiers={[size(box, box)]}
        />
      </AnimatedVisibility>
    </Box>
  );
}

/**
 * What trails the row: a value, a count, a spinner or bar, M3's chevron, its button or a switch. From large text (`under`) a
 * value, bar or button is not at the row's end but under the words (`underOf`), so the title keeps the row's width and a
 * button keeps its words whole (LT-2); the spinner of a busy row stays at the end, the button's place under the words kept.
 */
function trailingOf(
  row: r<NativeRowProps>,
  theme: r<Theme>,
  chevron: r<ReactElement> | null,
  under: boolean,
): ReactElement | null {
  const trailing = row.trailing;
  if (row.busy === true) return <BusyMark />;
  if (under) return null;
  return trailingKindOf(row, trailing, theme, chevron);
}

/** One trailing kind, drawn at the row's end or under its words. */
function trailingKindOf(
  row: r<NativeRowProps>,
  trailing: NativeRowProps["trailing"],
  theme: r<Theme>,
  chevron: r<ReactElement> | null,
): ReactElement | null {
  switch (trailing?.kind) {
    case undefined:
      return null;
    case "value":
    case "pending":
      return valueOf(trailing, theme, chevron);
    case "badge":
      return (
        <RNHostView matchContents>
          <Badge count={trailing.count} />
        </RNHostView>
      );
    case "chevron":
      return chevron;
    case "progress":
      return progressDone(trailing.value)
        ? null
        : progressOf(trailing.value, theme);
    case "button":
      // The kit's small button (UL-11): M3 Expressive's tonal button, its glyph before its words, red for a loss.
      return row.placeholderFrame === undefined ? (
        <ComposeButtonPart look={rowButtonLook(trailing)} />
      ) : (
        // A placeholder's button reports its drawn size, which its skeleton's pill takes.
        <Box modifiers={[onSizeChanged(row.placeholderFrame)]}>
          <ComposeButtonPart look={rowButtonLook(trailing)} />
        </Box>
      );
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
  if (
    row.disabled === true ||
    row.busy === true ||
    row.selection?.pending === true
  )
    return [];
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

/** The leading slot: the choice's mark and what leads the row, side by side. */
function LeadingSlot(
  props: r<{
    mark: ReactElement | null;
    leading: ReactElement | null;
    gap: number;
  }>,
) {
  if (props.mark === null) return props.leading;
  if (props.leading === null) return props.mark;
  return (
    <Row
      verticalAlignment="center"
      horizontalArrangement={{ spacedBy: props.gap }}
    >
      {props.mark}
      {props.leading}
    </Row>
  );
}

/** The row's least height, when it has one (a row that takes a placeholder's place is as tall as it was). */
const leastHeight = (minHeight: number | undefined) =>
  minHeight === undefined ? [] : [defaultMinSize({ minHeight })];

/** The subtitle's line, or its ink while it is on its way: a line of ink at the line's final height (C146) that cross-fades into the words. */
function subtitleOf(row: r<NativeRowProps>): ReactElement | null {
  if (row.subtitle === undefined && row.subtitlePending !== true) return null;
  return (
    <ArrivingSlot
      pending={row.subtitle === undefined}
      ink={pendingSubtitle}
      words={() =>
        row.subtitle === undefined ? null : (
          <ComposeText style={nativeFont("supporting", "android")}>
            {tieLines(row.subtitle)}
          </ComposeText>
        )
      }
    />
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
  const chevron = useNativeSymbol("forward", "row", "secondary");
  const mark = markOf(props, theme);
  const words = titleParts(props);
  const leading = useLeading(props, theme);
  const under = useTrailingUnder(props);
  const end = (
    // The chevron's slot is the glyph's own box whether or not its image has loaded: the icon takes no room until its image is
    // drawn (it came a frame after its row and pushed the value 32 dp left), so its box is reserved in the row's first layout.
    <Row modifiers={[size(chevron.size, chevron.size)]}>
      {chevron.android === null ? null : (
        <ComposeIcon source={chevron.android} size={chevron.size} />
      )}
    </Row>
  );
  const trailing = trailingOf(props, theme, end, under);
  const underPart = under
    ? trailingKindOf(props, props.trailing, theme, end)
    : null;
  const subtitle = subtitleOf(props);
  return (
    <ListItem
      colors={{
        containerColor: "transparent",
        contentColor: androidColor(titleColor(theme, props)),
        supportingContentColor: androidColor(
          props.disabled === true
            ? theme.color.text.disabled
            : theme.color.text.secondary,
        ),
        trailingContentColor: androidColor(theme.color.text.secondary),
      }}
      modifiers={[
        ...pressOf(props),
        ...leastHeight(props.minHeight),
        semantics({ contentDescription: rowSpoken(props) }),
      ]}
    >
      <ListItem.HeadlineContent>
        <ComposeText
          // A text with a note inside it is sent as spans and one without as plain text, and `@expo/ui` clears the field a text no longer
          // sends: the native view takes `text` as non-null, rejects the clearing ("Cannot set prop 'text'", a red dev error, and in a
          // release build the stale words) when a push name arrives beside a number. Each form is its own view, so none is ever switched.
          key={words.note === null ? "words" : "words-and-note"}
          style={nativeFont("rowTitle", "android")}
          {...(props.lines === 1
            ? { maxLines: 1, overflow: "ellipsis" as const }
            : {})}
        >
          {words.words}
          {words.note === null ? null : (
            <ComposeText color={androidColor(theme.color.text.secondary)}>
              {` ${words.note}`}
            </ComposeText>
          )}
        </ComposeText>
      </ListItem.HeadlineContent>
      {(subtitle !== null || underPart !== null) && (
        <ListItem.SupportingContent>
          {underPart === null ? (
            subtitle
          ) : (
            // A value, bar or button under the words, at its own width and a small gap below them (LT-2; iOS's stack).
            <Column
              verticalArrangement={{ spacedBy: theme.spacing[1] }}
              horizontalAlignment="start"
            >
              {subtitle}
              {underPart}
            </Column>
          )}
        </ListItem.SupportingContent>
      )}
      {(mark !== null || leading !== null) && (
        <ListItem.LeadingContent>
          <LeadingSlot
            mark={mark}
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
