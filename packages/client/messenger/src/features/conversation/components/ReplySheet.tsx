import { useRouter } from "expo-router";
import { useEffect, useState, type ReactNode } from "react";
import { Pressable, ScrollView, View } from "react-native";
import { GestureDetector } from "react-native-gesture-handler";
import Animated from "react-native-reanimated";
import { GlassSurface } from "../../../ui/components/GlassSurface";
import { pressFeedback } from "../../../ui/components/press";
import { SheetHandle } from "../../../ui/components/Sheet";
import { Text } from "../../../ui/components/Text";
import { CORNER } from "../../../ui/theme/expressive";
import { useTheme } from "../../../ui/theme/useTheme";
import type { DraftStore } from "../../../data/drafts";
import { usePaidAccount } from "../../groups/api";
import {
  useRefinement,
  useSuggestionSlot,
  type SuggestionScope,
} from "../../suggestions/api";
import type { AskState } from "../../suggestions/refinements";
import type {
  SuggestionSource,
  SuggestionTarget,
} from "../../suggestions/requests";
import type { SlotView } from "../../suggestions/slot";
import type { Original, RepliedRow } from "../replied";
import { pickSuggestion } from "../reply-start";
import { sourcesRoute } from "../routes";
import { useSheetDrag } from "../use-sheet-drag";
import { AskField } from "./AskField";
import { RepliedQuote } from "./RepliedQuote";
import { SheetOptions } from "./SheetOptions";

/** M3's level 1 elevation, a standard bottom sheet's shadow, in dp. */
const SHEET_ELEVATION = 1;

/** iOS: the grabber's look, a 32 x 4 pill in the quiet colour, in a 26 pt tall touch strip. */
const IOS_GRABBER = { width: 32, height: 4, area: 26 } as const;

/**
 * The handle, and a tap on it shrinks the sheet back. Android: the kit's M3
 * drag handle (a 32 x 4 dp pill in onSurfaceVariant, centred in 48 dp, ui.md
 * 1.10); iOS: the system grabber's look, since the app draws this sheet.
 */
function Handle(props: r<{ onCollapse: () => void }>) {
  const theme = useTheme();
  const ios = theme.platform === "ios";
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Hide reply suggestions"
      onPress={props.onCollapse}
      style={
        ios
          ? {
              height: IOS_GRABBER.area,
              alignItems: "center",
              justifyContent: "center",
            }
          : null
      }
    >
      {ios ? (
        <View
          style={{
            width: IOS_GRABBER.width,
            height: IOS_GRABBER.height,
            borderRadius: IOS_GRABBER.height / 2,
            backgroundColor: theme.tokens.subtle,
          }}
        />
      ) : (
        <SheetHandle />
      )}
    </Pressable>
  );
}

/**
 * The sheet's surface. iOS: the system glass, as the composer's. Android: an
 * M3 standard bottom sheet, surfaceContainerLow with the extra large corners
 * and its level 1 shadow (no scrim: the timeline stays usable above it).
 */
function Surface(props: r<{ maxHeight: number; children: ReactNode }>) {
  const theme = useTheme();
  if (theme.platform === "ios")
    return (
      <GlassSurface
        radius={theme.radius.sheet}
        layout={{ maxHeight: props.maxHeight }}
      >
        {props.children}
      </GlassSurface>
    );
  return (
    <View
      style={{
        maxHeight: props.maxHeight,
        borderRadius: CORNER.extraLarge,
        overflow: "hidden",
        backgroundColor: theme.tokens.popover,
        elevation: SHEET_ELEVATION,
      }}
    >
      {props.children}
    </View>
  );
}

/**
 * The message the sheet answers, attached at the sheet's top (C137) as an
 * incoming bubble: who sent it and what it says, kept on screen whatever the
 * keyboard does. A tap on it shrinks the sheet back.
 */
