import { Icon as ComposeIcon } from "@expo/ui/jetpack-compose";
import { Image as SwiftUIImage } from "@expo/ui/swift-ui";
import type { ReactNode } from "react";
import { View } from "react-native";
import { NativeHost } from "../../primitives/NativeHost";
import {
  Icon,
  Stack,
  Text,
  Touchable,
  type IconProps,
  type TextProps,
} from "../../index";
import { NativeText } from "../../primitives";
import { useNativeIcon } from "../../symbols";
import type { TypeStyleName } from "../../theme/typeStyles";
import { useTheme } from "../../theme/useTheme";
import { Cluster, NOTHING, Note, Variant, Variants } from "../Demo";

const STYLES: readonly TextProps["textStyle"][] = [
  "screenTitle",
  "heading",
  "display",
  "sectionHeader",
  "rowTitle",
  "body",
  "supporting",
  "button",
  "smallButton",
  "caption",
  "micro",
  "tabLabel",
];

const TONES = ["default", "secondary", "tertiary", "destructive"] as const;

/**
 * What a style shows on its page: words, and for `display` a number, which is
 * what the style is for (a big number over a small unit) and fits the screen's
 * width at the largest text, in a native host too, where a line does not wrap.
 */
function samples(style: TextProps["textStyle"]): readonly [string, string] {
  return style === "display"
    ? ["12,480", "7,300"]
    : ["Dinner on Friday", "Aisha Rahman"];
}

const LONG =
  "A long line that is cut short at the end of its last line, as a row title or a preview is when the words run on";

/** The accent fill, which `onAccent` text sits on. */
function OnAccent(props: r<{ children: ReactNode }>) {
  const theme = useTheme();
  return (
    <View
      style={{
        alignSelf: "flex-start",
        backgroundColor: theme.color.accent.fill,
        borderRadius: theme.radius.card,
        padding: theme.spacing[3],
      }}
    >
      {props.children}
    </View>
  );
}

/**
 * The accent fill an `onAccent` glyph sits on: the circle of the primary icon
 * button it stands for (Send), never a rounded square (AD2-16).
 */
function OnAccentCircle(props: r<{ children: ReactNode }>) {
  const theme = useTheme();
  const side = theme.size.control.iconButton;
  return (
    <View
      style={{
        alignSelf: "flex-start",
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: theme.color.accent.fill,
        borderRadius: theme.radius.control,
        width: side,
        height: side,
      }}
    >
      {props.children}
    </View>
  );
}

/** A control that is disabled, so its content draws the one disabled look. */
export function Disabled(props: r<{ children: ReactNode }>) {
  return (
    <Touchable onPress={NOTHING} disabled accessibilityLabel="Disabled">
      {props.children}
    </Touchable>
  );
}

/** A paragraph that wraps to a short last line, and a heading that wraps to two. */
const PROSE =
  "To make memories, messages from these chats are processed on our servers, then discarded.";
const HEADING = "Your Space makes its memories from the chats you pick";

/** A number and its unit, in a caption wide enough to wrap between them (AD5-8). */
const TIED_NUMBER =
  "Every field is at least 48 dp tall, so the 48 dp target holds a fingertip, and a Space may share 10,000 messages a month.";
/** A last pair that cannot stay whole in a narrow measure (AD5-3), and a message in the same measure. */
const TIED_NARROW = "Could not prepare suggestions.";
/** A column that holds a short sentence, narrower than a bubble's, where a last pair that cannot stay whole breaks (AD5-3). */
const NARROW = 215;
/** A number parts from the noun it counts ("10,000 / messages") and stays with its unit ("48 dp"), where the line breaks between them (AD5-8). */
const COUNTED = "Up to 10,000 messages and 48 dp of room for each one";

/** Ties: a number with its unit and a last pair only where it fits (a message's words are the Bubble page's: its own width and time slot decide them). */
function TiesVariant() {
  return (
    <Variant name="Ties: a number stays with its unit (AD5-8); a last pair is tied only while it fits and leaves no short line before it; in a narrow measure the platform sets the lines (AD5-3)">
      <Text textStyle="caption" tone="secondary">
        {TIED_NUMBER}
      </Text>
      <View style={{ width: NARROW }}>
        <Text textStyle="body">{TIED_NARROW}</Text>
      </View>
      <View style={{ width: NARROW }}>
        <Text textStyle="body">{COUNTED}</Text>
      </View>
    </Variant>
  );
}

/** Two-line texts whose first thought ends within a sentence's reach of the balanced break (UL-68): they break after the full stop, comma or colon. */
const CLAUSES = [
  "We could not read this chat. Please try again in a moment.",
  "Sent to Mei, Ben and Aisha: they will see it when they next open the app.",
  "Nothing was lost, so you can carry on from where you were.",
] as const;

/** Two lines break where a thought ends when that costs little, never mid-clause when a stop is near the middle. */
function ClausesVariant() {
  return (
    <Variant name="Two lines: the break prefers a sentence end, a comma or a colon within 15 % of the balanced width">
      {/* The page's own width: every sample is a true two-line case at the default size, not a narrow box that forces a third line. */}
      {CLAUSES.map((text: string) => (
        <Text key={text} textStyle="body">
          {text}
        </Text>
      ))}
    </Variant>
  );
}

