import { Stack } from "expo-router";
import type { ReactElement, ReactNode } from "react";
import { ScrollView, View } from "react-native";
import { FormPlain } from "../form/FormPlain";
import { FormScreen } from "../form/FormScreen";
import {
  ActionStack,
  type BottomActionProps,
} from "../components/BottomAction";
import { BottomDock } from "../components/BottomDock";
import { HIDDEN } from "../components/a11y";
import { Text } from "../components/Text";
import type { Theme } from "../theme/theme";
import { useTheme } from "../theme/useTheme";
import { useBarButton, useBarTextButton } from "./BarButton";

type FirstRunPageBase = {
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
  /** The screen's one primary button, and an optional secondary above it. */
  actions?: BottomActionProps;
  /** In place of the buttons: a different stack at the bottom (see BottomDock). */
  dock?: ReactNode;
  /** In the bar's leading side: the first page has no back button, so it shows the app's name. */
  topLeft?: ReactElement;
  /** The page indicator, above the buttons. */
  pager?: ReactNode;
  /**
   * A footnote after the content, in the first run's note style: on Android
   * the size of a list group's footer (bodySmall), left aligned with the
   * page's words, a block's gap under what comes before it.
   */
  note?: string;
};

/**
 * What is under the subtitle: plain content (`children`), or a native form
 * (`form`, C132) of `FormSection`s, a SwiftUI `Form` on iOS and a Compose list
 * on Android, which is the page's own scroll view and carries the subtitle and
 * the illustration as its first block. A page is one or the other.
 */
type FirstRunPageBody =
  | { children?: ReactNode; form?: undefined }
  | { form: ReactNode; children?: undefined };

export type FirstRunPageProps = FirstRunPageBase & FirstRunPageBody;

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
  const skip = useBarTextButton({
    label: props.skip?.label ?? "Skip",
    onPress: props.skip?.onPress ?? NOTHING,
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
        <Stack.Toolbar placement="right">{skip}</Stack.Toolbar>
      )}
    </>
  );
}

/** The primary button, with the secondary above it: a glass button on iOS and a text button on Android. */
function Actions(props: r<BottomActionProps>) {
  return (
    <BottomDock>
      <ActionStack {...props} />
    </BottomDock>
  );
}

/**
 * The spacing steps of every first-run page (DR-03, folded into the kit by
 * DR-08), from the theme's scale, so each page's words start the same
 * distance under the bar whether the page is plain content or a form:
 * - Android: the page's title is M3's large top app bar title (headlineMedium,
 *   ui.md 1.10), drawn at the top of the content 24 dp under the bar's row,
 *   and the words 8 dp under it; a plain page's content starts `space.sm`
 *   under the bar and a form's list does too, so the title adds the rest;
 * - iOS: a plain page's content starts `space.sm` under the system's large
 *   title, and its words a block further (32 in all); a form's intro adds the
 *   form's own margin;
 * - the picture sits 32 under the words, and every other block (the list or
 *   a note after the intro) a block (24) under what comes before it. On
 *   Android a form's next group brings its own 24 dp gap (M3 Expressive's
 *   gap between groups), so the intro adds none under itself.
 * - plain content sits inside the platform's margins: M3's 16 dp on Android.
 */
function firstRunSpace(theme: r<Theme>) {
  const android = theme.platform === "android";
  return {
    side: android ? theme.space.lg : theme.space.xl,
    plainTop: theme.space.sm,
    plainBottom: theme.space.xl,
    formIntroTop: android ? theme.space.lg : theme.space.md,
    /** Android: from the top of the content to the large title, and from the title to the words. */
    titleTop: theme.space.lg,
    titleGap: theme.space.sm,
    art: theme.space.xxxl,
    block: theme.space.xxl,
  };
}

/**
 * Android: the page's title in the content, as the large top app bar draws
 * it under its row of buttons (M3, headlineMedium; ui.md 1.10: first-run
 * titles are the large title). The bar itself carries no title on Android
 * (`app/onboarding/_layout.tsx`); a screen reader hears this as the header.
 */
function LargeTitle(props: r<{ title: string }>) {
  return (
    <Text role="largeTitle" header>
      {props.title}
    </Text>
  );
}

type IntroProps = {
  /** What the page is for, under the bar's title. */
  subtitle?: string | undefined;
  /** Decoration under the words, hidden from screen readers. */
  illustration?: ReactNode;
};

