import { BrandLogo, Callout, Progress, Stack, Text } from "../../../ui";
import { countsText, shareText } from "../import-progress";
import type { PhoneImport } from "../phone-import";

/** The import's progress: the phase and share over the bar, the counts under it. */
function Bar(props: r<{ app: PhoneImport }>) {
  const { app } = props;
  const share = shareText(app);
  const counts = countsText(app);
  const phase =
    share === null ? app.phaseLabel : `${app.phaseLabel} · ${share}`;
  return (
    <Stack gap="item">
      <Text textStyle="supporting">{phase}</Text>
      <Progress
        value={app.fraction}
        accessibilityLabel={`${app.name}: ${phase}`}
      />
      {counts === "" ? null : (
        <Text textStyle="supporting" tone="secondary">
          {counts}
        </Text>
      )}
    </Stack>
  );
}

/**
 * One linked app's import onto the phone (FTUE08, C131): its own logo (C137)
 * and name, then the native progress bar under the phase and the share
 * ("Receiving chats · 38%"), which is indeterminate until chats start to
 * arrive, with the counts under the bar ("4,300 messages · 120/312 chats").
 * An import that is stuck past its budget says why and what to do in a
 * callout, in place of a bar that would only go on spinning.
 */
export function ImportAppView(props: r<{ app: PhoneImport }>) {
  const { app } = props;
  return (
    <Stack gap="item">
      <Stack direction="horizontal" gap="item" align="center">
        <BrandLogo network={app.network} size="row" decorative />
        <Text textStyle="body" strong>
          {app.name}
        </Text>
      </Stack>
      {app.stuck === null ? (
        <Bar app={app} />
      ) : (
        <Callout
          tone="destructive"
          title={app.stuck.reason}
          body={app.stuck.fix}
        />
      )}
    </Stack>
  );
}