export function TextPage() {
  return (
    <Variants>
      {STYLES.map((style) => (
        <Variant key={style} name={`${style}, regular and strong`}>
          <Text textStyle={style}>{samples(style)[0]}</Text>
          <Text textStyle={style} strong>
            {samples(style)[1]}
          </Text>
        </Variant>
      ))}
      <Variant name="Tones">
        {TONES.map((tone) => (
          <Text key={tone} textStyle="body" tone={tone}>
            {tone}
          </Text>
        ))}
        <OnAccent>
          <Text textStyle="body" tone="onAccent">
            onAccent
          </Text>
        </OnAccent>
      </Variant>
      <Variant name="Disabled (in a disabled control, every tone)">
        <Disabled>
          <Stack gap="item">
            {TONES.map((tone) => (
              <Text key={tone} textStyle="body" tone={tone}>
                {tone}
              </Text>
            ))}
          </Stack>
        </Disabled>
      </Variant>
      <Variant name="Align start, center, end">
        {(["start", "center", "end"] as const).map((align) => (
          <Text key={align} textStyle="supporting" align={align}>
            {align}
          </Text>
        ))}
      </Variant>
      <Variant name="One line, two lines">
        <Text textStyle="rowTitle" lines={1}>
          {LONG}
        </Text>
        <Text textStyle="supporting" tone="secondary" lines={2}>
          {LONG}
        </Text>
      </Variant>
      <Variant name="Line breaks: prose fills its measure and ends on two words; a heading and centred words balance; a snippet cut to two lines fills its first (AD4-8)">
        <Text textStyle="supporting">{PROSE}</Text>
        <Text textStyle="heading" align="center">
          {HEADING}
        </Text>
        <Text textStyle="supporting" tone="secondary" align="center">
          {PROSE}
        </Text>
        <Text textStyle="supporting" tone="secondary" lines={2}>
          {PROSE}
        </Text>
      </Variant>
      <TiesVariant />
      <ClausesVariant />
      <Variant name="Mono and selectable; a heading">
        <Text textStyle="body" mono selectable>
          ABCD-1234
        </Text>
        <Text textStyle="sectionHeader" heading>
          Announced as a heading
        </Text>
      </Variant>
    </Variants>
  );
}

export function NativeTextPage() {
  return (
    <Variants>
      <Note>
        Text inside a SwiftUI or Compose host, in the same styles and tones (kit
        only).
      </Note>
      {STYLES.map((style) => (
        <Variant key={style} name={style}>
          <NativeHost matchContents>
            <NativeText textStyle={style}>{samples(style)[0]}</NativeText>
          </NativeHost>
          <NativeHost matchContents>
            <NativeText textStyle={style} strong>
              {samples(style)[1]}
            </NativeText>
          </NativeHost>
        </Variant>
      ))}
      <Variant name="Tones">
        {TONES.map((tone) => (
          <NativeHost key={tone} matchContents>
            <NativeText textStyle="body" tone={tone}>
              {tone}
            </NativeText>
          </NativeHost>
        ))}
      </Variant>
      <Variant name="Disabled">
        <Disabled>
          <NativeHost matchContents>
            <NativeText textStyle="body">In a disabled control</NativeText>
          </NativeHost>
        </Disabled>
      </Variant>
      <Variant name="One line">
        <NativeHost matchContents={{ vertical: true }}>
          <NativeText textStyle="rowTitle" lines={1}>
            {LONG}
          </NativeText>
        </NativeHost>
      </Variant>
    </Variants>
  );
}

/** The size roles (an avatar's glyph sizes are the identity pages'; the Icons page measures them). */
type IconRole = Extract<IconProps["size"], string>;

/** The text style an icon role sits beside, to show the glyph against it: its own for a glyph beside words, body for one on its own. */
function wordsOf(
  size: IconRole,
  sizes: r<ReturnType<typeof useTheme>["size"]["icon"]>,
): TypeStyleName {
  const spec = sizes[size];
  return spec.kind === "text" ? spec.style : "body";
}

/** One role drawn in a native host, as a Compose or SwiftUI control draws its glyph. */
function NativeGlyph(props: r<{ size: IconRole }>) {
  const theme = useTheme();
  const symbol = useNativeIcon("memory", props.size);
  if (theme.platform === "ios")
    return (
      <NativeHost matchContents>
        <SwiftUIImage
          systemName={symbol.ios}
          size={symbol.size}
          color={symbol.color}
        />
      </NativeHost>
    );
  if (symbol.android === null) return null;
  return (
    <NativeHost matchContents>
      <ComposeIcon
        source={symbol.android}
        size={symbol.size}
        tint={symbol.color}
      />
    </NativeHost>
  );
}

export function IconPage() {
  const theme = useTheme();
  const sizes = Object.keys(theme.size.icon) as IconRole[];
  return (
    <Variants>
      {sizes.map((size) => (
        <Variant key={size} name={`${size}: tones, beside its text`}>
          <Cluster>
            <Icon name="memory" size={size} />
            <Icon name="search" size={size} tone="secondary" />
            <Icon name="forward" size={size} tone="tertiary" />
            <Icon name="trash" size={size} tone="destructive" />
            <Stack direction="horizontal" gap="item" align="center">
              <Icon name="people" size={size} />
              <Text textStyle={wordsOf(size, theme.size.icon)}>Members</Text>
            </Stack>
          </Cluster>
        </Variant>
      ))}
      <Variant name="onAccent, and disabled">
        <Cluster>
          <OnAccentCircle>
            <Icon name="send" size="iconButton" tone="onAccent" />
          </OnAccentCircle>
          <Disabled>
            <Stack direction="horizontal" gap="item" align="center">
              <Icon name="trash" size="button" tone="destructive" />
              <Text textStyle="button" tone="destructive">
                Delete
              </Text>
            </Stack>
          </Disabled>
        </Cluster>
      </Variant>
      <Variant name="In a native host (useNativeIcon), each role">
        <Cluster>
          {sizes.map((size) => (
            <NativeGlyph key={size} size={size} />
          ))}
        </Cluster>
      </Variant>
    </Variants>
  );
}
