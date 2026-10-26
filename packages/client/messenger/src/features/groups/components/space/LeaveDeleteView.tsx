import { Callout, FormBlock, FormRow, FormSection } from "../../../../ui";

type LeaveDeleteViewProps = {
  /** The owner deletes a Space; everyone else leaves it. */
  owner: boolean;
  busy: boolean;
  /** Asks the confirmation: the screen asks it in the native dialog. */
  onAsk: () => void;
  /** The answer to the last try, or "". */
  status: string;
};

/** Leave this Space, or for the owner Delete this Space: a destructive row that asks first, with what the last try failed with under it. */
export function LeaveDeleteView(props: r<LeaveDeleteViewProps>) {
  return (
    <>
      <FormSection>
        <FormRow
          tone="destructive"
          title={props.owner ? "Delete this Space" : "Leave this Space"}
          leading={{
            kind: "tile",
            icon: props.owner ? "trash" : "exit",
            tone: "destructive",
          }}
          busy={props.busy}
          disabled={props.busy}
          onPress={props.onAsk}
        />
      </FormSection>
      {props.status !== "" && (
        <FormBlock>
          <Callout tone="destructive" body={props.status} />
        </FormBlock>
      )}
    </>
  );
}
