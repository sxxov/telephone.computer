import {
  ReactionsRow,
  SelectedRow,
  Stack,
  Text,
  type ReactionsRowProps,
  type SelectedRowProps,
} from "../../index";
import { NOTHING, Note, Variant, Variants } from "../Demo";

type Option = ReactionsRowProps["options"][number];

const OPTIONS: readonly Option[] = [
  {
    emoji: "👍",
    label: "Thumbs up",
    accessibilityLabel: "React with Thumbs up",
  },
  { emoji: "❤️", label: "Love", accessibilityLabel: "React with Love" },
  { emoji: "😂", label: "Laugh", accessibilityLabel: "React with Laugh" },
  {
    emoji: "😮",
    label: "Surprised",
    accessibilityLabel: "React with Surprised",
  },
  { emoji: "😢", label: "Sad", accessibilityLabel: "React with Sad" },
  {
    emoji: "🙏",
    label: "Folded hands",
    accessibilityLabel: "React with Folded hands",
  },
];

/** The first reaction is the person's own. */
const PICKED = OPTIONS.map((option: r<Option>, index: number): Option =>
  index === 0
    ? {
        ...option,
        picked: true,
        accessibilityLabel: `Remove ${option.label} reaction`,
      }
    : option,
);

/** The reactions above a selected message: one picked, the others plain. */
export function ReactionsRowPage() {
  return (
    <Variants>
      <Note>
        Android's selection mode; on iOS the same options are the context menu's
        palette.
      </Note>
      <Variant name="Six reactions, the person's own picked">
        <ReactionsRow options={PICKED} onReact={NOTHING} />
      </Variant>
      <Variant name="None picked, at the end of the row (the person's own message)">
        <ReactionsRow
          options={OPTIONS}
          onReact={NOTHING}
          layout={{ align: "end" }}
        />
      </Variant>
    </Variants>
  );
}

const ROWS: readonly {
  name: string;
  row: Omit<SelectedRowProps, "children" | "above">;
  text: string;
  reactions?: true;
}[] = [
  {
    name: "Incoming message",
    row: { mine: false },
    text: "See you at 8, and bring the cake",
  },
  { name: "The person's own message", row: { mine: true }, text: "On my way" },
  {
    name: "With the reactions above the message, on its side",
    row: { mine: false },
    text: "See you at 8, and bring the cake",
    reactions: true,
  },
  {
    name: "The person's own, with the reactions above it",
    row: { mine: true },
    text: "On my way",
    reactions: true,
  },
];

/** The selected rows of selection mode: incoming (moved right for the mark) and the person's own. */
export function SelectedRowPage() {
  return (
    <Variants>
      <Note>Android's selection mode; a row is one message, selected.</Note>
      {ROWS.map(({ name, row, text, reactions }) => (
        <Variant key={name} name={name}>
          <SelectedRow
            {...row}
            {...(reactions === undefined
              ? {}
              : {
                  above: (
                    <ReactionsRow
                      options={PICKED}
                      onReact={NOTHING}
                      layout={{
                        align: row.mine ? "end" : "start",
                        margin: { bottom: "item" },
                      }}
                    />
                  ),
                })}
          >
            <Stack gap="item" layout={{ align: row.mine ? "end" : "start" }}>
              <Text textStyle="body">{text}</Text>
            </Stack>
          </SelectedRow>
        </Variant>
      ))}
    </Variants>
  );
}
