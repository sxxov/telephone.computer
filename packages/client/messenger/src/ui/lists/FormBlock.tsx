import type { ReactElement } from "react";
import { FormPlain } from "../screens/form/FormPlain";

export type FormBlockProps = {
  /** Its plain content: cards (a Space's plans) or a callout. */
  children: ReactElement;
};

/**
 * A plain block among a native form's groups (C132): content that is not
 * rows, such as cards, in the cards' margins, scrolling with the rows and
 * reached in its place by a screen reader. A form's rows stay `FormRow`s in
 * `FormSection`s; this is for what a row cannot be.
 */
export function FormBlock(props: r<FormBlockProps>) {
  return <FormPlain flush>{props.children}</FormPlain>;
}
