import type { ReactNode } from "react";
import {
  View,
  useWindowDimensions,
  type AccessibilityActionEvent,
} from "react-native";
import { Badge } from "../identity/Badge";
import { ExpressiveShape } from "../identity/shape/ExpressiveShape";
import { Icon } from "../primitives/Icon";
import { Text } from "../primitives/Text";
import { Touchable } from "../primitives/Touchable";
import type { Segment } from "../primitives/vocabulary";
import { rowMetrics, type RowDensity } from "../theme/rows";
import type { Theme } from "../theme/theme";
import { useTheme } from "../theme/useTheme";
import type {
  RowContent,
  TrailingButton,
  TrailingChevron,
  TrailingValue,
} from "./RowContent";
import { RowFrame } from "./rowFrame";
import { useRowFill, useSegment } from "./segment";
import { leadingView, trailingParts } from "./rowParts";
import { Pending } from "../feedback/pending";
import { SelectionMark } from "./SelectionMark";
import { TitleAccount } from "./TitleAccount";
import { SwipeRow, swipeOrder, type SwipeAction } from "./SwipeRow";

/** What sits at the row's top end and under it, in a chat or a person's row. */
type RowMeta = { time?: string; badge?: number };

/** Words of a subtitle; `marked` ones stand out in the strong weight: the words a search found. */
export type RowTextPart = { text: string; marked?: boolean };

export type RowProps = Omit<RowContent, "trailing" | "subtitle"> & {
  /** A second line under the title, in the secondary tone; as parts, some of its words marked. */
  subtitle?: string | readonly RowTextPart[];
  /** How tall a row is and what leads it: a chat (a large avatar, two lines), a person, or a setting. */
  density: RowDensity;
  /** The account the row is on, after the note, shown whole or not at all (AD0-53). */
  titleAccount?: string;
  /** The subtitle's first words, set apart from the rest: the sender of a group chat's newest message. */
  subtitleLead?: string;
  trailing?: TrailingValue | TrailingChevron | TrailingButton;
  meta?: RowMeta;
  /** The subtitle's lines at most. */
  lines?: 1 | 2;
  swipe?: readonly SwipeAction[];
  /** Its place in a group, for the group's corners and dividers; a `ListSection` gives it to its rows. */
  segment?: Segment;
  onPress?: () => void;
  disabled?: boolean;
  /** By default a screen reader reads the title, the subtitle and the meta. */
  accessibilityLabel?: string;
};

/** A subtitle's words, whole. */
function wordsOf(
  subtitle: r<string | readonly RowTextPart[]> | undefined,
): string | undefined {
  if (subtitle === undefined || typeof subtitle === "string") return subtitle;
  return subtitle.map((part: r<RowTextPart>) => part.text).join("");
}

/** A subtitle's words as drawn: marked parts in the strong weight. */
function drawnWords(subtitle: r<string | readonly RowTextPart[]>) {
  if (typeof subtitle === "string") return subtitle;
  return subtitle.map((part: r<RowTextPart>, index: number) =>
    part.marked === true ? (
      <Text key={index} textStyle="supporting" tone="default" strong>
        {part.text}
      </Text>
    ) : (
      part.text
    ),
  );
}

/** What a screen reader says for a row by default: its title, subtitle and time. */
function spoken(props: r<RowProps>): string {
  return [props.title, wordsOf(props.subtitle), props.meta?.time]
    .filter((part: string | undefined) => part !== undefined)
    .join(", ");
}

/** The title's tone: quiet when the row is off, red when it loses something. */
function titleTone(row: r<RowProps>): "tertiary" | "destructive" | "default" {
  if (row.disabled === true) return "tertiary";
  return row.tone === "destructive" ? "destructive" : "default";
}

/** Something new behind the row: its time then takes the accent, as a chat list marks an unread chat. */
function unread(row: r<RowProps>): boolean {
  return (row.meta?.badge ?? 0) > 0;
}

