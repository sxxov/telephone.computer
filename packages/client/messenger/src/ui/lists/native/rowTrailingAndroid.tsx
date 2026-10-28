import {
  AnimatedVisibility,
  Box,
  EnterTransition,
  ExitTransition,
  LoadingIndicator,
  LinearProgressIndicator,
  RNHostView,
  Row,
  Switch,
  Text as ComposeText,
} from "@expo/ui/jetpack-compose";
import {
  alpha,
  background,
  clip,
  Shapes,
  onSizeChanged,
  size,
  width,
} from "@expo/ui/jetpack-compose/modifiers";
import type { ReactElement } from "react";
import { androidColor } from "../../primitives/nativeModifiers";
import { Badge } from "../../identity/Badge";
import { ArrivingSlot } from "./arrivingSlot";
import { Pending, useSubtitleBox } from "../../feedback/pending";
import { useLoaderVisible } from "../../feedback/useLoaderVisible";
import type { Theme } from "../../theme/theme";
import { nativeFont } from "../../theme/typeStyles";
import { useTheme } from "../../theme/useTheme";
import { ComposeButtonPart } from "../../controls/native/ButtonAndroid";
import { progressDone, rowButtonLook, type NativeRowProps } from "./contentRow";

/** A value still on its way (C146): its ink bar at the value's size. */
function valueInk(chars: number): ReactElement {
  // The words' own line sets the height: an unseen no-break space, the bar beside it.
  return (
    <Box contentAlignment="centerEnd">
      <ComposeText modifiers={[alpha(0)]}>{"\u00A0"}</ComposeText>
      <RNHostView matchContents>
        <Pending.Value chars={chars} />
      </RNHostView>
    </Box>
  );
}

/**
 * A value at the row's end, or its ink while it is on its way, before M3's chevron when the row opens a page. The
 * chevron is outside the slot that cross-fades, so it stays whole as the ink gives way to the words.
 */
function valueOf(
  trailing: r<
    | { kind: "value"; value: string; chevron?: boolean }
    | { kind: "pending"; chars: number; chevron?: boolean }
  >,
  theme: r<Theme>,
  chevron: r<ReactElement> | null,
): ReactElement {
  const slot = (
    <ArrivingSlot
      pending={trailing.kind === "pending"}
      ink={() => valueInk(trailing.kind === "pending" ? trailing.chars : 0)}
      words={() =>
        trailing.kind === "value" ? (
          <ComposeText>{trailing.value}</ComposeText>
        ) : null
      }
      align="centerEnd"
    />
  );
  if (trailing.chevron !== true || chevron === null) return slot;
  return (
    <Row
      verticalAlignment="center"
      horizontalArrangement={{ spacedBy: theme.spacing[2] }}
    >
      {slot}
      {chevron}
    </Row>
  );
}

/**
 * A subtitle's ink bar, drawn by Compose itself in the skeleton's ink at the bar's final size. It is not a hosted React
 * Native view: two rows that each led with a hosted symbol and showed a hosted subtitle bar put the main thread into a
 * requestLayout loop (`ExpoView.requestLayout` posting `measureAndLayout` inside the lazy list, 100 % of the thread, no
 * frame drawn, and every later link stayed on the previous screen; the catalogue's "Pending rows" page was the case, UL-72
 * rounds 4 to 6). The bar stands still: the one shimmer sweeps the bars that React Native draws.
 */
function SubtitleInk() {
  const theme = useTheme();
  const box = useSubtitleBox();
  return (
    <Box
      modifiers={[
        size(box.width, box.height),
        clip(Shapes.RoundedCorner(box.height / 2)),
        background(androidColor(theme.color.skeleton.ink)),
      ]}
    />
  );
}

/** A subtitle still on its way (C146): its ink bar beside the unseen words that set the line's height. */
export function pendingSubtitle(): ReactElement {
  return (
    <Box contentAlignment="centerStart">
      <ComposeText
        style={nativeFont("supporting", "android")}
        modifiers={[alpha(0)]}
      >
        {"\u00A0"}
      </ComposeText>
      <SubtitleInk />
    </Box>
  );
}

/** M3's linear bar at the row's end: a share done, or moving while it cannot be told (`null`). */
function progressOf(value: number | null, theme: r<Theme>): ReactElement {
  return (
    <LinearProgressIndicator
      {...(value === null ? {} : { progress: value })}
      color={androidColor(theme.color.accent.fill)}
      trackColor={androidColor(theme.color.surface.screen.inset)}
      modifiers={[width(theme.size.control.progress)]}
    />
  );
}

/**
 * A busy row's mark (UL-73-SPACE-4): M3 Expressive's loading indicator at the trailing icon's size in the secondary tone,
 * which comes up only once the wait has lasted 300 ms and stays at least 500 ms (the loader's rule, `useLoaderVisible`),
 * fading in and out. Its room is always there, so the row does not change when it comes or goes.
 */
function BusyMark() {
  const theme = useTheme();
  const shown = useLoaderVisible(true);
  const room = theme.size.icon.row;
  const box = room.kind === "alone" ? room.glyph : theme.size.hit;
  return (
    <Box modifiers={[size(box, box)]}>
      <AnimatedVisibility
        visible={shown}
        enterTransition={EnterTransition.fadeIn()}
        exitTransition={ExitTransition.fadeOut()}
      >
        <LoadingIndicator
          color={androidColor(theme.color.text.secondary)}
          modifiers={[size(box, box)]}
        />
      </AnimatedVisibility>
    </Box>
  );
}

/**
 * What trails the row: a value, a count, a spinner or bar, M3's chevron, its button or a switch. From large text (`under`) a
 * value, bar or button is not at the row's end but under the words (`underOf`), so the title keeps the row's width and a
 * button keeps its words whole (LT-2); the spinner of a busy row stays at the end, the button's place under the words kept.
 */
export function trailingOf(
  row: r<NativeRowProps>,
  theme: r<Theme>,
  chevron: r<ReactElement> | null,
  under: boolean,
): ReactElement | null {
  const trailing = row.trailing;
  if (row.busy === true) return <BusyMark />;
  if (under) return null;
  return trailingKindOf(row, theme, chevron);
}

/** One trailing kind, drawn at the row's end or under its words. */
export function trailingKindOf(
  row: r<NativeRowProps>,
  theme: r<Theme>,
  chevron: r<ReactElement> | null,
): ReactElement | null {
  const trailing = row.trailing;
  switch (trailing?.kind) {
    case undefined:
      return null;
    case "value":
    case "pending":
      return valueOf(trailing, theme, chevron);
    case "badge":
      return (
        <RNHostView matchContents>
          <Badge count={trailing.count} />
        </RNHostView>
      );
    case "chevron":
      return chevron;
    case "progress":
      return progressDone(trailing.value)
        ? null
        : progressOf(trailing.value, theme);
    case "button":
      // The kit's small button (UL-11): M3 Expressive's tonal button, its glyph before its words, red for a loss.
      return row.placeholderFrame === undefined ? (
        <ComposeButtonPart look={rowButtonLook(trailing)} />
      ) : (
        // A placeholder's button reports its drawn size, which its skeleton's pill takes.
        <Box modifiers={[onSizeChanged(row.placeholderFrame)]}>
          <ComposeButtonPart look={rowButtonLook(trailing)} />
        </Box>
      );
    case "switch":
      return (
        <Switch
          value={trailing.value}
          enabled={row.disabled !== true && trailing.disabled !== true}
        />
      );
  }
}
