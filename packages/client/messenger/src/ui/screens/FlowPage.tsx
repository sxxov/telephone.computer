import type { ReactElement, ReactNode } from "react";
import { ScrollView, useWindowDimensions, View } from "react-native";
import { HIDDEN } from "../primitives/a11y";
import { ActionArea, type ActionAreaProps } from "../controls/ActionArea";
import { ActionAreaScope, useActionAreaInset } from "../controls/actionInset";
import { Callout, type CalloutProps } from "../feedback/Callout";
import { StepProgress } from "../feedback/StepProgress";
import { FormPlain } from "./form/FormPlain";
import { FormScreen as NativeForm } from "./form/NativeForm";
import {
  SelectableList,
  type SelectableListProps,
} from "../patterns/SelectableList";
import { SurfaceContext } from "../primitives/surfaceContext";
import { Text } from "../primitives/Text";
import { screenMargin } from "../theme/layout";
import type { Theme } from "../theme/theme";
import { useTheme } from "../theme/useTheme";
import {
  FlowBar,
  useLeaveFromRoot,
  type FlowMenu,
  type FlowSkip,
} from "./flow/FlowBar";
import {
  FlowDots,
  FlowPager,
  type FlowPageItem,
  type FlowPages,
} from "./flow/FlowPager";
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
  /**
   * Pages the person swipes through in place of one subtitle and picture
   * (How It Works): each brings its own, the title is the page shown's, and
   * the page indicator sits just above the action area (ui.md 1.4).
   */
  pages?: FlowPages;
  /**
   * The content is native groups (`FormSection`s: rows, text fields), so the
   * page is a native form (C132) whose first block is the title, subtitle,
   * picture and step progress. Without it the content is plain views.
   */
  form?: boolean;
  /**
   * The page is a picker (Choose Chats): the title, the words and the step
   * progress stay pinned under the bar, and `SelectableList` (the picked
   * strip, help, search, Select All and the rows, which alone scroll, R3-42)
   * fills the rest of the page. It takes `children`'s place.
   */
  picker?: Omit<SelectableListProps, "title" | "action">;
  /**
   * A plain block that heads the content, under the words and the step
   * progress, which (unlike the illustration) a person uses: About You's
   * photo. On a native form it is part of the form's first block.
   */
  lead?: ReactElement;
  children?: ReactNode;
  /**
   * An explanation under the content, in a callout (§0 R-10): what sharing a
   * Space's chats means, under its name's field (R3-48).
   */
  callout?: CalloutProps;
  /** A footnote under the content, in the caption style. */
  note?: string;
  action: ActionAreaProps;
  /** Passing the page: "Skip" at the bar's trailing side, the one decline of every flow page (AD0-78). */
  skip?: FlowSkip;
  /** The way out of the flow from its first page: the bar's close (an X), in back's place. */
  close?: () => void;
  /** Quiet actions behind the bar's overflow menu, after the text action: "Restore purchase". */
  menu?: FlowMenu;
  /**
   * A back that is not the stack's: a page with stages of its own steps back
   * through them, and the stack's back button and swipe give way to it.
   * Without it the page keeps the system's back (§0 R-8).
   */
  onBack?: () => void;
  /**
   * The page can also open its flow's stack from elsewhere (Link Your Chat
   * Apps from Settings): opened that way, it still has a way back.
   */
  opened?: boolean;
};

/** The scroll events the title reads arrive about once a frame. */
const SCROLL_THROTTLE = 16;

/** A page's words and picture: the subtitle, then the illustration a `section` under it. */
function Intro(props: r<FlowPageItem>) {
  const theme = useTheme();
  return (
    <View style={{ gap: theme.layout.section }}>
      <Text textStyle="body" tone="secondary">
        {props.subtitle}
      </Text>
      {props.illustration === undefined ? null : (
        <View {...HIDDEN}>{props.illustration}</View>
      )}
    </View>
  );
}

/** The page's words: its subtitle, or a pager of pages that each bring their words and picture. */
function Lead(props: r<FlowPageProps>) {
  if (props.pages !== undefined)
    return (
      <FlowPager
        pages={props.pages}
        render={(item: r<FlowPageItem>) => <Intro {...item} />}
      />
    );
  if (props.subtitle === undefined) return null;
  return (
    <Text textStyle="body" tone="secondary">
      {props.subtitle}
    </Text>
  );
}

/** The footnote, as a group's footer is drawn. */
function Note(props: r<{ children: string }>) {
  return (
    <Text textStyle="caption" tone="secondary">
      {props.children}
    </Text>
  );
}

/**
 * The gap from the step bar to the first block under it, and from the words above it to the bar: one number on
 * every flow page, whatever the first block is (a callout, a field, a picture, a card), and the same on both
 * platforms (AD2-13, R3-45). Pages without a step keep their blocks a `section` apart.
 */
function stepGap(theme: r<Theme>): number {
  return theme.spacing[6];
}

/** A block of the page, and whether it is the step bar, which the blocks beside it keep `stepGap` from. */
type Block = { key: string; node: ReactNode; step?: boolean };

