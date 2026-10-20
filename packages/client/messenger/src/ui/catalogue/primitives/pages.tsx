import { NativeHost } from "../../components/NativeHost";
import {
  Box,
  Icon,
  Stack,
  Surface,
  Text,
  Touchable,
  type BoxProps,
  type IconProps,
  type StackProps,
  type SurfaceProps,
  type TextProps,
  type TouchableProps,
} from "../../index";
import { NativeText } from "../../primitives";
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

const TONES: readonly NonNullable<TextProps["tone"]>[] = [
  "default",
  "secondary",
  "tertiary",
  "destructive",
];

export function TextPage() {
  return (
    <Variants>
      {STYLES.map((style) => (
        <Variant key={style} name={style}>
          <Text textStyle={style}>Dinner on Friday</Text>
          <Text textStyle={style} strong>
            Dinner on Friday (strong)
          </Text>
        </Variant>
      ))}
      <Variant name="Tones">
        {TONES.map((tone) => (
          <Text key={tone} textStyle="body" tone={tone}>
            {tone}
          </Text>
        ))}
      </Variant>
      <Variant name="Mono, selectable, centred, one line">
        <Text textStyle="body" mono selectable align="center">
          ABCD-1234
        </Text>
        <Text textStyle="body" lines={1}>
          A long line that is cut short at the end of its one line, as a row
          title is
        </Text>
      </Variant>
    </Variants>
  );
}

export function NativeTextPage() {
  return (
    <Variants>
      <Note>
        Text inside a SwiftUI or Compose host, in the same styles (kit only).
      </Note>
      {STYLES.map((style) => (
        <Variant key={style} name={style}>
          <NativeHost matchContents>
            <NativeText textStyle={style}>Dinner on Friday</NativeText>
          </NativeHost>
        </Variant>
      ))}
    </Variants>
  );
}

const SIZES: readonly IconProps["size"][] = [
  "inline",
  "row",
  "button",
  "buttonSmall",
  "chip",
  "hero",
];

export function IconPage() {
  return (
    <Variants>
      {SIZES.map((size) => (
        <Variant key={size} name={size}>
          <Cluster>
            <Icon name="memory" size={size} />
            <Icon name="search" size={size} tone="secondary" />
            <Icon name="trash" size={size} tone="destructive" />
          </Cluster>
        </Variant>
      ))}
    </Variants>
  );
}

const LEVELS: readonly SurfaceProps["level"][] = ["base", "raised", "inset"];

export function SurfacePage() {
  return (
    <Variants>
      {LEVELS.map((level) => (
        <Variant key={level} name={level}>
          <Surface level={level} padding="item">
            <Text textStyle="body">On the {level} level</Text>
          </Surface>
        </Variant>
      ))}
      <Variant name="Raised, square">
        <Surface level="raised" shape="none" padding="section">
          <Text textStyle="body">Section padding, no corners</Text>
        </Surface>
      </Variant>
    </Variants>
  );
}

const PADDINGS: readonly NonNullable<BoxProps["padding"]>[] = [
  "item",
  "section",
  { horizontal: "screenMargin" },
];

export function BoxPage() {
  return (
    <Variants>
      {PADDINGS.map((padding) => (
        <Variant
          key={JSON.stringify(padding)}
          name={`Padding ${JSON.stringify(padding)}`}
        >
          <Surface level="inset">
            <Box padding={padding}>
              <Text textStyle="body">Inside the box</Text>
            </Box>
          </Surface>
        </Variant>
      ))}
    </Variants>
  );
}

const STACKS: readonly (StackProps & { name: string })[] = [
  { name: "Vertical, item gap", gap: "item" },
  {
    name: "Horizontal, item gap, centred",
    direction: "horizontal",
    gap: "item",
    align: "center",
  },
  { name: "Horizontal, spread", direction: "horizontal", justify: "between" },
  {
    name: "Horizontal, wrapping, section gap",
    direction: "horizontal",
    gap: "section",
    wrap: true,
  },
];

export function StackPage() {
  return (
    <Variants>
      {STACKS.map(({ name, ...stack }) => (
        <Variant key={name} name={name}>
          <Stack {...stack}>
            <Text textStyle="body">One</Text>
            <Text textStyle="body">Two</Text>
            <Text textStyle="body">Three</Text>
          </Stack>
        </Variant>
      ))}
    </Variants>
  );
}

const TOUCHABLES: readonly (Omit<TouchableProps, "children"> & {
  name: string;
})[] = [
  { name: "Control", onPress: NOTHING, accessibilityLabel: "Open" },
  {
    name: "Row",
    onPress: NOTHING,
    feedback: "row",
    accessibilityLabel: "Open the row",
  },
  {
    name: "Disabled",
    onPress: NOTHING,
    disabled: true,
    accessibilityLabel: "Open, disabled",
  },
  {
    name: "Busy",
    onPress: NOTHING,
    busy: true,
    accessibilityLabel: "Open, busy",
  },
];

export function TouchablePage() {
  return (
    <Variants>
      {TOUCHABLES.map(({ name, ...touchable }) => (
        <Variant key={name} name={name}>
          <Touchable {...touchable}>
            <Box padding="item">
              <Text textStyle="body">Press me</Text>
            </Box>
          </Touchable>
        </Variant>
      ))}
    </Variants>
  );
}
