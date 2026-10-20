import type { ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { LIST, segmentCorners, type Segment } from "../theme/expressive";
import type { Sizes } from "../theme/scale";
import { useListSurface } from "../theme/surface";
import type { Theme, TokenName } from "../theme/theme";
import { useTheme } from "../theme/useTheme";
import { HIDDEN } from "./a11y";
import { Icon } from "./Icon";
import { pressFeedback } from "./press";
import { Text } from "./Text";

/** The space between Android rows, as the chat list leaves it. */
const ROW_GAP = 4;

/** Where an iOS divider starts: under the text, past what leads the row. */
export type DividerInset = keyof Sizes["inset"];

/**
 * The hairline under a row of a virtualized list on iOS, inset to the text, as
 * the chat list draws it. Android sets its rows apart by space, so it draws
 * none. It sits at the bottom of the row that holds it.
 * @deprecated Use `Row`, whose frame draws the hairline. Kept for the features that import it until their screen card moves them (UL-30).
 */
export function RowDivider(props: r<{ inset: DividerInset }>) {
  const theme = useTheme();
  if (theme.platform !== "ios") return null;
  return (
    <View
      {...HIDDEN}
      style={{
        position: "absolute",
        right: 0,
        bottom: 0,
        left: theme.size.inset[props.inset],
        height: StyleSheet.hairlineWidth,
        backgroundColor: theme.tokens.border,
      }}
    />
  );
}

/**
 * The space that sets the rows of a plain list apart on Android, the list's
 * `ItemSeparatorComponent`: 4 dp in a full-bleed list, M3's 2 dp between the
 * segments of a list group (`segmented`).
 * @deprecated Use `Row` with `segment`, or `ListSection`. Kept for the features that import it until their screen card moves them (UL-30).
 */
export function RowGap(props: r<{ segmented?: boolean }> = {}) {
  return (
    <View style={{ height: props.segmented === true ? LIST.gap : ROW_GAP }} />
  );
}

export type PlainRowProps = {
  title: string;
  subtitle?: string;
  /** An icon, an avatar or a tile before the text. */
  leading?: ReactNode;
  /** A disclosure chevron: the row opens a page. */
  chevron?: boolean;
  /** An action, in the accent colour: "View all messages…". */
  tinted?: boolean;
  /** A person or chat: a semibold title over a 15 pt subtitle, as tall as a chat row. */
  prominent?: boolean;
  disabled?: boolean;
  /** The iOS divider under the row, starting this far in; none for the last row of a section. */
  divider?: DividerInset;
  /**
   * Android: the row is a segment of an M3 Expressive list group, its place in
   * the group given: a surfaceContainer segment inside the screen margins,
   * with large corners outside the group and small ones between segments, 2 dp
   * from its neighbours (`RowGap segmented`). iOS ignores it.
   */
  segment?: Segment;
  onPress: () => void;
  /** What a screen reader says; by default the title and the subtitle. */
  accessibilityLabel?: string;
  accessibilityHint?: string;
};

function titleColor(props: r<PlainRowProps>): TokenName {
  if (props.disabled === true) return "disabledForeground";
  return props.tinted === true ? "primary" : "foreground";
}

/**
 * iOS: a prominent row is as tall as a chat row. Android: M3's heights by the
 * number of lines (56 and 72 dp), whatever leads the row, so a one-line row of
 * people is not padded out to a chat row's height.
 */
function minHeight(theme: r<Theme>, props: r<PlainRowProps>): number {
  if (theme.platform === "android")
    return props.subtitle === undefined ? LIST.oneLine : LIST.twoLine;
  if (props.prominent === true) return theme.size.rowProminent;
  return props.subtitle === undefined ? theme.size.row : theme.size.rowTall;
}

/** The segment around an Android row of a list group: it clips the ripple to its corners. */
function SegmentFrame(
  props: r<{ segment: Segment | undefined; children: ReactNode }>,
) {
  const theme = useTheme();
  // The fill follows the page under the list: lighter segments in Google's Settings look.
  const { segment } = useListSurface();
  if (theme.platform !== "android" || props.segment === undefined)
    return <>{props.children}</>;
  return (
    <View
      style={[
        {
          marginHorizontal: theme.space.lg,
          backgroundColor: segment,
          overflow: "hidden",
        },
        segmentCorners(props.segment),
      ]}
    >
      {props.children}
    </View>
  );
}

/**
 * One row of a virtualized list (search, memories, assignments, chats to
 * forward), the plain list the chat list is: full width on the page, the
 * platform's press feedback, a divider on iOS and no card around it. A short
 * static list is a native form instead, drawn by the platform.
 * @deprecated Use `Row` (`src/ui/lists`). Kept for the features that import it until their screen card moves them (UL-30).
 */
export function PlainRow(props: r<PlainRowProps>) {
  const theme = useTheme();
  const ios = theme.platform === "ios";
  const disabled = props.disabled === true;
  const prominent = props.prominent === true;
  const label =
    props.accessibilityLabel ??
    [props.title, props.subtitle]
      .filter((part: string | undefined) => part !== undefined)
      .join(", ");
  return (
    <SegmentFrame segment={props.segment}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        {...(props.accessibilityHint === undefined
          ? {}
          : { accessibilityHint: props.accessibilityHint })}
        accessibilityState={{ disabled }}
        disabled={disabled}
        onPress={props.onPress}
        {...pressFeedback(
          theme,
          {
            minHeight: minHeight(theme, props),
            flexDirection: "row",
            alignItems: "center",
            gap: ios ? 14 : LIST.between,
            paddingHorizontal: theme.space.lg,
            paddingVertical: ios ? theme.space.sm : LIST.vertical,
          },
          { row: true },
        )}
      >
        {props.leading}
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text
            role={prominent ? "headline" : "body"}
            color={titleColor(props)}
          >
            {props.title}
          </Text>
          {props.subtitle !== undefined && (
            <Text
              role={prominent || !ios ? "callout" : "caption"}
              color="mutedForeground"
            >
              {props.subtitle}
            </Text>
          )}
        </View>
        {props.chevron === true && (
          // Android: M3's 24 dp trailing icon in onSurfaceVariant.
          <Icon
            name="forward"
            size={ios ? 16 : 24}
            color={ios ? "subtle" : "mutedForeground"}
          />
        )}
        {props.divider !== undefined && <RowDivider inset={props.divider} />}
      </Pressable>
    </SegmentFrame>
  );
}
