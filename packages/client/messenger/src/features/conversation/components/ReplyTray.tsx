import { useRouter } from "expo-router";
import { useRef } from "react";
import { ScrollView, View } from "react-native";
import { useTheme } from "../../../ui/theme/useTheme";
import type { DraftStore } from "../../../data/drafts";
import { useSuggestionSlot, type SuggestionScope } from "../../suggestions/api";
import { RefineRow } from "../../suggestions/components/RefineRow";
import type {
  SuggestionSource,
  SuggestionTarget,
} from "../../suggestions/requests";
import { usePaidAccount } from "../../groups/api";
import { sourcesRoute } from "../routes";
import type { Original, RepliedRow } from "../replied";
import type { ReplySheet } from "../reply-sheet";
import { pickSuggestion } from "../reply-start";
import { CollapsedStrip } from "./CollapsedStrip";
import { ReplySheetContent } from "./ReplySheetContent";
import { ReplySheetFrame } from "./ReplySheetFrame";

export type ReplyTrayProps = {
  sheet: ReplySheet;
  scope: SuggestionScope;
  drafts: DraftStore;
  /** The message the sheet is for, and its real reply; null for a message older than the loaded pages, and while the sheet is closed. */
  original: Original | null;
  replied: RepliedRow | null;
  /** The keyboard is up. */
  keyboard: boolean;
  /** Fills the composer with a suggestion; it never sends (C104). */
  onPick: (text: string) => void;
};

/** What the sheet shows: the message it is open for, its original and its real reply. */
type Shown = {
  target: SuggestionTarget;
  original: Original | null;
  replied: RepliedRow | null;
};

/**
 * The last thing the sheet showed, kept while the system sheet slides away:
 * the sheet's state is closed the moment it is dismissed, but its content is
 * on screen until the animation ends.
 */
function useHeld(shown: r<Shown> | null): r<Shown> | null {
  const last = useRef<r<Shown> | null>(null);
  if (shown !== null) last.current = shown;
  return shown ?? last.current;
}

/** The sheet at half height: the real reply, the suggested replies and the refine row, scrolling inside it. */
function Sheet(
  props: r<
    ReplyTrayProps & Shown & { slot: ReturnType<typeof useSuggestionSlot> }
  >,
) {
  const { sheet, scope, target, slot } = props;
  const theme = useTheme();
  const router = useRouter();
  const paid = usePaidAccount();
  const ownId = paid.kind === "ready" ? paid.account.userId : null;
  return (
    <ScrollView
      // Tapping a row or a button while the refine prompt is typed acts at once.
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={{
        paddingHorizontal: theme.space.lg,
        paddingTop: theme.space.xxl,
        paddingBottom: theme.space.lg,
      }}
    >
      <ReplySheetContent
        replied={props.replied}
        compact={props.keyboard && sheet.state.refine}
        view={slot.view}
        onRetry={slot.retry}
        onOpenSource={(source: r<SuggestionSource>) =>
          router.push(
            sourcesRoute(
              source.memoryId,
              source.ownerId === ownId ? null : source.ownerId,
            ),
          )
        }
        onPick={(text: string) =>
          pickSuggestion(text, { fill: props.onPick, close: sheet.close })
        }
        refine={
          <RefineRow
            drafts={props.drafts}
            connection={scope.connection}
            chat={scope.chat}
            chatKey={scope.chatKey}
            target={target}
            open={sheet.state.refine}
            onOpen={() => sheet.open(target, true)}
            onFilled={sheet.close}
          />
        }
      />
    </ScrollView>
  );
}

/** The sheet at its strip: the message and the suggestions' count; tapping it opens the sheet to half height. */
function Strip(
  props: r<
    ReplyTrayProps & Shown & { slot: ReturnType<typeof useSuggestionSlot> }
  >,
) {
  const { original, slot } = props;
  return (
    <CollapsedStrip
      name={original?.name ?? "Earlier message"}
      text={original?.text ?? ""}
      count={slot.view.kind === "options" ? slot.view.options.length : 0}
      onExpand={props.sheet.expand}
    />
  );
}

/**
 * What the sheet holds for one message: the strip while the sheet rests at
 * its strip height, otherwise the sheet's content. Android's sheet has one
 * height. Both read the target's options the inline card reads.
 */
function Held(props: r<ReplyTrayProps & Shown>) {
  const slot = useSuggestionSlot(props.scope, props.target);
  const strip = useTheme().platform === "ios" && props.sheet.state.collapsed;
  return strip ? (
    <Strip {...props} slot={slot} />
  ) : (
    <Sheet {...props} slot={slot} />
  );
}

/**
 * The reply sheet of the open message (ui.md 3.4): the platform's sheet over
 * the timeline, with a strip height and a half-screen height on iOS. The
 * timeline stays usable behind it; dragging the timeline moves the sheet to
 * its strip, and dragging the sheet down from the strip closes it. The
 * system sheet is always mounted, so it can slide away when it closes.
 */
export function ReplyTray(props: r<ReplyTrayProps>) {
  const { sheet } = props;
  const { target } = sheet.state;
  const held = useHeld(
    target === null
      ? null
      : { target, original: props.original, replied: props.replied },
  );
  return (
    <ReplySheetFrame
      open={target !== null}
      collapsed={sheet.state.collapsed}
      onCollapsed={(collapsed: boolean) =>
        collapsed ? sheet.collapse() : sheet.expand()
      }
      onClose={sheet.close}
    >
      {held === null ? <View /> : <Held {...props} {...held} />}
    </ReplySheetFrame>
  );
}