/**
 * The words and the picture at the top of a first-run page, as plain
 * content: what `FirstRunPage` draws from `subtitle` and `illustration`, and
 * the body of each page of a pager, whose pages carry their own words.
 */
export function FirstRunIntro(props: r<IntroProps>) {
  const space = firstRunSpace(useTheme());
  return (
    <View>
      {props.subtitle !== undefined && (
        <Text role="body" color="mutedForeground">
          {props.subtitle}
        </Text>
      )}
      {props.illustration !== undefined && (
        <View
          {...HIDDEN}
          style={{ marginTop: props.subtitle === undefined ? 0 : space.art }}
        >
          {props.illustration}
        </View>
      )}
    </View>
  );
}

/** A first-run note: Android draws it at a group footer's size; iOS keeps the callout size. */
function FirstRunNote(props: r<{ children: string }>) {
  const android = useTheme().platform === "android";
  return (
    <Text role={android ? "caption" : "callout"} color="mutedForeground">
      {props.children}
    </Text>
  );
}

const hasIntro = (props: r<IntroProps>) =>
  props.subtitle !== undefined || props.illustration !== undefined;

/** A page of plain content: the intro, the children and the note in one scroll view. */
function PlainBody(props: r<FirstRunPageProps>) {
  const theme = useTheme();
  const space = firstRunSpace(theme);
  const android = theme.platform === "android";
  return (
    <ScrollView
      automaticallyAdjustKeyboardInsets
      contentInsetAdjustmentBehavior="automatic"
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}
      contentContainerStyle={{
        paddingHorizontal: space.side,
        paddingTop: space.plainTop,
        paddingBottom: space.plainBottom,
      }}
    >
      {android && (
        <View style={{ marginTop: space.titleTop }}>
          <LargeTitle title={props.title} />
        </View>
      )}
      {hasIntro(props) && (
        <View style={{ marginTop: android ? space.titleGap : space.block }}>
          <FirstRunIntro
            subtitle={props.subtitle}
            illustration={props.illustration}
          />
        </View>
      )}
      {props.children !== undefined && (
        <View
          style={{
            // On Android a page whose words are its own content (a pager's
            // pages) puts them where the intro's would be, under the title.
            marginTop:
              android && !hasIntro(props) ? space.titleGap : space.block,
          }}
        >
          {props.children}
        </View>
      )}
      {props.note !== undefined && (
        <View style={{ marginTop: space.block }}>
          <FirstRunNote>{props.note}</FirstRunNote>
        </View>
      )}
    </ScrollView>
  );
}

/** A page of a native form: the intro is its first block, then the sections, then the note. */
function FormBody(props: r<FirstRunPageProps>) {
  const theme = useTheme();
  const space = firstRunSpace(theme);
  const android = theme.platform === "android";
  return (
    <FormScreen>
      {(android || hasIntro(props)) && (
        <FormPlain>
          <View style={{ paddingTop: space.formIntroTop }}>
            {android && <LargeTitle title={props.title} />}
            {hasIntro(props) && (
              <View style={android ? { marginTop: space.titleGap } : null}>
                <FirstRunIntro
                  subtitle={props.subtitle}
                  illustration={props.illustration}
                />
              </View>
            )}
          </View>
        </FormPlain>
      )}
      {props.form}
      {props.note !== undefined && (
        <FormPlain>
          <View style={{ paddingTop: space.block }}>
            <FirstRunNote>{props.note}</FirstRunNote>
          </View>
        </FormPlain>
      )}
    </FormScreen>
  );
}

/**
 * One first-run page under the native bar: the subtitle, the illustration and
 * the content scroll under it (iOS starts them below the large title by
 * itself), and the buttons sit under the content as a row of the page, not a
 * layer over it. Nothing here is placed by a measured offset or a fixed box,
 * so the page follows the text size and the phone. A page of rows is a native
 * form (`form`), on the list colour a form sits on.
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
      {props.form === undefined ? (
        <PlainBody {...props} />
      ) : (
        <FormBody {...props} />
      )}
      {props.pager !== undefined && (
        <View style={{ alignItems: "center" }}>{props.pager}</View>
      )}
      {props.dock ??
        (props.actions !== undefined && <Actions {...props.actions} />)}
    </View>
  );
}
