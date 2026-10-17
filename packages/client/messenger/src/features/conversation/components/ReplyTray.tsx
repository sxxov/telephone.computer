import { useRouter } from "expo-router";
import { View } from "react-native";
import { tintFor } from "../../../ui/components/Avatar";
import { BottomSheet } from "../../../ui/components/BottomSheet";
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

export type ReplyTrayProps = {
  sheet: ReplySheet;
  scope: SuggestionScope;
  drafts: DraftStore;
  /** The message the sheet is for, and its real reply; null for a message older than the loaded pages. */
  original: Original | null;
  replied: RepliedRow | null;
  /** The sheet's bottom edge, from the screen's bottom: above the composer. */
  bottom: number;
  /** The keyboard is up. */
  keyboard: boolean;
  /** Fills the composer with a suggestion; it never sends (C104). */
  onPick: (text: string) => void;
  /** The tray's height once it is laid out, so the timeline can make room. */
  onHeight: (height: number) => void;
};

type Open = ReplyTrayProps & { target: SuggestionTarget };

/** The expanded sheet: no blur and no dim, the timeline stays visible above it. */
function Sheet(props: r<Open>) {
  const { sheet, scope, target } = props;
  const slot = useSuggestionSlot(scope, target);
  const router = useRouter();
  const paid = usePaidAccount();
  const ownId = paid.kind === "ready" ? paid.account.userId : null;
  return (
    <BottomSheet
      visible
      label="Reply suggestions"
      bottomOffset={props.bottom}
      onClose={sheet.close}
      onHeight={props.onHeight}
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
    </BottomSheet>
  );
}

/** The collapsed sheet: a strip above the composer; tapping it opens the sheet again. */
function Strip(props: r<Open>) {
  const theme = useTheme();
  const slot = useSuggestionSlot(props.scope, props.target);
  const { original } = props;
  return (
    <View
      onLayout={(event) => props.onHeight(event.nativeEvent.layout.height)}
      style={{
        position: "absolute",
        left: theme.space.md,
        right: theme.space.md,
        bottom: props.bottom,
      }}
    >
      <CollapsedStrip
        name={original?.name ?? "Earlier message"}
        nameColor={
          tintFor(theme, original?.seed ?? "")?.text ?? theme.colors.label
        }
        text={original?.text ?? ""}
        count={slot.view.kind === "options" ? slot.view.options.length : 0}
        onExpand={props.sheet.expand}
      />
    </View>
  );
}

/**
 * The reply sheet of the open message (ui.md 3.4): the sheet over the
 * timeline, or, once the person scrolls the timeline, the strip above the
 * composer. Both read the target's options the inline card reads.
 */
export function ReplyTray(props: r<ReplyTrayProps>) {
  const { target, collapsed } = props.sheet.state;
  if (target === null) return null;
  return collapsed ? (
    <Strip {...props} target={target} />
  ) : (
    <Sheet {...props} target={target} />
  );
}
