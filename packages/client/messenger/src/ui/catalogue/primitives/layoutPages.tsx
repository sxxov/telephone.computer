import {
  Box,
  Icon,
  IconButton,
  SegmentedControl,
  Stack,
  Surface,
  Text,
  Touchable,
  type BoxProps,
  type StackProps,
  type SurfaceProps,
  type TouchableProps,
} from "../../index";
import { NOTHING, Note, Variant, Variants } from "../Demo";
import { Disabled } from "./pages";

const LEVELS: readonly SurfaceProps["level"][] = ["raised", "inset"];

/** A surface's own words, and the levels it holds. */
function Holding(props: r<{ name: string }>) {
  return (
    <Stack gap="item">
      <Text textStyle="supporting" tone="secondary">
        {props.name}
      </Text>
      {LEVELS.map((level) => (
        <Surface key={level} level={level} padding="item">
          <Text textStyle="body">{level}</Text>
        </Surface>
      ))}
    </Stack>
  );
}

export function SurfacePage() {
  return (
    <Variants>
      <Note>
        Each level resolves in its container: raised is lighter than what it
        sits on, in light and dark (R-1); raised in a raised card steps up again
        (white is the top in light). No shadows.
      </Note>
      <Variant name="Screen: raised and inset on the page">
        <Holding name="On the page" />
      </Variant>
      <Variant name="Screen: inset and raised inside a raised card">
        <Surface level="raised" padding="item">
          <Holding name="A raised card" />
        </Surface>
      </Variant>
      <Variant name="A dialog over the dimmed screen: the scrim, then the modal context">
        <Box>
          <Stack gap="item" padding="item">
            <Text textStyle="body">What the scrim dims</Text>
            <Text textStyle="supporting" tone="secondary">
              The screen behind the dialog
            </Text>
          </Stack>
          <Surface level="scrim" />
          <Box padding="item">
            <Surface level="base" context="modal" shape="card" padding="item">
              <Holding name="The dialog's base" />
            </Surface>
          </Box>
        </Box>
      </Variant>
      <Variant name="Shape none, section padding">
        <Surface level="raised" shape="none" padding="section">
          <Text textStyle="body">Square, section padding</Text>
        </Surface>
      </Variant>
      <Variant name="Padding: horizontal screen margin, vertical item">
        <Surface
          level="raised"
          padding={{ horizontal: "screenMargin", vertical: "item" }}
        >
          <Text textStyle="body">Screen margin at the sides</Text>
        </Surface>
      </Variant>
      <Variant name="In a disabled control">
        <Disabled>
          <Surface level="raised" padding="item">
            <Text textStyle="body">A disabled card</Text>
          </Surface>
        </Disabled>
      </Variant>
    </Variants>
  );
}

const PADDINGS: readonly NonNullable<BoxProps["padding"]>[] = [
  "item",
  "section",
  { horizontal: "screenMargin" },
  { top: "section", bottom: "item" },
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
      <Variant name="Layout: section margin, centred">
        <Surface level="inset">
          <Box padding="item" layout={{ margin: "section", align: "center" }}>
            <Text textStyle="body">Placed by role</Text>
          </Box>
        </Surface>
      </Variant>
    </Variants>
  );
}

const STACKS: readonly (StackProps & { name: string })[] = [
  { name: "Vertical, no gap", gap: "none" },
  { name: "Vertical, item gap", gap: "item" },
  { name: "Vertical, section gap, centred", gap: "section", align: "center" },
  {
    name: "Horizontal, item gap, centred",
    direction: "horizontal",
    gap: "item",
    align: "center",
  },
  { name: "Horizontal, spread", direction: "horizontal", justify: "between" },
  { name: "Horizontal, at the end", direction: "horizontal", justify: "end" },
  {
    name: "Horizontal, wrapping, section gap",
    direction: "horizontal",
    gap: "section",
    wrap: true,
  },
];

const SCOPES = [
  { key: "all", label: "All" },
  { key: "messages", label: "Messages" },
  { key: "memories", label: "Memories" },
] as const;

export function StackPage() {
  return (
    <Variants>
      {STACKS.map(({ name, ...stack }) => (
        <Variant key={name} name={name}>
          <Surface level="inset">
            <Stack {...stack}>
              <Text textStyle="body">One</Text>
              <Text textStyle="body">Two</Text>
              <Text textStyle="body">Three</Text>
            </Stack>
          </Surface>
        </Variant>
      ))}
      <Variant name="Horizontal, a line of its own each at large text (search's scope and Sort)">
        <Stack
          direction="horizontal"
          gap="item"
          align="center"
          wrap="largeText"
        >
          <SegmentedControl
            items={SCOPES}
            selected="messages"
            onChange={NOTHING}
            accessibilityLabel="Search scope"
            layout={{ flex: "fill" }}
          />
          <IconButton
            icon="sort"
            accessibilityLabel="Sort results"
            onPress={NOTHING}
            layout={{ align: "end" }}
          />
        </Stack>
        <Note>
          At the largest text Sort moves under the scope, so “Messages” is never
          cut short.
        </Note>
      </Variant>
    </Variants>
  );
}

const TOUCHABLES: readonly (Omit<TouchableProps, "children"> & {
  name: string;
})[] = [
  { name: "Control", onPress: NOTHING },
  { name: "Control, busy (held)", onPress: NOTHING, busy: true },
  { name: "Control, disabled", onPress: NOTHING, disabled: true },
  { name: "Row", onPress: NOTHING, feedback: "row" },
  { name: "Row, busy (held)", onPress: NOTHING, feedback: "row", busy: true },
  {
    name: "Row, disabled",
    onPress: NOTHING,
    feedback: "row",
    disabled: true,
  },
];

export function TouchablePage() {
  return (
    <Variants>
      <Note>
        Press a control: iOS dims it and highlights a row; Android ripples. Busy
        holds the pressed layer; disabled draws the one disabled look.
      </Note>
      {TOUCHABLES.map(({ name, ...touchable }) => (
        <Variant key={name} name={name}>
          <Surface level="raised">
            <Touchable accessibilityLabel={name} {...touchable}>
              <Stack
                direction="horizontal"
                gap="item"
                align="center"
                padding="item"
              >
                <Icon name="memory" size="row" />
                <Text textStyle="rowTitle">Remember this</Text>
                <Text textStyle="caption" tone="destructive">
                  Remove
                </Text>
              </Stack>
            </Touchable>
          </Surface>
        </Variant>
      ))}
      <Variant name="A filled control, disabled">
        <Disabled>
          <Surface level="inset" padding="item">
            <Text textStyle="button" align="center">
              Continue
            </Text>
          </Surface>
        </Disabled>
      </Variant>
    </Variants>
  );
}
