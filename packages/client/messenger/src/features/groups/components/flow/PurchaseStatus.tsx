import { Callout, Spinner } from "../../../../ui";
import type { SubscribeStuck } from "../../hooks/createHandlers";

type PurchaseStatusProps = {
  /** A purchase or the creation of the Space is running. */
  subscribing: boolean;
  /** Creating the Space went past its budget (C131): the reason and the way on replace the wait. */
  stuck: SubscribeStuck | null;
  /** What the person is waiting on, or what a restore found, or "". */
  note: string;
  /** The last try's answer, or "". */
  status: string;
};

/** Whether there is anything to say under the plans: a wait, a note or an answer. */
export function showsPurchaseStatus(props: r<PurchaseStatusProps>): boolean {
  return (
    (props.subscribing && props.stuck === null) ||
    props.note !== "" ||
    props.status !== ""
  );
}

/**
 * What a plan page says under its plans (§0 R-10): the system spinner while the Space is being made (past its
 * budget, the reason and the way on replace it), what a restore found or the person is waiting on as a callout,
 * and the last try's answer as a callout in the destructive tone. Nothing when there is none.
 */
export function PurchaseStatus(props: r<PurchaseStatusProps>) {
  const waiting = props.subscribing && props.stuck === null;
  return (
    <>
      {waiting ? <Spinner label="Creating your Space…" /> : null}
      {props.note === "" ? null : <Callout tone="info" body={props.note} />}
      {props.status === "" ? null : (
        <Callout tone="destructive" body={props.status} />
      )}
    </>
  );
}
