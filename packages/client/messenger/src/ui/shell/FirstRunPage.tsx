import type { ReactNode } from "react";
import { ScrollView, View, useWindowDimensions } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  BottomAction,
  type BottomActionProps,
} from "../components/BottomAction";
import { HIDDEN } from "../components/a11y";
import type { Layout } from "../components/layout";
import { Text } from "../components/Text";
import { HIT_TARGET } from "../theme/scale";
import type { Theme } from "../theme/theme";
import { useTheme } from "../theme/useTheme";
import { ScreenHeader } from "./ScreenHeader";

/**
 * The first-run grid (ui.md 1.4): a 44 pt top bar, the 34 pt title 66 pt below
 * the status bar inset, a subtitle 12 pt under it that holds two lines, and a
 * fixed 280 pt illustration box 32 pt below the subtitle. Lists and forms
 * start 24 pt below the subtitle, or below the illustration.
 */
const TITLE_BELOW_INSET = 66;
const SUBTITLE_GAP = 12;
const SUBTITLE_MIN_HEIGHT = 44;
const ILLUSTRATION_WIDTH = 350;
const ILLUSTRATION_HEIGHT = 280;
const ILLUSTRATION_GAP = 32;
const CONTENT_GAP = 24;
/** The gap between the page indicator and the button below it. */
const DOTS_GAP = 16;
const GAP = 8;
/** Where the top bar starts below the status bar, as ScreenHeader places its controls. */
const TOP_GAP = 4;

export type FirstRunPageProps = {
  title: string;
  /** At most three lines. */
  subtitle?: string;
  /** The back button; the first page has none. */
  onBack?: () => void;
  /** What a screen reader says for it, when it is not "Back": a pager's "Previous page". */
  backLabel?: string;
  /** A plain text action at the top right ("Skip"). */
  skip?: { label: string; onPress: () => void };
  /** Drawn in a 350 by 280 box, scaled down on a narrower phone. Decoration. */
  illustration?: ReactNode;
  /** A list or form under the subtitle (or the illustration). */
  children?: ReactNode;
  /** The screen's one primary button, and an optional secondary above it. */
  actions?: BottomActionProps;
  /** In place of the buttons: a different bottom stack (see BottomDock). */
  dock?: ReactNode;
  /** How tall that stack's content is, so scrolled content clears it. */
  dockHeight?: number;
  /** In the top bar, at the left: the first page has no back button, so it shows the app's name. */
  topLeft?: ReactNode;
  /** The page indicator, 16 pt above the buttons. */
  pager?: ReactNode;
};

function Illustration(props: r<{ children: ReactNode; available: number }>) {
  const scale = Math.min(1, props.available / ILLUSTRATION_WIDTH);
  return (
    <View
      {...HIDDEN}
      style={{
        marginTop: ILLUSTRATION_GAP,
        height: ILLUSTRATION_HEIGHT * scale,
        alignItems: "center",
      }}
    >
      <View
        style={{
          width: ILLUSTRATION_WIDTH,
          height: ILLUSTRATION_HEIGHT,
          transform: [{ scale }],
          transformOrigin: "top",
        }}
      >
        {props.children}
      </View>
    </View>
  );
}

/** How far scrolled content must stay clear of the bottom stack. */
function bottomClearance(
  props: r<FirstRunPageProps>,
  theme: r<Theme>,
  bottomInset: number,
): number {
  if (props.dock !== undefined)
    return bottomInset + (props.dockHeight ?? 0) + theme.space.xxl;
  if (theme.platform === "android") return theme.size.actionBar + bottomInset;
  const second =
    props.actions?.secondary === undefined ? 0 : theme.size.button + GAP;
  return theme.size.actionFade + bottomInset + second;
}

/** Where the page indicator's 44 pt box sits so its dots are 16 pt above the buttons. */
function pagerBottom(theme: r<Theme>, bottomInset: number): number {
  const dotsMiddle = 4;
  const rest =
    theme.platform === "android"
      ? theme.size.actionBar + bottomInset + GAP
      : bottomInset + GAP + theme.size.button + DOTS_GAP;
  return rest + dotsMiddle - HIT_TARGET / 2;
}

/** The top bar: back at the left, an optional text action at the right. */
function PageHeader(
  props: r<Pick<FirstRunPageProps, "onBack" | "backLabel" | "skip">>,
) {
  return (
    <ScreenHeader
      {...(props.onBack === undefined
        ? {}
        : {
            leading: {
              label: props.backLabel ?? "Back",
              icon: "back",
              onPress: props.onBack,
            },
          })}
      {...(props.skip === undefined
        ? {}
        : {
            trailing: [
              {
                label: props.skip.label,
                text: props.skip.label,
                onPress: props.skip.onPress,
              },
            ],
          })}
      surface="page"
    />
  );
}

/** The title and the subtitle under it, which holds two lines so the page below keeps its place. */
function TitleBlock(props: r<{ title: string; subtitle?: string }>) {
  return (
    <>
      <Text role="largeTitle" header>
        {props.title}
      </Text>
      {props.subtitle !== undefined && (
        <View
          style={{ marginTop: SUBTITLE_GAP, minHeight: SUBTITLE_MIN_HEIGHT }}
        >
          <Text role="body" color="labelSecondary">
            {props.subtitle}
          </Text>
        </View>
      )}
    </>
  );
}

/** A piece of the top bar or the bottom, placed absolutely. */
function Placed(props: r<{ layout: Layout; children: ReactNode }>) {
  return (
    <View style={{ position: "absolute", ...props.layout }}>
      {props.children}
    </View>
  );
}

/** One first-run page on the strict grid, on the page colour, with its bottom action. */
export function FirstRunPage(props: r<FirstRunPageProps>) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const window = useWindowDimensions();
  const ios = theme.platform === "ios";
  const header = (
    <PageHeader
      {...(props.onBack === undefined ? {} : { onBack: props.onBack })}
      {...(props.backLabel === undefined ? {} : { backLabel: props.backLabel })}
      {...(props.skip === undefined ? {} : { skip: props.skip })}
    />
  );
  return (
    <View style={{ flex: 1, backgroundColor: theme.colors.page }}>
      {!ios && header}
      <ScrollView
        automaticallyAdjustKeyboardInsets
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{
          paddingTop: ios ? insets.top + TITLE_BELOW_INSET : theme.space.md,
          paddingHorizontal: theme.space.xl,
          paddingBottom: bottomClearance(props, theme, insets.bottom),
        }}
      >
        <TitleBlock
          title={props.title}
          {...(props.subtitle === undefined
            ? {}
            : { subtitle: props.subtitle })}
        />
        {props.illustration !== undefined && (
          <Illustration available={window.width - 2 * theme.space.xl}>
            {props.illustration}
          </Illustration>
        )}
        {props.children !== undefined && (
          <View style={{ marginTop: CONTENT_GAP }}>{props.children}</View>
        )}
      </ScrollView>
      {ios && header}
      {props.topLeft !== undefined && (
        <Placed
          layout={{
            top: insets.top + (ios ? TOP_GAP : theme.space.sm),
            left: theme.space.xl,
            height: HIT_TARGET,
          }}
        >
          <View style={{ height: HIT_TARGET, justifyContent: "center" }}>
            {props.topLeft}
          </View>
        </Placed>
      )}
      {props.pager !== undefined && (
        <Placed
          layout={{
            left: 0,
            right: 0,
            bottom: pagerBottom(theme, insets.bottom),
          }}
        >
          {props.pager}
        </Placed>
      )}
      {props.dock ??
        (props.actions !== undefined && <BottomAction {...props.actions} />)}
    </View>
  );
}