/** The page's blocks in the order of the flow header, those the page has. */
function blocksOf(props: r<FlowPageProps>): readonly r<Block>[] {
  const parts: (r<Block> | null)[] = [
    props.pages === undefined && props.subtitle === undefined
      ? null
      : { key: "lead", node: <Lead {...props} /> },
    props.step === undefined
      ? null
      : {
          key: "step",
          step: true,
          node: (
            <StepProgress step={props.step.step} count={props.step.count} />
          ),
        },
    props.illustration === undefined || props.pages !== undefined
      ? null
      : {
          key: "picture",
          node: <View {...HIDDEN}>{props.illustration}</View>,
        },
    { key: "extra", node: props.lead },
    { key: "content", node: props.children },
    props.callout === undefined
      ? null
      : { key: "callout", node: <Callout {...props.callout} /> },
    props.note === undefined
      ? null
      : { key: "note", node: <Note>{props.note}</Note> },
  ];
  return parts.filter(
    (part: r<Block> | null): part is r<Block> =>
      part !== null &&
      part.node !== undefined &&
      part.node !== null &&
      part.node !== false,
  );
}

/**
 * The page's blocks, one `section` apart so the space above and below each
 * is the same (R3-46), except around the step bar, which is `stepGap` from
 * the words above it and the first block under it (R3-45, AD2-13). The flow
 * header is one order on every flow page (AD0-63): the title, the subtitle,
 * the step progress, then the picture, the content and the footnote.
 */
function Blocks(props: r<FlowPageProps>) {
  const theme = useTheme();
  const blocks = blocksOf(props);
  return (
    <View>
      {blocks.map((block: r<Block>, index: number) => {
        const before = blocks[index - 1];
        const gap =
          before === undefined
            ? 0
            : block.step === true || before.step === true
              ? stepGap(theme)
              : theme.layout.section;
        return (
          <View key={block.key} style={{ paddingTop: gap }}>
            {block.node}
          </View>
        );
      })}
    </View>
  );
}

/**
 * Android's large title in content, in `screenTitle` like every large title
 * (R3-11); the toolbar takes it once it has scrolled under the bar. iOS
 * draws the system's large title, and the blocks start the measured 16 pt
 * under its baseline.
 */
function Title(props: r<{ title: string; state: HeaderState | null }>) {
  const theme = useTheme();
  if (theme.platform === "ios") return null;
  // In a native form (no header state) the list already opens with its own small top padding.
  const formTop = props.state === null ? theme.spacing[2] : 0;
  return (
    <View
      {...(props.state === null ? {} : { onLayout: props.state.onTitleLayout })}
      style={{
        paddingTop: Math.max(0, theme.layout.item - formTop),
        paddingBottom: theme.layout.headerTitleToControl,
      }}
    >
      <Text textStyle="screenTitle" heading>
        {props.title}
      </Text>
    </View>
  );
}

/** Plain content in one scroll view, the title collapsing into Android's toolbar as it goes under it. */
function PlainBody(props: r<FlowPageProps & { state: HeaderState }>) {
  const theme = useTheme();
  const room = useEndRoom();
  const margins = screenMargin(
    theme.layout.screenMargins,
    useWindowDimensions().width,
  );
  // The page indicator sits over the content's end, which leaves room for it.
  const dots = props.pages === undefined ? 0 : theme.size.hit;
  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      automaticallyAdjustKeyboardInsets
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}
      onScroll={props.state.onScroll}
      scrollEventThrottle={SCROLL_THROTTLE}
      contentContainerStyle={{
        paddingHorizontal: margins.list,
        paddingBottom: room + dots + theme.layout.section,
      }}
    >
      <Title title={props.title} state={props.state} />
      <Blocks {...props} />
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
function FormBody(props: r<FlowPageProps>) {
  const theme = useTheme();
  const area = useActionAreaInset();
  const { children, note, callout, ...lead } = props;
  // The step progress is the lead's last block: nothing of the form's own comes between it and the first section.
  const endsInStep =
    props.step !== undefined &&
    props.lead === undefined &&
    (props.illustration === undefined || props.pages !== undefined);
  return (
    <NativeForm bottomInset={area} sectionGap={theme.layout.section}>
      <FormPlain lead tight={endsInStep}>
        <View>
          <Title title={props.title} state={null} />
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
function Body(props: r<FlowPageProps & { state: HeaderState }>) {
  if (props.picker !== undefined)
    return <PickerBody {...props} picker={props.picker} />;
  if (props.form === true) {
    const { state, ...form } = props;
    return <FormBody {...form} />;
  }
  return <PlainBody {...props} />;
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
  const leave = useLeaveFromRoot(props.opened === true);
  const back = props.onBack ?? leave;
  return (
    <SurfaceContext value={pageSurface(theme, "page")}>
      <HeaderBar
        header={header}
        state={state}
        page={pageColor(theme, "page")}
        ownBack={props.onBack !== undefined}
      />
      <FlowBar
        back={back}
        close={props.close}
        skip={props.skip}
        menu={props.menu}
      />
      <Body {...props} state={state} />
      {props.pages === undefined ? null : <FlowDots pages={props.pages} />}
      <ActionArea {...props.action} />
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
