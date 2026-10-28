import {
  HStack,
  Image,
  ProgressView,
  RNHostView,
  Text,
  ZStack,
} from "@expo/ui/swift-ui";
import {
  font,
  foregroundStyle,
  frame,
  onGeometryChange,
  opacity,
  progressViewStyle,
  tint,
} from "@expo/ui/swift-ui/modifiers";
import { useRef } from "react";
import { useWindowDimensions } from "react-native";
import { ICONS } from "../../icons";
import { SwiftButtonPart } from "../../controls/native/ButtonIos";
import type { Theme } from "../../theme/theme";
import { nativeFont } from "../../theme/typeStyles";
import { useTheme } from "../../theme/useTheme";
import { progressDone, rowButtonLook, type NativeRowProps } from "./contentRow";
import { ArrivalInk, useArrival, wordsFade } from "../../feedback/arrival";
import { Pending } from "../../feedback/pending";

/**
 * Whether a row's value, bar or button goes under its title (AD2-11): from
 * the layout's large-text threshold, as the system's accessibility layout
 * does, because beside a title it squeezes the title into a column or breaks
 * its own words ("Re-voke"). A row with nothing of those keeps one line.
 */
export function useTrailingUnder(row: r<NativeRowProps>): boolean {
  const theme = useTheme();
  const { fontScale } = useWindowDimensions();
  const kind = row.trailing?.kind;
  return (
    fontScale >= theme.layout.largeTextFrom &&
    (kind === "value" ||
      kind === "pending" ||
      kind === "progress" ||
      kind === "button")
  );
}

type TrailingProps = { row: NativeRowProps; theme: Theme };

/**
 * The row's value, in the title's size and the secondary tone; a value still on its way is its placeholder (C146) that
 * cross-fades into it in place (`useArrival`): the words are laid out unseen while the ink stands, so the slot has its
 * final size.
 */
function Value(props: r<TrailingProps>) {
  const { row, theme } = props;
  const trailing = row.trailing;
  const arrival = useArrival(trailing?.kind === "pending");
  if (trailing?.kind !== "value" && trailing?.kind !== "pending") return null;
  const words = (
    <Text
      modifiers={[
        font(nativeFont("rowTitle", "ios")),
        // The words' own line sets the height of the slot; before they arrive it is an unseen no-break space.
        foregroundStyle(theme.color.text.secondary),
        ...wordsFade(arrival),
      ]}
    >
      {trailing.kind === "value" ? trailing.value : "\u00A0"}
    </Text>
  );
  if (arrival.plain) return words;
  return (
    <ZStack alignment="trailing">
      {words}
      {arrival.inked && (
        <RNHostView matchContents>
          <ArrivalInk fade={arrival.fade}>
            <Pending.Value
              chars={trailing.kind === "pending" ? trailing.chars : 2}
            />
          </ArrivalInk>
        </RNHostView>
      )}
    </ZStack>
  );
}

/** How far something has come, as a bar; a finished one shows nothing (AD0-77). */
function Bar(props: r<TrailingProps>) {
  const { row, theme } = props;
  const trailing = row.trailing;
  if (trailing?.kind !== "progress" || progressDone(trailing.value))
    return null;
  return (
    <ProgressView
      {...(trailing.value === null ? {} : { value: trailing.value })}
      modifiers={[
        progressViewStyle("linear"),
        tint(theme.color.accent.fill),
        frame({ width: theme.size.control.progress }),
      ]}
    />
  );
}

/** A placeholder's button, reporting its drawn size to the skeleton that stands for it. */
function MeasuredButton(
  props: r<{
    look: ReturnType<typeof rowButtonLook>;
    report: NonNullable<NativeRowProps["placeholderFrame"]>;
  }>,
) {
  const { report } = props;
  const measure = useRef(
    onGeometryChange((box: r<{ width: number; height: number }>) =>
      report({ width: box.width, height: box.height }),
    ),
  );
  return (
    <HStack modifiers={[measure.current]}>
      <SwiftButtonPart look={props.look} inRow />
    </HStack>
  );
}

/** The row's own button: the kit's small one, Liquid Glass (§0 R-3), its glyph before its words, red for a loss. */
function RowButton(props: r<TrailingProps>) {
  const trailing = props.row.trailing;
  if (trailing?.kind !== "button") return null;
  const look = rowButtonLook(trailing);
  const report = props.row.placeholderFrame;
  if (report !== undefined)
    return <MeasuredButton look={look} report={report} />;
  return <SwiftButtonPart look={look} inRow />;
}

/** Which part of a row's trailing content is drawn: all of it at the row's end, or the half that goes under the title, or the half that stays at the end. */
export type TrailingPart = "all" | "under" | "end";

/**
 * What trails the row, in one order: its value, a spinner, a bar, the
 * disclosure chevron, then its button. At the row's end beside the title; from
 * large text (`useTrailingUnder`) the value, bar and button go under the title
 * at their own width (`under`) and the spinner and chevron stay at the end.
 */
export function Trailing(props: r<TrailingProps & { part: TrailingPart }>) {
  const { row, theme, part } = props;
  const trailing = row.trailing;
  const under = part !== "end";
  const end = part !== "under";
  return (
    <>
      {under && <Value row={row} theme={theme} />}
      {end && row.busy === true && (
        <ProgressView modifiers={[progressViewStyle("circular")]} />
      )}
      {under && <Bar row={row} theme={theme} />}
      {end &&
        (trailing?.kind === "chevron" ||
          ((trailing?.kind === "value" || trailing?.kind === "pending") &&
            trailing.chevron === true)) && (
          <Image
            systemName={ICONS.forward.ios}
            modifiers={[
              font(nativeFont("caption", "ios", { strong: true })),
              foregroundStyle(theme.color.text.tertiary),
            ]}
          />
        )}
      {under && <RowButton row={row} theme={theme} />}
    </>
  );
}
