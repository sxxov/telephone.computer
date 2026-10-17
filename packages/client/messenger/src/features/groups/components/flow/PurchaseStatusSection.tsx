import { FormRow } from "../../../../ui/form/FormRow";
import { FormSection } from "../../../../ui/form/FormSection";
import type { SubscribeStuck } from "../../hooks/createHandlers";

export type PurchaseStatusProps = {
  /** A purchase or the creation of the Space is running. */
  subscribing: boolean;
  /** Creating the Space went past its budget (C131): the reason and the way on replace the wait. */
  stuck: SubscribeStuck | null;
  /** What the person is waiting on, or what a restore found, or "". */
  note: string;
  /** The last try's answer, or "". */
  status: string;
};

/**
 * What the subscribing steps say under their plans: the system spinner while the
 * Space is being made (past its budget, the reason and the way on replace it),
 * what a restore found or the person is waiting on, and the last try's answer.
 * Nothing when there is none.
 */
export function PurchaseStatusSection(props: r<PurchaseStatusProps>) {
  const waiting = props.subscribing && props.stuck === null;
  if (!waiting && props.note === "" && props.status === "") return null;
  return (
    <FormSection>
      {waiting && <FormRow title="Creating your Space…" busy />}
      {props.note !== "" && <FormRow title={props.note} />}
      {props.status !== "" && (
        <FormRow title={props.status} tone="destructive" />
      )}
    </FormSection>
  );
}
