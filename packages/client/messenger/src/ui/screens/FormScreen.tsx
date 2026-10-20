import type { ReactNode } from "react";
import { ActionArea, type ActionAreaProps } from "../controls/ActionArea";
import { FormScreen as NativeForm } from "../form/FormScreen";
import { ScreenHeader, type ScreenHeaderProps } from "./ScreenHeader";

export type FormScreenProps = {
  header?: ScreenHeaderProps;
  /** Its `FormSection`s. */
  children: ReactNode;
  action?: ActionAreaProps;
};

/**
 * A settings or details page of native groups, with its surface, insets and
 * bottom action. Stub: today's native form under the header; UL-16 puts the
 * header in the bar.
 */
export function FormScreen(props: r<FormScreenProps>) {
  return (
    <>
      {props.header === undefined ? null : <ScreenHeader {...props.header} />}
      <NativeForm>{props.children}</NativeForm>
      {props.action === undefined ? null : <ActionArea {...props.action} />}
    </>
  );
}
