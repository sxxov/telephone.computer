import type { SourceNetwork } from "@common/contracts/source";
import type { ReactNode } from "react";
import { View, useWindowDimensions } from "react-native";
import { Chip } from "../../controls/Chip";
import { NetworkBadge } from "../../identity/NetworkBadge";
import { RowFrame } from "../../lists/rowFrame";
import { useSegment } from "../../lists/segment";
import { Icon } from "../../primitives/Icon";
import { Text } from "../../primitives/Text";
import { Touchable } from "../../primitives/Touchable";
import type { Segment } from "../../primitives/vocabulary";
import { memoryRowMetrics, rowMetrics } from "../../theme/rows";
import type { Theme } from "../../theme/theme";
import { useTheme } from "../../theme/useTheme";

export type MemoryRowProps = {
  /** The memory's words. */
  text: string;
  /** Whose it is, as a quiet chip: "Yours", "Shared by Mei". Left out where the list says whose they are. */
  owner?: string;
  /** Where it comes from, after the chip: the chat's name and day ("Tan family · 12 Oct"), with its network's badge. */
  source?: { title: string; network?: SourceNetwork };
  /** The Space it is shared in: "Family Space". */
  space?: string;
  /** A newer memory replaced it: its words are struck through, with this under them ("Replaced by …"). */
  replacedBy?: string;
  /** It is no longer used, and why ("No longer used: a message it cites was deleted."): its words quiet, this in the destructive tone. */
  invalid?: string;
  /** How many messages it cites ("2 sources"), at the end of its last line with a chevron: pressing the row opens them. */
  sources?: string;
  /**
   * `row` (the default): one memory of a list, in Body. `heading`: the top
   * of its Sources sheet, its words in the heading style.
   */
  size?: "row" | "heading";
  /** Its words' lines at most; all of them by default. */
  lines?: number;
  /** Its place in a group; a `ListSection` gives it to its rows. */
  segment?: Segment;
  onPress?: () => void;
  /** By default a screen reader reads its words, owner, source, Space and sources. */
  accessibilityLabel?: string;
};

/** What a screen reader says for the whole row by default. */
function spoken(props: r<MemoryRowProps>): string {
  return [
    props.replacedBy === undefined ? props.text : `${props.text}, replaced`,
    props.replacedBy,
    props.invalid,
    props.owner,
    props.source?.title,
    props.space,
    props.sources,
  ]
    .filter((part: string | undefined) => part !== undefined && part !== "")
    .join(". ");
}

/** A line of quiet words after what says what they are (a glyph, a badge). */
function Fact(props: r<{ gap: number; lead: ReactNode; text: string }>) {
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: props.gap,
        flexShrink: 1,
      }}
    >
      {props.lead}
      <View style={{ flexShrink: 1 }}>
        <Text textStyle="supporting" tone="secondary" lines={2}>
          {props.text}
        </Text>
      </View>
    </View>
  );
}

/** The owner chip, then where the memory comes from. */
function Origin(props: r<{ theme: Theme; row: MemoryRowProps }>) {
  const { theme, row } = props;
  const source = row.source;
  if (row.owner === undefined && source === undefined) return null;
  return (
    <View
      style={{
        flexDirection: "row",
        flexWrap: "wrap",
        alignItems: "center",
        gap: theme.layout.item,
      }}
    >
      {row.owner === undefined ? null : <Chip label={row.owner} />}
      {source === undefined ? null : (
        <Fact
          gap={theme.layout.item}
          text={source.title}
          lead={
            source.network === undefined ? null : (
              <NetworkBadge network={source.network} decorative />
            )
          }
        />
      )}
    </View>
  );
}

/** The last line: the Space it is shared in, and how many messages it cites with the chevron. */
function Footer(props: r<{ theme: Theme; row: MemoryRowProps }>) {
  const { theme, row } = props;
  if (row.space === undefined && row.sources === undefined) return null;
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
        gap: theme.layout.item,
      }}
    >
      {row.space === undefined ? (
        <View />
      ) : (
        <Fact
          gap={theme.layout.item}
          text={row.space}
          lead={<Icon name="space" size="supporting" tone="secondary" />}
        />
      )}
      {row.sources === undefined ? null : (
        <View style={{ flexDirection: "row", alignItems: "center" }}>
          <Text textStyle="supporting" tone="secondary">
            {row.sources}
          </Text>
          <Icon name="forward" size="supporting" tone="tertiary" />
        </View>
      )}
    </View>
  );
}

/** The memory's words, struck through with what replaced them under them once a newer memory did. */
function Words(props: r<{ theme: Theme; row: MemoryRowProps }>) {
  const { theme, row } = props;
  const replaced = row.replacedBy !== undefined;
  const quiet = replaced || row.invalid !== undefined;
  return (
    <View style={{ gap: theme.layout.item }}>
      <Text
        textStyle={row.size === "heading" ? "heading" : "body"}
        tone={quiet ? "secondary" : "default"}
        struck={replaced}
        {...(row.lines === undefined ? {} : { lines: row.lines })}
      >
        {row.text}
      </Text>
      {row.replacedBy === undefined ? null : (
        <Fact
          gap={theme.layout.item}
          text={row.replacedBy}
          lead={<Icon name="replacedBy" size="supporting" tone="secondary" />}
        />
      )}
      {row.invalid === undefined ? null : (
        <Text textStyle="supporting" tone="destructive">
          {row.invalid}
        </Text>
      )}
    </View>
  );
}

/** The row's lines inside its padding, with room between them (R3-24). */
function Body(
  props: r<{ theme: Theme; row: MemoryRowProps; padding: number }>,
) {
  const { theme, row } = props;
  const room = memoryRowMetrics(theme);
  return (
    <View
      style={{
        paddingHorizontal: props.padding,
        paddingVertical: room.paddingV,
        gap: room.gap,
      }}
    >
      <Words theme={theme} row={row} />
      <Origin theme={theme} row={row} />
      <Footer theme={theme} row={row} />
    </View>
  );
}

/**
 * One memory, the same in Search, Sources and the memory sheet (DC-25,
 * ui.md 3.6, 3.8): its words in Body (struck through, with what replaced
 * them, once a newer memory did; quiet, with why, once it is no longer
 * used), whose it is as a quiet chip with the chat
 * and day it comes from and that chat's network badge, the Space it is
 * shared in, and how many messages it cites with a chevron. It is drawn on
 * `Row`'s frame from the list roles: a segment of its group, lighter than
 * what the group sits on (§0 R-1, in a sheet too), with the row's press
 * highlight; at the top of its Sources sheet (`heading`) its words take the
 * heading style.
 */
export function MemoryRow(props: r<MemoryRowProps>) {
  const theme = useTheme();
  const { width } = useWindowDimensions();
  const segment = useSegment(props.segment);
  const metrics = rowMetrics(
    theme,
    "setting",
    { lines: 2, leading: undefined },
    width,
  );
  const label = props.accessibilityLabel ?? spoken(props);
  const body = <Body theme={theme} row={props} padding={metrics.paddingH} />;
  return (
    <RowFrame theme={theme} metrics={metrics} segment={segment}>
      {props.onPress === undefined ? (
        <View accessible accessibilityLabel={label}>
          {body}
        </View>
      ) : (
        <Touchable
          onPress={props.onPress}
          feedback="row"
          accessibilityLabel={label}
        >
          {body}
        </Touchable>
      )}
    </RowFrame>
  );
}