function AttachedMessage(
  props: r<{ original: Original | null; onCollapse: () => void }>,
) {
  const theme = useTheme();
  const name = props.original?.name ?? "Earlier message";
  const text = props.original?.text ?? "";
  return (
    <View
      style={{
        alignSelf: "flex-start",
        maxWidth: "100%",
        borderRadius: theme.radius.bubble,
        overflow: "hidden",
        backgroundColor: theme.tokens.bubbleIn,
      }}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Replying to ${name}: ${text}`}
        accessibilityHint="Hides the reply suggestions"
        onPress={props.onCollapse}
        {...pressFeedback(theme, { paddingHorizontal: 13, paddingVertical: 9 })}
      >
        <Text role="caption" strong color="mutedForeground" numberOfLines={1}>
          {name}
        </Text>
        <Text role="body" color="bubbleInForeground" numberOfLines={3}>
          {text}
        </Text>
      </Pressable>
    </View>
  );
}

type ReplySheetViewProps = {
  original: Original | null;
  replied: RepliedRow | null;
  view: SlotView;
  askText: string;
  askState: AskState;
  /** The Ask field takes the keyboard as the sheet appears. */
  autoFocus: boolean;
  maxHeight: number;
  onPick: (text: string) => void;
  onOpenSource: (source: r<SuggestionSource>) => void;
  onRetry: () => void;
  onAsk: (text: string) => void;
  onAskNow: () => void;
  onAskFocus: (focused: boolean) => void;
  onCollapse: () => void;
};

/**
 * The reply sheet, up (C137): it has taken over from the message's inline
 * group and sits above the composer, which stays in view below it. Top to
 * bottom: the drag handle, the message it answers attached at its top, the
 * real reply when there is one, a divider, three suggestions, and the "Ask…"
 * field. Dragging it down about 300 points, or tapping the handle or the
 * message, shrinks it back into its strip.
 */
function ReplySheetView(props: r<ReplySheetViewProps>) {
  const theme = useTheme();
  const inset = theme.space.lg;
  // The gesture and its motion are gesture-handler's and Reanimated's handles, held here rather than passed in.
  const drag = useSheetDrag(props.onCollapse);
  return (
    <Animated.View style={[{ maxHeight: props.maxHeight }, drag.moved]}>
      <Surface maxHeight={props.maxHeight}>
        {/* A drag down takes hold of the handle and the attached message. */}
        <GestureDetector gesture={drag.gesture}>
          <View>
            <Handle onCollapse={props.onCollapse} />
            <View style={{ paddingHorizontal: inset }}>
              <AttachedMessage
                original={props.original}
                onCollapse={props.onCollapse}
              />
            </View>
          </View>
        </GestureDetector>
        {props.replied !== null && (
          <View
            style={{ paddingHorizontal: inset, paddingTop: theme.space.md }}
          >
            <RepliedQuote replied={props.replied} />
          </View>
        )}
        <View
          style={{
            height: 1,
            marginHorizontal: inset,
            marginVertical: theme.space.md,
            backgroundColor: theme.tokens.border,
          }}
        />
        <ScrollView
          // A suggestion tapped while the Ask field has the keyboard acts at once.
          keyboardShouldPersistTaps="handled"
          style={{ flexShrink: 1 }}
          contentContainerStyle={{ paddingHorizontal: inset }}
        >
          <SheetOptions
            answer={props.askState.answer}
            view={props.view}
            onPick={props.onPick}
            onOpenSource={props.onOpenSource}
            onRetry={props.onRetry}
          />
        </ScrollView>
        <View style={{ padding: inset, paddingTop: theme.space.md }}>
          <AskField
            text={props.askText}
            state={props.askState}
            autoFocus={props.autoFocus}
            onChange={props.onAsk}
            onSubmit={props.onAskNow}
            onFocus={props.onAskFocus}
          />
        </View>
      </Surface>
    </Animated.View>
  );
}

export type ReplySheetProps = {
  scope: SuggestionScope;
  /** The message the sheet is for. */
  target: SuggestionTarget;
  original: Original | null;
  /** Its real reply, shown first; null when it has none or the message is older than the loaded pages. */
  replied: RepliedRow | null;
  drafts: DraftStore;
  /** The sheet opened on its Ask field (the composer's wand). */
  ask: boolean;
  maxHeight: number;
  /** Fills the composer with a suggestion; it never sends (C104). */
  onFill: (text: string) => void;
  /** Shrinks the sheet back into its strip. */
  onCollapse: () => void;
  /**
   * The Ask field has the keyboard or holds text (true), or neither (false),
   * and false as the sheet goes: the composer's row gives way while it is true.
   */
  onAsking: (asking: boolean) => void;
};

/** Tells the conversation whether the Ask field is in use, and that it is not once the sheet goes. */
function useAskingReport(
  focused: boolean,
  text: string,
  onAsking: (asking: boolean) => void,
): void {
  const asking = focused || text !== "";
  useEffect(() => onAsking(asking), [asking, onAsking]);
  useEffect(() => () => onAsking(false), [onAsking]);
}

/**
 * The reply sheet of one message: the Space's suggestions for it, and the Ask
 * field, which asks P3-07's refine request for a reply written to what the
 * person types, once they pause; the answer joins the suggestions. Picking a
 * suggestion fills the composer and shrinks the sheet back; the memories a
 * suggestion came from open their sources. The ask is cleared when the sheet
 * goes or moves to another message. While the Ask field has the keyboard or
 * holds text, the composer's row gives way to it (DR-17), so one field shows.
 */
export function ReplySheet(props: r<ReplySheetProps>) {
  const router = useRouter();
  const paid = usePaidAccount();
  const ownId = paid.kind === "ready" ? paid.account.userId : null;
  const { scope, target, onCollapse } = props;
  const slot = useSuggestionSlot(scope, target);
  const asking = useRefinement(
    props.drafts,
    scope.connection.connectionId,
    scope.chat,
  );
  const [askText, setAskText] = useState("");
  const [askFocused, setAskFocused] = useState(false);
  useAskingReport(askFocused, askText, props.onAsking);
  const { clear } = asking;
  useEffect(() => {
    setAskText("");
    clear();
    return clear;
  }, [target.targetKey]);
  const request = (instruction: string) => ({
    connection: scope.connection,
    chatKey: scope.chatKey,
    target,
    instruction,
  });
  return (
    <ReplySheetView
      original={props.original}
      replied={props.replied}
      view={slot.view}
      askText={askText}
      askState={asking.state}
      autoFocus={props.ask}
      maxHeight={props.maxHeight}
      onPick={(text: string) =>
        pickSuggestion(text, { fill: props.onFill, close: onCollapse })
      }
      onOpenSource={(source: r<SuggestionSource>) =>
        router.push(
          sourcesRoute(
            source.memoryId,
            source.ownerId === ownId ? null : source.ownerId,
          ),
        )
      }
      onRetry={slot.retry}
      onAsk={(text: string) => {
        setAskText(text);
        asking.ask(request(text));
      }}
      onAskNow={() => asking.now(request(askText))}
      onAskFocus={setAskFocused}
      onCollapse={onCollapse}
    />
  );
}
