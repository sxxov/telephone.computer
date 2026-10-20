import type { ReactNode } from "react";
import { FormSection as NativeSection } from "../form/FormSection";

export type FormSectionProps = {
  title?: string;
  /** A note under the group. */
  footer?: string;
  /** Its `FormRow`s. */
  children: ReactNode;
};

/** A native group of rows, the look `ListSection` shares. Stub: today's form section; UL-12 owns it. */
export function FormSection(props: r<FormSectionProps>) {
  return (
    <NativeSection
      {...(props.title === undefined ? {} : { title: props.title })}
      {...(props.footer === undefined ? {} : { footer: props.footer })}
    >
      {props.children}
    </NativeSection>
  );
}
