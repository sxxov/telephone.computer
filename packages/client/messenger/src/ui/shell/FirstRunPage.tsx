import { Stack } from "expo-router";
import type { ReactElement, ReactNode } from "react";
import { ScrollView, View } from "react-native";
import type { BottomActionProps } from "../components/BottomAction";
import { BottomDock } from "../components/BottomDock";
import { HIDDEN } from "../components/a11y";
import { PrimaryButton } from "../components/PrimaryButton";
import { SecondaryButton } from "../components/SecondaryButton";
import { Text } from "../components/Text";
import { useTheme } from "../theme/useTheme";
import { useBarButton } from "./BarButton";

export type FirstRunPageProps = {
  /** The bar's title: the system draws it large on iOS, and in the top app bar on Android. */
  title: string;
  subtitle?: string;
  /**
   * A back that is not the stack's: a page with stages of its own steps back
   * through them. The stack's own back button and swipe are replaced by it.
   * A page without it keeps the system's back, which pops to the page before.
   */
  onBack?: () => void;
  /** A plain text action in the bar's trailing side ("Skip"). */
  skip?: { label: string; onPress: () => void };
  /** Drawn under the subtitle. It scales with the width (see ArtParts) and is decoration. */
  illustration?: ReactNode;
  /** A list or form under the subtitle (or the illustration). */
  children?: ReactNode;
  /** The screen's one primary button, and an optional secondary above it. */
  actions?: BottomActionProps;
  /** In place of the buttons: a different stack at the bottom (see BottomDock). */
  dock?: ReactNode;
  /** In the bar's leading side: the first page has no back button, so it shows the app's name. */
  topLeft?: ReactElement;
  /** The page indicator, above the buttons. */
  pager?: ReactNode;
};

/** Nothing to do: the stand-in press of a back button that is not drawn. */
const NOTHING = () => undefined;

/**
 * What the page asks of the native bar (C132): its title, a back that steps
 * through the page's own stages when it has them, the app's name on the first
 * page, and Skip. The route says what is the same every time (large titles,
 * the page colour: `app/onboarding/_layout.tsx`).
 */
function PageBar(
  props: r<Pick<FirstRunPageProps, "title" | "onBack" | "skip" | "topLeft">>,
) {
  const back = useBarButton({
    label: "Back",
    icon: "back",
    onPress: props.onBack ?? NOTHING,
  });
  const leading = props.onBack !== undefined || props.topLeft !== undefined;
  return (
    <>
      <Stack.Screen
        options={{
          title: props.title,
          ...(props.onBack === undefined
            ? {}
            : { headerBackVisible: false, gestureEnabled: false }),
        }}
      />
      {leading && (
        <Stack.Toolbar placement="left">
          {props.onBack !== undefined && back}
          {props.topLeft !== undefined && (
            <Stack.Toolbar.View>{props.topLeft}</Stack.Toolbar.View>
          )}
        </Stack.Toolbar>
      )}
      {props.skip !== undefined && (
        <Stack.Toolbar placement="right">
          <Stack.Toolbar.Button
            accessibilityLabel={props.skip.label}
            onPress={props.skip.onPress}
          >
            {props.skip.label}
          </Stack.Toolbar.Button>
        </Stack.Toolbar>
      )}
    </>
  );
}

/** The primary button, with the secondary above it: a glass button on iOS and a text button on Android. */
function Actions(props: r<BottomActionProps>) {
  const theme = useTheme();
  const variant =
    props.secondary?.variant ?? (theme.platform === "ios" ? "glass" : "text");
  return (
    <BottomDock>
      {props.secondary !== undefined && (
        <SecondaryButton {...props.secondary} variant={variant} />
      )}
      <PrimaryButton {...props.primary} />
    </BottomDock>
  );
}

/**
 * One first-run page under the native bar: the subtitle, the illustration and
 * the content scroll under it (iOS starts them below the large title by
 * itself), and the buttons sit under the content as a row of the page, not a
 * layer over it. Nothing here is placed by a measured offset or a fixed box,
 * so the page follows the text size and the phone.
 */
export function FirstRunPage(props: r<FirstRunPageProps>) {
  const theme = useTheme();
  return (
    <View style={{ flex: 1, backgroundColor: theme.tokens.background }}>
      <PageBar
        title={props.title}
        {...(props.onBack === undefined ? {} : { onBack: props.onBack })}
        {...(props.skip === undefined ? {} : { skip: props.skip })}
        {...(props.topLeft === undefined ? {} : { topLeft: props.topLeft })}
      />
      <ScrollView
        automaticallyAdjustKeyboardInsets
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{
          paddingHorizontal: theme.space.xl,
          paddingTop: theme.space.sm,
          paddingBottom: theme.space.xl,
        }}
      >
        {props.subtitle !== undefined && (
          <Text role="body" color="mutedForeground">
            {props.subtitle}
          </Text>
        )}
        {props.illustration !== undefined && (
          <View {...HIDDEN} style={{ marginTop: theme.space.xxxl }}>
            {props.illustration}
          </View>
        )}
        {props.children !== undefined && (
          <View style={{ marginTop: theme.space.xxl }}>{props.children}</View>
        )}
      </ScrollView>
      {props.pager !== undefined && (
        <View style={{ alignItems: "center" }}>{props.pager}</View>
      )}
      {props.dock ??
        (props.actions !== undefined && <Actions {...props.actions} />)}
    </View>
  );
}
