import type { ReactNode } from "react";
import { Callout, type CalloutProps } from "../feedback/Callout";
import { FormSection as NativeSection } from "../form/FormSection";
import { FormBlock } from "./FormBlock";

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
  /** Its `FormRow`s, or its `TextField`s with `fields`. Without them the group is its callout alone. */
  children?: ReactNode;
  /**
   * A callout under the group (§0 R-10): a banner about what the group
   * shows, or, in the destructive tone, what its last action failed with. A
   * form's rows are native views, so it is hosted as a `FormBlock` of its
   * own, in the cards' margins.
   */
  callout?: CalloutProps;
};

/** A native group of rows, the look `ListSection` shares, with its callout under it. Stub: today's form section; UL-12 owns it. */
export function FormSection(props: r<FormSectionProps>) {
  const section =
    props.children === undefined ? null : (
      <NativeSection
        {...(props.title === undefined ? {} : { title: props.title })}
        {...(props.footer === undefined ? {} : { footer: props.footer })}
        {...(props.fields === true ? { fields: true } : {})}
      >
        {props.children}
      </NativeSection>
    );
  if (props.callout === undefined) return section;
  return (
    <>
      {section}
      <FormBlock>
        <Callout {...props.callout} />
      </FormBlock>
    </>
  );
}
