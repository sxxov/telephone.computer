import { IconTile } from "../../../../ui/components/IconTile";
import { FormRow } from "../../../../ui/form/FormRow";
import { FormSection } from "../../../../ui/form/FormSection";

type LeaveDeleteViewProps = {
  /** The owner deletes a Space; everyone else leaves it. */
  owner: boolean;
  busy: boolean;
  /** Asks the confirmation: the screen asks it in the native dialog. */
  onAsk: () => void;
  /** The answer to the last try, or "". */
  status: string;
};

/** Leave this Space, or for the owner Delete this Space: a destructive row that asks first. */
export function LeaveDeleteView(props: r<LeaveDeleteViewProps>) {
  return (
    <FormSection>
      <FormRow
        tone="destructive"
        title={props.owner ? "Delete this Space" : "Leave this Space"}
        leading={
          <IconTile icon={props.owner ? "trash" : "exit"} tone="destructive" />
        }
        busy={props.busy}
        disabled={props.busy}
        onPress={props.onAsk}
      />
      {props.status !== "" && (
        <FormRow title={props.status} tone="destructive" />
      )}
    </FormSection>
  );
}
