import { useNavigation } from "expo-router";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  ScrollView,
  useWindowDimensions,
  View,
  type LayoutChangeEvent,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ActionArea, actionFade } from "../controls/ActionArea";
import { ActionAreaScope, useActionAreaInset } from "../controls/actionInset";
import { Callout } from "../feedback/Callout";
import { FormPlain } from "./form/FormPlain";
import { FormScreen as NativeForm } from "./form/NativeForm";
import { SelectableList } from "../patterns/SelectableList";
import { SurfaceContext } from "../primitives/surfaceContext";
import { screenMargin } from "../theme/layout";
import { useTheme } from "../theme/useTheme";
import { usePictureFit } from "./flow/FitPicture";
import { Blocks, Note, stepGap, Title } from "./flow/FlowBlocks";
import { FlowBar, useLeaveFromRoot } from "./flow/FlowBar";
import { FlowDots } from "./flow/FlowPager";
import type { FlowPageProps } from "./flow/types";
import { HeaderBar } from "./header/HeaderBar";
import { useBarRoom } from "./header/barRoom";
import { leadTrack, useHeaderState, type HeaderState } from "./header/state";
import type { RestState } from "./header/types";
import { pageColor, pageSurface } from "./surfaces";

export type { FlowPageProps } from "./flow/types";

/** The scroll events the title reads arrive about once a frame. */
const SCROLL_THROTTLE = 16;

/**
 * What a page that rests at its end tells its bar (iOS): it has scrolled the large title away (`hold`), it fits after
 * all (`fits`), and the person has scrolled (`release`).
 */
type FlowRest = { hold: () => void; fits: () => void; release: () => void };

/**
 * From this text scale a page that rests at its end is taken to overflow before it is laid out, so its bar is inline
 * in the page's first render, which the push carries in: a bar changed after the push has begun waits for its end.
 * The link pages hold 5 to 6 screens' worth of words at the largest standard size (scale 1.353) and fit with room to
 * spare at the default; a layout that finds otherwise gives the large title back (`fits`).
 */
const REST_FROM_SCALE = 1.2;

/** The stack's event a screen's transition ends with, as far as the page reads it. */
type Transitions = {
  addListener: (type: "transitionEnd", listener: () => void) => () => void;
};

/**
 * Plain content in one scroll view, the title collapsing into Android's
 * toolbar as it goes under it. Nothing is left to the system's inset
 * adjustment (AD0-81, AD1-17): iOS starts the blocks `bar.room` under the top,
 * where the large title ends, and every page ends them clear of the action
 * area and its fade. The blocks fit above the area when they can: the
 * picture gives up height first (`usePictureFit`, AD3-5), and what still does
 * not fit scrolls. A page that rests at its end (`restAtEnd`) opens with the
 * end in view, so what its action answers is above the action, and keeps it
 * there as the page's room settles until the person scrolls.
 */
