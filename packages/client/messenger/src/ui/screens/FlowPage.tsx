import type { ReactElement, ReactNode } from "react";
import { ScrollView, useWindowDimensions, View } from "react-native";
import { HIDDEN } from "../components/a11y";
import { ActionArea, type ActionAreaProps } from "../controls/ActionArea";
import { ActionAreaScope } from "../controls/actionInset";
import { useBarActions } from "../controls/BarActions";
import { StepProgress } from "../feedback/StepProgress";
import { SurfaceContext } from "../primitives/surfaceContext";
import { Text } from "../primitives/Text";
import { screenMargin } from "../theme/layout";
import { useTheme } from "../theme/useTheme";
import { HeaderBar } from "./header/HeaderBar";
import { useHeaderState, type HeaderState } from "./header/state";
import { useEndRoom } from "./room";
import { pageColor, pageSurface } from "./surfaces";

export type FlowPageProps = {
  title: string;
  subtitle?: string;
  /** The page's picture, made of the kit's illustration parts. */
  illustration?: ReactElement;
  /** Where the page is in its flow, drawn as step progress. */
  step?: { step: number; count: number };
  children?: ReactNode;
  action: ActionAreaProps;
  /**
   * A back that is not the stack's: a page with stages of its own steps back
   * through them, and the stack's back button and swipe give way to it.
   * Without it the page keeps the system's back (§0 R-8).
   */
  onBack?: () => void;
};

/** The scroll events the title reads arrive about once a frame. */
const SCROLL_THROTTLE = 16;

/** A page's own back, as the bar's leading action. */
function OwnBack(props: r<{ onBack: () => void }>) {
  return useBarActions({
    leading: { label: "Back", icon: "back", onPress: props.onBack },
  });
}

/**
 * The page's blocks, one `section` apart so the space above and below each
 * is the same (R3-46): the subtitle, the illustration, the step progress
 * with the same room on both sides (R3-45), then the content.
 */
function Blocks(props: r<FlowPageProps>) {
  const theme = useTheme();
  return (
    <View style={{ gap: theme.layout.section }}>
      {props.subtitle === undefined ? null : (
        <Text textStyle="body" tone="secondary">
          {props.subtitle}
        </Text>
      )}
      {props.illustration === undefined ? null : (
        <View {...HIDDEN}>{props.illustration}</View>
      )}
      {props.step === undefined ? null : (
        <StepProgress step={props.step.step} count={props.step.count} />
      )}
      {props.children}
    </View>
  );
}

/**
 * Android's large title in content, in `screenTitle` like every large title
 * (R3-11); the toolbar takes it once it has scrolled under the bar. iOS
 * draws the system's large title, and the blocks start the measured 16 pt
 * under its baseline.
 */
function Title(props: r<{ title: string; state: HeaderState }>) {
  const theme = useTheme();
  if (theme.platform === "ios") return null;
  return (
    <View
      onLayout={props.state.onTitleLayout}
      style={{
        paddingTop: theme.layout.item,
        paddingBottom: theme.layout.headerTitleToControl,
      }}
    >
      <Text textStyle="screenTitle" heading>
        {props.title}
      </Text>
    </View>
  );
}

/** The page inside its action area's scope, so its end reads the area's room. */
function FlowBody(props: r<FlowPageProps>) {
  const theme = useTheme();
  const header = { title: props.title };
  const state = useHeaderState(header);
  const room = useEndRoom();
  const margins = screenMargin(
    theme.layout.screenMargins,
    useWindowDimensions().width,
  );
  return (
    <SurfaceContext value={pageSurface(theme, "page")}>
      <HeaderBar
        header={header}
        state={state}
        page={pageColor(theme, "page")}
        ownBack={props.onBack !== undefined}
      />
      {props.onBack === undefined ? null : <OwnBack onBack={props.onBack} />}
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        automaticallyAdjustKeyboardInsets
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        onScroll={state.onScroll}
        scrollEventThrottle={SCROLL_THROTTLE}
        contentContainerStyle={{
          paddingHorizontal: margins.list,
          paddingBottom: room + theme.layout.section,
        }}
      >
        <Title title={props.title} state={state} />
        <Blocks {...props} />
      </ScrollView>
      <ActionArea {...props.action} />
    </SurfaceContext>
  );
}

/**
 * One template for every first-run and new-Space step (RFC §7.9): the bar
 * with the system's back (or the page's own, `onBack`), the large title in
 * `screenTitle` on both platforms (the system's on iOS, drawn in content on
 * Android and moving into the toolbar as it scrolls away), the subtitle, an
 * illustration slot, the step progress with the same room above and below
 * it, the content, and the bottom action with one prominent primary (§0
 * R-4). Every block is a `section` apart, so the page's vertical rhythm is
 * symmetric (R3-45, R3-46). It replaces `FirstRunPage` and `StepFrame`.
 */
export function FlowPage(props: r<FlowPageProps>) {
  return (
    <ActionAreaScope>
      <FlowBody {...props} />
    </ActionAreaScope>
  );
}
