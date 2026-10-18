import { FormProgress } from "../../../ui/form/FormProgress";
import { FormRow } from "../../../ui/form/FormRow";
import { FormSection } from "../../../ui/form/FormSection";
import { countsText, shareText } from "../import-progress";
import type { PhoneImport } from "../phone-import";
import { BrandLogo } from "../../connections/components/BrandLogo";

/** The app's logo at the start of its row: the size Link Apps draws it at. */
const LOGO = 40;

/**
 * One linked app's import onto the phone (FTUE08, C131) as a section of the
 * native form: its own logo (C137) and name, then the system's progress view
 * under the phase and the share ("Receiving chats · 38%"), which is
 * indeterminate until chats start to arrive, with the counts under the bar
 * ("4,300 messages · 120/312 chats"). An import that is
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
        leading={<BrandLogo network={app.network} size={LOGO} />}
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