function PlainBody(
  props: r<FlowPageProps & { state: HeaderState; rest: FlowRest }>,
) {
  const theme = useTheme();
  const margins = screenMargin(
    theme.layout.screenMargins,
    useWindowDimensions().width,
  );
  const bar = useBarRoom();
  const area = useActionAreaInset();
  const end = Math.max(area, useSafeAreaInsets().bottom);
  // The page indicator sits over the content's end, which leaves room for it.
  const dots = props.pages === undefined ? 0 : theme.size.hit;
  // The area reports its fade with it, which is the page's room above the buttons: no further gap of its own.
  const bottom = end + dots;
  const [blocks, setBlocks] = useState<number | null>(null);
  const scroller = useRef<ScrollView>(null);
  const atEnd = useRef(props.restAtEnd === true);
  const sizes = useRef({ viewport: 0, content: 0 });
  // A page over by no more than the area's fade loses nothing to it: it stays at its top (and its bar unlifted) then.
  const fade = actionFade(theme);
  const ios = theme.platform === "ios";
  const holdEnd = () => {
    const { viewport, content } = sizes.current;
    if (!atEnd.current || viewport <= 0) return;
    if (content - viewport <= fade) {
      if (ios && content > 0) props.rest.fits();
      return;
    }
    scroller.current?.scrollToEnd({ animated: false });
    // The bar is told in the same pass, so its inline title is there in the page's first frame, not when the system
    // has read the scroll (it read it a push later on some runs: the title came in one frame after the page settled).
    if (ios) props.rest.hold();
  };
  const fit = usePictureFit(
    bar.height === null ? null : bar.height - bar.room - bottom,
    blocks,
  );
  return (
    <ScrollView
      ref={scroller}
      onLayout={(event: r<LayoutChangeEvent>) => {
        bar.onLayout(event);
        sizes.current.viewport = event.nativeEvent.layout.height;
        holdEnd();
      }}
      onContentSizeChange={(_width: number, height: number) => {
        sizes.current.content = height;
        holdEnd();
      }}
      onScrollBeginDrag={() => {
        atEnd.current = false;
        if (ios) props.rest.release();
      }}
      contentInsetAdjustmentBehavior="never"
      automaticallyAdjustKeyboardInsets
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      showsVerticalScrollIndicator={false}
      onScroll={(event: Parameters<HeaderState["onScroll"]>[0]) => {
        bar.onScroll(event);
        props.state.onScroll(event);
      }}
      scrollEventThrottle={SCROLL_THROTTLE}
      contentContainerStyle={{
        paddingTop: bar.room,
        paddingHorizontal: margins.list,
        paddingBottom: bottom,
      }}
    >
      <View
        onLayout={(event: r<LayoutChangeEvent>) =>
          setBlocks(event.nativeEvent.layout.height)
        }
      >
        <Title title={props.title} state={props.state} />
        <Blocks {...props} fit={fit} />
      </View>
    </ScrollView>
  );
}

/**
 * A picker: the title (Android), the words and the step progress pinned in
 * the page's margins, then the list, which fills the rest and alone scrolls.
 * iOS draws its large title in an opaque bar, under which the page starts.
 */
function PickerBody(
  props: r<
    FlowPageProps & {
      picker: NonNullable<FlowPageProps["picker"]>;
      state: HeaderState;
    }
  >,
) {
  const theme = useTheme();
  const margins = screenMargin(
    theme.layout.screenMargins,
    useWindowDimensions().width,
  );
  const { children, note, callout, picker, state, ...lead } = props;
  return (
    <View style={{ flex: 1 }}>
      <View
        style={{
          paddingHorizontal: margins.list,
          // The list's first block (its callout, its field) is as far under the step bar as every other page's first block (AD2-13).
          paddingBottom:
            lead.step === undefined ? theme.layout.item : stepGap(theme),
        }}
      >
        <Title title={props.title} state={state} />
        <Blocks {...lead} />
      </View>
      <SelectableList {...picker} />
    </View>
  );
}

/**
 * Native groups: the form is the page's scroll view, and its first block is
 * the title (Android), the words, the picture and the step progress, in the
 * page's margins; the footnote is its last. Its sections are a `section`
 * apart, as a plain page's blocks are (AD0-72). The native list reports no
 * scroll, so Android's title scrolls away with it and the toolbar keeps none.
 * The callout and the footnote are flush blocks, on the page's one margin as
 * the groups are (AD0-100).
 */
function FormBody(props: r<FlowPageProps & { state: HeaderState }>) {
  const theme = useTheme();
  const area = useActionAreaInset();
  const { children, note, callout, state, ...lead } = props;
  // The step progress is the lead's last block: nothing of the form's own comes between it and the first section.
  const endsInStep =
    props.step !== undefined &&
    props.lead === undefined &&
    (props.illustration === undefined || props.pages !== undefined);
  return (
    <NativeForm bottomInset={area} sectionGap={theme.layout.section}>
      <FormPlain lead tight={endsInStep} track={leadTrack(state)}>
        <View>
          <Title title={props.title} state={state} inForm />
          <Blocks {...lead} />
        </View>
      </FormPlain>
      {children}
      {callout === undefined ? null : (
        <FormPlain flush>
          <Callout {...callout} />
        </FormPlain>
      )}
      {note === undefined ? null : (
        <FormPlain flush>
          <Note>{note}</Note>
        </FormPlain>
      )}
    </NativeForm>
  );
}