/** The title's line, with the time at its end in a chat or a person's row. */
function TitleLine(props: r<{ row: RowProps; strong: boolean; gap: number }>) {
  const { row } = props;
  const time = row.meta?.time;
  const badge = row.subtitle === undefined ? row.meta?.badge : undefined;
  const words = (
    <Text
      textStyle="rowTitle"
      lines={1}
      strong={props.strong}
      tone={titleTone(row)}
    >
      {row.title}
      {row.titleNote === undefined ? null : (
        <Text textStyle="rowTitle" tone="secondary">
          {` ${row.titleNote}`}
        </Text>
      )}
    </Text>
  );
  return (
    <View
      style={{ flexDirection: "row", alignItems: "center", gap: props.gap }}
    >
      <View style={{ flex: 1, minWidth: 0 }}>
        {row.titleAccount === undefined ? (
          words
        ) : (
          <TitleAccount
            words={words}
            account={row.titleAccount}
            of={`${row.title}${row.titleNote ?? ""}${row.titleAccount}`}
          />
        )}
      </View>
      {time === undefined ? null : (
        <Text textStyle="caption" tone={unread(row) ? "default" : "secondary"}>
          {time}
        </Text>
      )}
      {badge === undefined ? null : <Badge count={badge} />}
    </View>
  );
}

/** A subtitle's lead: in the label colour on iOS, as Messages and WhatsApp set a group's sender; Android keeps the line one grey (M3 supporting text). */
function leadTone(theme: r<Theme>): "default" | "secondary" {
  return theme.platform === "ios" ? "default" : "secondary";
}

/** The subtitle's line, with the count at its end. */
function SubtitleLine(props: r<{ theme: Theme; row: RowProps; gap: number }>) {
  const { row } = props;
  if (row.subtitle === undefined) return null;
  return (
    <View
      style={{ flexDirection: "row", alignItems: "center", gap: props.gap }}
    >
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text textStyle="supporting" tone="secondary" lines={row.lines ?? 1}>
          {row.subtitleLead === undefined ? null : (
            <Text textStyle="supporting" tone={leadTone(props.theme)}>
              {`${row.subtitleLead}: `}
            </Text>
          )}
          {drawnWords(row.subtitle)}
        </Text>
      </View>
      {row.meta?.badge === undefined ? null : <Badge count={row.meta.badge} />}
    </View>
  );
}

/**
 * Android's picked chat in selection mode (ui.md 1.10, AD0-65): the avatar's
 * place shows M3 Expressive's soft burst in the accent with a check, as
 * Google Messages marks a picked conversation.
 */
function PickedAvatar(props: r<{ size: number; theme: Theme }>) {
  return (
    <ExpressiveShape
      shape="softBurst"
      size={props.size}
      fill={props.theme.color.accent.fill}
    >
      <Icon name="check" size="row" tone="onAccent" />
    </ExpressiveShape>
  );
}

/** Whether a row's multiple choice is drawn on its avatar: Android's chat list in selection mode. */
function marksAvatar(theme: r<Theme>, row: r<RowProps>): boolean {
  return (
    theme.platform === "android" &&
    row.density === "chat" &&
    row.selection?.kind === "multi" &&
    row.leading?.kind === "avatar"
  );
}

