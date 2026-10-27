import {
  Children,
  createContext,
  isValidElement,
  useContext,
  type ReactNode,
} from "react";

/**
 * A field's supporting line (help, or what is wrong) as its group draws it:
 * the words, and whether they say what is wrong.
 */
export type FieldLine = { text: string; error: boolean };

/** What a field's props say about its line: help, or an error that replaces it (an empty error only marks the field). */
type LineProps = { supporting?: unknown; error?: unknown };

function lineOf(props: r<LineProps>): FieldLine | null {
  const error = typeof props.error === "string" ? props.error : undefined;
  const supporting =
    typeof props.supporting === "string" ? props.supporting : undefined;
  const text = error === undefined || error === "" ? supporting : error;
  if (text === undefined) return null;
  return { text, error: error !== undefined };
}

/**
 * The supporting lines of the fields in a group's rows (`TextField`,
 * `PhoneNumberField`, `AddressField`), one under the other, red when one says
 * what is wrong: the group draws them in one place on each platform
 * (AD0-109), iOS as the grouped form's footer and Android as Material's
 * supporting text under the fields' segments.
 */
export function fieldLineOf(
  group: r<{ children?: ReactNode }>,
): FieldLine | null {
  const lines: FieldLine[] = [];
  for (const child of Children.toArray(group.children)) {
    if (!isValidElement(child)) continue;
    const line = lineOf(child.props as r<LineProps>);
    if (line !== null) lines.push(line);
  }
  if (lines.length === 0) return null;
  return {
    text: lines.map((line: r<FieldLine>) => line.text).join("\n"),
    error: lines.some((line: r<FieldLine>) => line.error),
  };
}

/** Kit only: true inside a group that draws its fields' supporting line, so a field does not draw it too. */
export const FieldLineContext = createContext(false);

/** Whether the group around a field draws the field's supporting line. */
export function useGroupDrawsLine(): boolean {
  return useContext(FieldLineContext);
}
