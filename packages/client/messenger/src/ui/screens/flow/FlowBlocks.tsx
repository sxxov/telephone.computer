import type { ReactNode } from "react";
import { View } from "react-native";
import { HIDDEN } from "../../primitives/a11y";
import { Callout } from "../../feedback/Callout";
import { StepProgress } from "../../feedback/StepProgress";
import { Text } from "../../primitives/Text";
import type { Theme } from "../../theme/theme";
import { useTheme } from "../../theme/useTheme";
import type { HeaderState } from "../header/state";
import { FitPicture, type PictureFit } from "./FitPicture";
import { FlowPager, type FlowPageItem } from "./FlowPager";
import type { FlowPageProps } from "./types";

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
export function Note(props: r<{ children: string }>) {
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
export function stepGap(theme: r<Theme>): number {
  return theme.spacing[6];
}

/** A block of the page, and whether it is the step bar, which the blocks beside it keep `stepGap` from. */
type Block = { key: string; node: ReactNode; step?: boolean };

/** The page's blocks in the order of the flow header, those the page has. */
function blocksOf(
  props: r<FlowPageProps & { fit?: PictureFit }>,
): readonly r<Block>[] {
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
          node:
            props.fit === undefined ? (
              <View {...HIDDEN}>{props.illustration}</View>
            ) : (
              <FitPicture fit={props.fit}>{props.illustration}</FitPicture>
            ),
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
export function Blocks(props: r<FlowPageProps & { fit?: PictureFit }>) {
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
export function Title(
  props: r<{
    title: string;
    state: HeaderState | null;
    /** In a native form, whose list already opens with its own small top padding. */
    inForm?: boolean;
  }>,
) {
  const theme = useTheme();
  if (theme.platform === "ios") return null;
  const formTop = props.inForm === true ? theme.spacing[2] : 0;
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
