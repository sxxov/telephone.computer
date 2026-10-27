import { Callout, FormBlock, FormRow, FormSection } from "../../../ui";
import { barShare, countsText, shareText } from "../import-progress";
import type { PhoneImport } from "../phone-import";

/** The row's second line: the phase and share while it runs, then the counts ("4 messages · 1 chat"). */
function supporting(app: r<PhoneImport>): string {
  const counts = countsText(app);
  if (app.done) return counts;
  if (app.stuck !== null) return app.stuck.reason;
  const share = shareText(app);
  const phase =
    share === null ? app.phaseLabel : `${app.phaseLabel} · ${share}`;
  return counts === "" ? phase : `${phase}\n${counts}`;
}

/** One app's row: its logo and name, where its import is, and "Imported" or the bar at its end. */
function ImportRow(props: r<{ app: PhoneImport }>) {
  const { app } = props;
  return (
    <FormRow
      leading={{ kind: "logo", network: app.network }}
      title={app.name}
      subtitle={supporting(app)}
      accessibilityLabel={`${app.name}: ${app.label}`}
      {...(app.done
        ? { trailing: { kind: "value", value: app.phaseLabel } }
        : app.stuck === null
          ? { trailing: { kind: "progress", value: barShare(app) } }
          : {})}
    />
  );
}

/**
 * The linked apps' imports onto the phone (FTUE08, C131) as one group, the
 * same rows as Link Your Chat Apps (AD0-77): each app's own logo (C137) and
 * name, where its import is under the name ("Receiving chats · 38%", then
 * the counts, "4,300 messages · 120/312 chats"), and at the row's end the
 * native bar while it runs (indeterminate until chats arrive) or "Imported"
 * once it is done, with the counts alone under the name. An import stuck
 * past its budget says why under its name, and what to do in a callout
 * after the group, in place of a bar that would only go on spinning. The
 * page's footnote is the group's footer: one inset and one gap, as Link Your
 * Chat Apps' is (AD0-76).
 */
export function ImportGroup(
  props: r<{ apps: readonly PhoneImport[]; footer: string }>,
) {
  const stuck = props.apps.filter((app: r<PhoneImport>) => app.stuck !== null);
  return (
    <>
      <FormSection footer={props.footer}>
        {props.apps.map((app: r<PhoneImport>) => (
          <ImportRow key={app.network} app={app} />
        ))}
      </FormSection>
      {stuck.map((app: r<PhoneImport>) => (
        <FormBlock key={app.network}>
          <Callout
            tone="destructive"
            title={app.stuck?.reason ?? ""}
            body={app.stuck?.fix ?? ""}
          />
        </FormBlock>
      ))}
    </>
  );
}
