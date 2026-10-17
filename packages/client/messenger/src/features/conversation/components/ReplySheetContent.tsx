import type { ReactNode } from "react";
import { Pressable, View } from "react-native";
import { GlassSurface } from "../../../ui/components/GlassSurface";
import { Icon } from "../../../ui/components/Icon";
import { PillButton } from "../../../ui/components/PillButton";
import { pressFeedback } from "../../../ui/components/press";
import { SectionHeader } from "../../../ui/components/SectionHeader";
import { Text } from "../../../ui/components/Text";
import { HIT_TARGET } from "../../../ui/theme/scale";
import { useTheme } from "../../../ui/theme/useTheme";
import { slotStatusText, type SlotView } from "../../suggestions/slot";
import type { RepliedRow } from "../replied";
import { RepliedQuote } from "./RepliedQuote";

export type ReplySheetContentProps = {
  /** The real reply to the message, shown first; null when there is none. */
  replied: RepliedRow | null;
  view: SlotView;
  /** The refine row, drawn after the suggestions. */
  refine: ReactNode;
  /**
   * Only the refine row: the person is typing its prompt with the keyboard
   * up, which leaves room for little else.
   */
  compact: boolean;
  /** Puts a suggestion's text in the composer and closes the sheet; it never sends (C104). */
  onPick: (text: string) => void;
  onRetry: () => void;
};

/** One suggestion on glass: tapping it fills the composer. */
function OptionRow(props: r<{ text: string; onPick: (text: string) => void }>) {
  const theme = useTheme();
  return (
    <GlassSurface radius={theme.radius.card}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={props.text}
        accessibilityHint="Puts this reply in the message field"
        onPress={() => props.onPick(props.text)}
        {...pressFeedback(
          theme,
          {
            minHeight: HIT_TARGET,
            flexDirection: "row",
            alignItems: "center",
            gap: theme.space.md,
            paddingHorizontal: theme.space.lg,
            paddingVertical: theme.space.md,
          },
          { row: true },
        )}
      >
        <View style={{ flex: 1 }}>
          <Text role="body">{props.text}</Text>
        </View>
        <Icon name="insert" size={18} color="tint" />
      </Pressable>
    </GlassSurface>
  );
}

/** What stands in for the suggestions while there are none: the state in words, and Try again. */
function Status(props: r<{ view: SlotView; onRetry: () => void }>) {
  const theme = useTheme();
  const retry = props.view.kind === "unavailable" && props.view.retry;
  return (
    <GlassSurface radius={theme.radius.card}>
      <View
        accessibilityLiveRegion="polite"
        style={{
          minHeight: HIT_TARGET,
          flexDirection: "row",
          alignItems: "center",
          gap: theme.space.md,
          paddingHorizontal: theme.space.lg,
          paddingVertical: theme.space.sm,
        }}
      >
        <View style={{ flex: 1 }}>
          <Text role="callout" color="labelSecondary">
            {slotStatusText(props.view)}
          </Text>
        </View>
        {retry && (
          <PillButton
            variant="text"
            label="Try again"
            onPress={props.onRetry}
          />
        )}
      </View>
    </GlassSurface>
  );
}

function Suggestions(props: r<ReplySheetContentProps>) {
  const theme = useTheme();
  const { view } = props;
  // A reply kind a newer API added: nothing to show, nothing wrong.
  if (view.kind === "neutral") return null;
  return (
    <>
      <SectionHeader
        title="Suggested replies"
        icon="memory"
        layout={{
          marginTop: props.replied === null ? 0 : theme.space.lg,
        }}
      />
      <View style={{ gap: theme.space.sm }}>
        {view.kind === "options" ? (
          view.options.map((text: string, index: number) => (
            <OptionRow
              key={`${String(index)}:${text}`}
              text={text}
              onPick={props.onPick}
            />
          ))
        ) : (
          <Status view={view} onRetry={props.onRetry} />
        )}
      </View>
    </>
  );
}

/**
 * What the reply sheet holds, top to bottom: the real reply when there is one
 * ("<Name> already replied"), the suggested replies, and the refine row. No
 * option sends anything; each fills the composer. While the refine prompt is
 * typed with the keyboard up, it is the refine row alone.
 */
export function ReplySheetContent(props: r<ReplySheetContentProps>) {
  const theme = useTheme();
  const full = !props.compact;
  // The refine row keeps its place in the tree whether or not the rest shows, so it is not drawn anew (and its text kept) as the keyboard comes and goes.
  return (
    <View accessibilityLabel="Reply suggestions">
      {full && props.replied !== null && (
        <GlassSurface radius={theme.radius.card}>
          <View style={{ padding: theme.space.md }}>
            <RepliedQuote replied={props.replied} />
          </View>
        </GlassSurface>
      )}
      {full && <Suggestions {...props} />}
      <View style={{ marginTop: full ? theme.space.sm : 0 }}>
        {props.refine}
      </View>
    </View>
  );
}
