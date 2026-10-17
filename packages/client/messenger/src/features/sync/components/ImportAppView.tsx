import { NetworkTile } from "../../../ui/components/NetworkTile";
import { FormProgress } from "../../groups/components/form/FormProgress";
import { FormRow } from "../../groups/components/form/FormRow";
import { FormSection } from "../../groups/components/form/FormSection";
import { countsText, shareText } from "../import-progress";
import type { PhoneImport } from "../phone-import";

/**
 * One linked app's import onto the phone (FTUE08, C131) as a section of the
 * native form: its tile and name, then the system's progress view under the
 * phase and the share ("Receiving chats · 38%"), which is indeterminate until
 * chats start to arrive, with the counts under the bar. An import that is
 * stuck past its budget says why and what to do, in place of a bar that would
 * only go on spinning.
 */
export function ImportAppView(props: r<{ app: PhoneImport }>) {
  const { app } = props;
  const share = shareText(app);
  const counts = countsText(app);
  return (
    <FormSection>
      <FormRow
        leading={<NetworkTile network={app.network} />}
        title={app.name}
      />
      {app.stuck === null ? (
        <FormProgress
          title={
            share === null ? app.phaseLabel : `${app.phaseLabel} · ${share}`
          }
          fraction={app.fraction}
          note={counts === "" ? null : counts}
        />
      ) : (
        <FormRow
          tone="destructive"
          title={app.stuck.reason}
          subtitle={app.stuck.fix}
        />
      )}
    </FormSection>
  );
}
