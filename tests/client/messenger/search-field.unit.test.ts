import { expect, mock, test } from "bun:test";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

// React Native does not load outside the app; the field is rendered to its
// host element by calling it, which its render-only design (AP-21) allows.
const fieldFile = fileURLToPath(
  new URL(
    "../../../packages/client/messenger/src/features/search/components/SearchField.tsx",
    import.meta.url,
  ),
);
await mock.module(
  realpathSync(Bun.resolveSync("react-native", fieldFile)),
  () => ({
    TextInput: "TextInput",
    StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 1 },
  }),
);
// Loaded by path: the root typecheck does not compile the app's TSX.
const { SearchField } = (await import(fieldFile)) as {
  SearchField: (props: r<Record<string, unknown>>) => {
    type: unknown;
    props: Record<string, unknown>;
  };
};

function field(value: string) {
  const submitted: string[] = [];
  const typed: string[] = [];
  const element = SearchField({
    label: "Search this chat's memories",
    placeholder: "Search memories",
    maxLength: 200,
    value,
    onChange: (text: string) => typed.push(text),
    onSubmit: (query: string) => submitted.push(query),
  });
  return { element, submitted, typed };
}

test("a submitted search is the field's own text, even when the screen's copy is behind", () => {
  // On a busy phone, Enter reaches the app with the last keystrokes, before
  // the screen has drawn them: the field still holds the old (empty) value.
  const { element, submitted } = field("");
  expect(element.type).toBe("TextInput");
  const submit = element.props.onSubmitEditing as (event: unknown) => void;
  submit({ nativeEvent: { text: "  review " } });
  expect(submitted).toEqual(["review"]);
});

test("the field searches on submit, not on each keystroke", () => {
  const { element, submitted, typed } = field("rev");
  expect(element.props).toMatchObject({
    accessibilityLabel: "Search this chat's memories",
    returnKeyType: "search",
    value: "rev",
    maxLength: 200,
  });
  (element.props.onChangeText as (text: string) => void)("revi");
  expect(typed).toEqual(["revi"]);
  expect(submitted).toEqual([]);
});
