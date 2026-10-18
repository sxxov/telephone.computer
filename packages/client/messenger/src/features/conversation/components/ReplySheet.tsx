import { useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { Pressable, ScrollView, View } from "react-native";
import { GestureDetector } from "react-native-gesture-handler";
import Animated from "react-native-reanimated";
import { GlassSurface } from "../../../ui/components/GlassSurface";
import { pressFeedback } from "../../../ui/components/press";
import { Text } from "../../../ui/components/Text";
import { useTheme } from "../../../ui/theme/useTheme";
import type { DraftStore } from "../../../data/drafts";
import { usePaidAccount } from "../../groups/api";
import { HANDLE } from "../../memories/components/DragHandle";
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

/** The handle: Material 3's drag handle (on iOS too, the system's grabber look), and a tap on it shrinks the sheet back. */
function Handle(props: r<{ onCollapse: () => void }>) {
  const theme = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Hide reply suggestions"
      onPress={props.onCollapse}
      style={{
        height: theme.size.hit / 2 + HANDLE.height,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <View
        style={{
          ...HANDLE,
          borderRadius: HANDLE.height / 2,
          backgroundColor: theme.tokens.subtle,
        }}
      />
    </Pressable>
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
      <GlassSurface
        radius={theme.radius.sheet}
        layout={{ maxHeight: props.maxHeight }}
      >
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
          />
        </View>
      </GlassSurface>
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
};

/**
 * The reply sheet of one message: the Space's suggestions for it, and the Ask
 * field, which asks P3-07's refine request for a reply written to what the
 * person types, once they pause; the answer joins the suggestions. Picking a
 * suggestion fills the composer and shrinks the sheet back; the memories a
 * suggestion came from open their sources. The ask is cleared when the sheet
 * goes or moves to another message.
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
      onCollapse={onCollapse}
    />
  );
}
