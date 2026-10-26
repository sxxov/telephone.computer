import type { ReactNode } from "react";
import { FormSection as NativeSection } from "./native/SectionNative";

export type FormSectionProps = {
  title?: string;
  /** A note under the group. */
  footer?: string;
  /**
   * The group holds text fields (`TextField`), not rows: Android draws
   * Material's outlined fields on the page itself, so the group draws no card
   * around them; iOS's are the form's own rows either way.
   */
  fields?: boolean;
  /** Its `FormRow`s, or its `TextField`s with `fields`. */
  children: ReactNode;
};

/**
 * A native group of rows, the look `ListSection` shares. A callout about the
 * group is a `FormBlock` of its own, in the cards' margins, after the group
 * (§0 R-10): a form's rows are native views, so a callout is never one.
 */
export function FormSection(props: r<FormSectionProps>) {
  return <NativeSection {...props} />;
}