/** The row's content in a line: its mark, what leads it, its two lines, and what trails it. */
function RowBody(props: r<{ theme: Theme; row: RowProps; width: number }>) {
  const { theme, row } = props;
  const metrics = rowMetrics(
    theme,
    row.density,
    { lines: row.subtitle === undefined ? 1 : 2, leading: row.leading?.kind },
    props.width,
  );
  const selection = row.selection;
  const onAvatar = marksAvatar(theme, row);
  const { fontScale } = useWindowDimensions();
  const trailing =
    row.trailing === undefined
      ? undefined
      : trailingParts(theme, row.trailing, row.title, fontScale);
  const mark =
    selection === undefined || onAvatar ? null : selection.pending === true ? (
      <Pending.Mark />
    ) : (
      <SelectionMark
        kind={selection.kind}
        selected={selection.selected}
        {...(row.disabled === undefined ? {} : { disabled: row.disabled })}
      />
    );
  return (
    <View
      style={{
        minHeight: metrics.minHeight,
        flexDirection: "row",
        alignItems: "center",
        gap: metrics.gap,
        paddingHorizontal: metrics.paddingH,
        paddingVertical: metrics.paddingV,
      }}
    >
      {mark}
      {onAvatar && selection?.selected === true ? (
        <PickedAvatar size={theme.size.avatar[metrics.avatar]} theme={theme} />
      ) : row.leading === undefined ? null : (
        leadingView(row.leading, metrics.avatar, {
          width: metrics.leadingWidth,
          circled: theme.platform === "android",
        })
      )}
      <View style={{ flex: 1, minWidth: 0 }}>
        <TitleLine row={row} strong={metrics.strong} gap={theme.layout.item} />
        <SubtitleLine theme={theme} row={row} gap={theme.layout.item} />
        {trailing?.under === undefined ? null : (
          <View
            style={{ alignSelf: "flex-start", paddingTop: theme.spacing[1] }}
          >
            {trailing.under}
          </View>
        )}
      </View>
      {trailing?.end}
    </View>
  );
}

/** The row's press, with its role and state for a screen reader: a choice reads as a radio or a checkbox. */
function Pressed(props: r<{ row: RowProps; children: ReactNode }>) {
  const { row } = props;
  // A choice whose state is still being read takes no press (`RowSelection.pending`).
  if (row.onPress === undefined || row.selection?.pending === true)
    return <>{props.children}</>;
  return (
    <Touchable
      onPress={row.onPress}
      feedback="row"
      {...(row.disabled === undefined ? {} : { disabled: row.disabled })}
      accessibilityLabel={row.accessibilityLabel ?? spoken(row)}
      {...(row.selection === undefined
        ? {}
        : {
            accessibilityRole:
              row.selection.kind === "single" ? "radio" : "checkbox",
            checked: row.selection.selected,
          })}
    >
      {props.children}
    </Touchable>
  );
}

/**
 * The swipe actions as a screen reader's custom actions, since it cannot
 * swipe: the same actions, in the same order.
 */
function Spoken(
  props: r<{ actions: readonly SwipeAction[]; children: ReactNode }>,
) {
  const ordered = swipeOrder(props.actions);
  return (
    <View
      accessibilityActions={ordered.map((action: r<SwipeAction>) => ({
        name: action.key,
        label: action.label,
      }))}
      onAccessibilityAction={(event: r<AccessibilityActionEvent>) =>
        ordered
          .find(
            (action: r<SwipeAction>) =>
              action.key === event.nativeEvent.actionName,
          )
          ?.onPress()
      }
    >
      {props.children}
    </View>
  );
}

/**
 * A row of a long, virtualised list (FlashList), drawn from the list roles at
 * its density (`theme/rows.ts`): a chat (the chat-row avatar, the time on the
 * title's line and the count on the preview's), a person, or a setting. Its
 * choice mark sits where §0 R-5 puts it. In a group it is a segment of the
 * group (`segment`, or its `ListSection`'s), else a full-bleed row with the
 * iOS hairline under its text. A swipe from its end shows its `swipe` actions.
 */
export function Row(props: r<RowProps>) {
  const theme = useTheme();
  const { width } = useWindowDimensions();
  const segment = useSegment(props.segment);
  const metrics = rowMetrics(
    theme,
    props.density,
    { lines: 1, leading: props.leading?.kind },
    width,
  );
  const pressed = (
    <Pressed row={props}>
      <RowBody theme={theme} row={props} width={width} />
    </Pressed>
  );
  const swipe = props.swipe ?? [];
  const fill = useRowFill(theme, segment !== undefined);
  return (
    <RowFrame theme={theme} metrics={metrics} segment={segment}>
      {swipe.length === 0 ? (
        pressed
      ) : (
        <Spoken actions={swipe}>
          <SwipeRow actions={swipe} fill={fill}>
            {pressed}
          </SwipeRow>
        </Spoken>
      )}
    </RowFrame>
  );
}
