import { useNavigation, useRouter } from "expo-router";
import { useBarActions } from "../../controls/BarActions";
import type { MenuItem } from "../../primitives/vocabulary";
import { useTheme } from "../../theme/useTheme";

/**
 * Passing a flow page without doing what it asks: one word in one place on
 * every flow page (AD0-78), the bar's trailing text action "Skip". The kit
 * owns the word, so no page can word it its own way.
 */
export type FlowSkip = { onPress: () => void };

/** The decline's one word. */
const SKIP = "Skip";

/** Quiet actions behind the bar's overflow menu: "Restore purchase". */
export type FlowMenu = {
  items: readonly MenuItem[];
  onSelect: (key: string) => void;
};

/** What the page puts in its bar: its own back or the flow's close, a text action and a menu. */
type FlowBarProps = {
  back: (() => void) | null;
  /** The way out of the flow from its first page: the bar's close (an X, ui.md 6.4); it takes back's place. */
  close: (() => void) | undefined;
  skip: FlowSkip | undefined;
  menu: FlowMenu | undefined;
};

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

/** The leading side: the flow's close, the page's own back, or the stack's. */
function leadingOf(props: r<FlowBarProps>) {
  if (props.close !== undefined) return { close: props.close };
  return props.back === null
    ? {}
    : {
        leading: { label: "Back", icon: "back" as const, onPress: props.back },
      };
}

/**
 * The page's own bar actions: the flow's close on its first page, or a back
 * of its own (a page's stages, or the way out of a stack it opened as the
 * first page of) as the chevron alone (§0 R-8); Skip at the trailing side
 * (`FlowSkip`) and an overflow menu of quiet actions after
 * it. A page with none declares no bar items, and leaves the bar to the stack.
 */
export function FlowBar(props: r<FlowBarProps>) {
  const { skip, menu } = props;
  const actions = useBarActions({
    ...leadingOf(props),
    ...(skip === undefined
      ? {}
      : { trailing: [{ label: SKIP, onPress: skip.onPress }] }),
    ...(menu === undefined
      ? {}
      : {
          menu: {
            accessibilityLabel: "More options",
            items: menu.items,
            onSelect: menu.onSelect,
          },
        }),
  });
  const none =
    props.back === null &&
    props.close === undefined &&
    skip === undefined &&
    menu === undefined;
  return none ? null : actions;
}