/** The page's content: a picker, a native form, or plain views. */
function Body(
  props: r<FlowPageProps & { state: HeaderState; rest: FlowRest }>,
) {
  const { rest, ...page } = props;
  if (page.picker !== undefined)
    return <PickerBody {...page} picker={page.picker} />;
  if (page.form === true) return <FormBody {...page} />;
  return <PlainBody {...page} rest={rest} />;
}

/** The page inside its action area's scope, so its end reads the area's room. */
function FlowBody(props: r<FlowPageProps>) {
  const theme = useTheme();
  // A picker's top is pinned, so iOS draws its bar opaque and the page starts under it.
  const header = {
    title: props.title,
    ...(props.picker === undefined ? {} : { opaque: true }),
  };
  const state = useHeaderState(header);
  const fontScale = useWindowDimensions().fontScale;
  const assumed =
    props.restAtEnd === true &&
    theme.platform === "ios" &&
    fontScale >= REST_FROM_SCALE;
  const [rest, setRest] = useState<RestState | undefined>(
    assumed ? "held" : undefined,
  );
  // The bar is inline for the push only: the system's large title comes back once the screen is in place, where the
  // page already rests at its end, so nothing changes on screen, and a drag then finds the bar as it always was
  // (switched during the drag, the large title came back with the page 62 pt short of its top).
  const arrived = useRef(false);
  const flowRest = useMemo<FlowRest>(
    () => ({
      hold: () =>
        setRest(
          (now: RestState | undefined) =>
            now ?? (arrived.current ? undefined : "held"),
        ),
      fits: () =>
        setRest((now: RestState | undefined) =>
          now === "held" ? undefined : now,
        ),
      release: () =>
        setRest((now: RestState | undefined) =>
          now === "held" ? "released" : now,
        ),
    }),
    [],
  );
  const navigation = useNavigation<Transitions>();
  useEffect(
    () =>
      navigation.addListener("transitionEnd", () => {
        arrived.current = true;
        flowRest.release();
      }),
    [navigation, flowRest],
  );
  const leave = useLeaveFromRoot(props.opened === true);
  const back = props.onBack ?? leave;
  return (
    <SurfaceContext value={pageSurface(theme, "page")}>
      <HeaderBar
        header={header}
        state={state}
        page={pageColor(theme, "page")}
        ownBack={props.onBack !== undefined}
        {...(rest === undefined ? {} : { rest })}
      >
        <FlowBar
          back={back}
          close={props.close}
          skip={props.skip}
          menu={props.menu}
        />
        <Body {...props} state={state} rest={flowRest} />
        <ActionArea {...props.action} />
        {/* After the area, so the indicator is drawn over the area's fade, not under it. */}
        {props.pages === undefined ? null : <FlowDots pages={props.pages} />}
      </HeaderBar>
    </SurfaceContext>
  );
}

/**
 * One template for every first-run and new-Space step (RFC §7.9): the bar
 * with the system's back (or the page's own, `onBack`) and an optional Skip,
 * the large title in `screenTitle` on both platforms (the system's on iOS,
 * drawn in content on Android and moving into the toolbar as it scrolls
 * away), the subtitle, the step progress with the same room above and below
 * it, an illustration slot (or pages that each bring their own words and
 * picture, with the page indicator), the content (plain views, native groups
 * with `form`, or a picker's list with `picker`), a footnote, and the bottom
 * action with one prominent primary (§0 R-4). Every
 * block is a `section` apart, so the page's vertical rhythm is symmetric
 * (R3-45, R3-46). It replaces `FirstRunPage` and `StepFrame`.
 */
export function FlowPage(props: r<FlowPageProps>) {
  return (
    <ActionAreaScope>
      <FlowBody {...props} />
    </ActionAreaScope>
  );
}
