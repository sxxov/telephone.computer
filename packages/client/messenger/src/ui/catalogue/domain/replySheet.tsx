import { useState, type ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import {
  AskField,
  ReplySheet,
  RepliedQuote,
  SuggestionList,
} from "../../index";
import { useTheme } from "../../theme/useTheme";
import { NOTHING, Variant, Variants } from "../Demo";

/**
 * The reply sheet as the conversation shows it: over a dimmed screen (§0
 * R-9), so its own surface reads against the dim and not against the page it
 * is catalogued on, which in light on Android is the sheet's own tone (AD3-2).
 * The dim is the sample's own, a trace of the modal scrim, so the box is a
 * quiet step darker than the page and not a slab (AD4-9). It is
 * square-cornered, as a screen's scrim is: a rounded box with the card's
 * radius round a sheet of twice that radius left the corner margin wider than
 * the sides' (AD4-9). Every state of the sheet is the sheet itself, so its
 * short state has the sheet's corners, not a card's.
 */
function OverScrim(props: r<{ children: ReactNode }>) {
  const theme = useTheme();
  return (
    <View
      style={{
        overflow: "hidden",
        padding: theme.spacing[3],
        backgroundColor: theme.color.surface.screen.base,
      }}
    >
      <View
        style={[
          StyleSheet.absoluteFill,
          { backgroundColor: theme.color.scrim.sample },
        ]}
      />
      {props.children}
    </View>
  );
}

type AskState = Parameters<typeof AskField>[0]["state"];

/** One state of the sheet over its scrim: the same frame, the suggestions and the Ask field given. */
function Sample(
  props: r<{
    replied?: ReactNode;
    suggestions: ReactNode;
    ask: { text: string; state: AskState; onChange?: (text: string) => void };
  }>,
) {
  return (
    <OverScrim>
      <ReplySheet
        maxHeight={560}
        onLayout={NOTHING}
        onCollapse={NOTHING}
        collapseLabel="Hide reply suggestions"
        replied={props.replied ?? null}
        suggestions={props.suggestions}
        ask={
          <AskField
            text={props.ask.text}
            state={props.ask.state}
            autoFocus={false}
            onChange={props.ask.onChange ?? NOTHING}
            onSubmit={NOTHING}
            onFocus={NOTHING}
          />
        }
      />
    </OverScrim>
  );
}

const IDLE: AskState = { status: "idle", reason: null };
const ASKING: AskState = { status: "asking", reason: null };
const OPTIONS = [
  { key: "a", text: "Yes, see you then" },
  { key: "b", text: "Let me check and get back to you" },
  { key: "c", text: "Which one do you mean?" },
] as const;

/** The reply sheet on its modal surface: a real reply, three suggestions and the Ask field. */
export function ReplySheetPage() {
  const [ask, setAsk] = useState("");
  return (
    <Variants>
      <Variant name="Expanded">
        <Sample
          replied={<RepliedQuote name="Daniel" text="I'll be there at 12" />}
          suggestions={<SuggestionList items={OPTIONS} onPick={NOTHING} />}
          ask={{ text: ask, state: IDLE, onChange: setAsk }}
        />
      </Variant>
      <Variant name="An answer with the Space's options still loading: one row of three, the other two placeholders (R2)">
        <Sample
          suggestions={
            <SuggestionList
              items={[{ key: "a", text: "How about Friday at 7?" }]}
              onPick={NOTHING}
              loading
            />
          }
          ask={{ text: "What about Friday?", state: IDLE }}
        />
      </Variant>
      <Variant name="Asking: the answer's own row, the first, is a placeholder and the options keep their places under it (R3); no line under the field">
        <Sample
          suggestions={
            <SuggestionList
              items={OPTIONS.slice(0, 2)}
              onPick={NOTHING}
              asking
            />
          }
          ask={{ text: "What about Friday?", state: ASKING }}
        />
      </Variant>
      <Variant name="Asking, with no suggestions">
        <Sample
          suggestions={<SuggestionList items={[]} onPick={NOTHING} loading />}
          ask={{ text: "What about Friday?", state: ASKING }}
        />
      </Variant>
    </Variants>
  );
}
