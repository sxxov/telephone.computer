import { useRouter } from "expo-router";
import { ScrollView } from "react-native";
import { useTheme } from "../../../ui/theme/useTheme";
import type { DraftStore } from "../../../data/drafts";
import { usePaidAccount } from "../../groups/api";
import { useSuggestionSlot, type SuggestionScope } from "../../suggestions/api";
import { RefineRow } from "../../suggestions/components/RefineRow";
import type {
  SuggestionSource,
  SuggestionTarget,
} from "../../suggestions/requests";
import type { RepliedRow } from "../replied";
import { sourcesRoute } from "../routes";
import { pickSuggestion } from "../reply-start";
import { ReplySheetContent } from "./ReplySheetContent";

export type ReplySheetBodyProps = {
  scope: SuggestionScope;
  /** The message the sheet is for. */
  target: SuggestionTarget;
  /** Its real reply, shown first; null when it has none or the message is older than the loaded pages. */
  replied: RepliedRow | null;
  drafts: DraftStore;
  /** The refine row is open as a prompt field. */
  refine: boolean;
  /** The keyboard is up. */
  keyboard: boolean;
  /** Fills the composer with a suggestion; it never sends (C104). */
  onFill: (text: string) => void;
  /** Ends the sheet, back to the conversation. */
  onClose: () => void;
  /** The wand's row was tapped: the refine prompt opens. */
  onOpenRefine: () => void;
};

/**
 * What the half sheet holds: the real reply, the suggested replies and the
 * refine row, scrolling inside the sheet. Picking a suggestion fills the
 * composer's draft and ends the sheet; the memories a suggestion came from
 * open their sources over it.
 */
export function ReplySheetBody(props: r<ReplySheetBodyProps>) {
  const theme = useTheme();
  const router = useRouter();
  const paid = usePaidAccount();
  const ownId = paid.kind === "ready" ? paid.account.userId : null;
  const { scope, target } = props;
  const slot = useSuggestionSlot(scope, target);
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
        compact={props.keyboard && props.refine}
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
          pickSuggestion(text, { fill: props.onFill, close: props.onClose })
        }
        refine={
          <RefineRow
            drafts={props.drafts}
            connection={scope.connection}
            chat={scope.chat}
            chatKey={scope.chatKey}
            target={target}
            open={props.refine}
            onOpen={props.onOpenRefine}
            onFilled={props.onClose}
          />
        }
      />
    </ScrollView>
  );
}
