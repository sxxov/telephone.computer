import { useNavigation, useRouter } from "expo-router";
import { useBarActions } from "../../controls/BarActions";
import { useTheme } from "../../theme/useTheme";

/** A text action at the bar's trailing side: "Skip". */
export type FlowSkip = { label: string; onPress: () => void };

/**
 * iOS: the way back from a page that opens its flow's stack from elsewhere
 * (Link Your Chat Apps from Settings or Chats). The page is that stack's
 * first, so the system draws no back button, though the screen it was opened
 * from is there to go back to. Null elsewhere, and on Android, whose top app
 * bar's back reaches the screen before the stack by itself.
 */
export function useLeaveFromRoot(enabled: boolean): (() => void) | null {
  const navigation = useNavigation();
  const router = useRouter();
  const ios = useTheme().platform === "ios";
  const root = navigation.getState()?.index === 0;
  return enabled && ios && root && navigation.canGoBack()
    ? () => router.back()
    : null;
}

/**
 * The page's own bar actions: a back of its own (a page's stages, or the way
 * out of a stack it opened as the first page of) as the chevron alone (§0
 * R-8), and Skip as a text action at the trailing side. A page with neither
 * declares no bar items, and leaves the bar to the stack.
 */
export function FlowBar(
  props: r<{ back: (() => void) | null; skip: FlowSkip | undefined }>,
) {
  const { back, skip } = props;
  const actions = useBarActions({
    ...(back === null
      ? {}
      : { leading: { label: "Back", icon: "back", onPress: back } }),
    ...(skip === undefined
      ? {}
      : { trailing: [{ label: skip.label, onPress: skip.onPress }] }),
  });
  return back === null && skip === undefined ? null : actions;
}
