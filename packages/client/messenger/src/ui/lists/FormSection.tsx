import type { ReactNode } from "react";
import { FormSection as NativeSection } from "../form/FormSection";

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

/** A native group of rows, the look `ListSection` shares. Stub: today's form section; UL-12 owns it. */
export function FormSection(props: r<FormSectionProps>) {
  return (
    <NativeSection
      {...(props.title === undefined ? {} : { title: props.title })}
      {...(props.footer === undefined ? {} : { footer: props.footer })}
      {...(props.fields === true ? { fields: true } : {})}
    >
      {props.children}
    </NativeSection>
  );
}
