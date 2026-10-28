import { useRouter } from "expo-router";
import { FlowPage, FormRow, FormSection, type RowContent } from "../../../ui";
import { useFirstRunActive } from "../../auth/api";
import { pathAfter } from "../../auth/first-run";
import { useLinkedAccounts } from "../api";
import {
  appRows,
  linkAppsAction,
  linkedNetworks,
  LINK_ROUTES,
  type AppRow,
} from "../link-apps";

/**
 * A row's end, its status: "Linked", "Unavailable" for an app that cannot be
 * linked now (AD0-114), or the kit's row button "+ Link" (R3-02, R3-04) for
 * an app that can. While the phone's accounts are still being opened (`reading`) an app that can be linked
 * may already be linked: its button waits, off, and never offers a link that is not there (a wrong final state).
 */
function trailingOf(
  row: r<AppRow>,
  link: () => void,
  reading: boolean,
): RowContent["trailing"] | undefined {
  if (row.state === "linked") return { kind: "value", value: "Linked" };
  if (row.state === "unavailable")
    return { kind: "value", value: "Unavailable" };
  if (reading)
    return {
      kind: "button",
      label: "Link",
      icon: "add",
      disabled: true,
      accessibilityLabel: `${row.name}, reading what is linked`,
      onPress: link,
    };
  return {
    kind: "button",
    label: "Link",
    icon: "add",
    accessibilityLabel: `Link ${row.name}, ${row.detail}`,
    onPress: link,
  };
}

/**
 * FTUE04, "Link Your Chat Apps": a native form with a row for each app, with
 * the app's own logo (C137): one that can be linked has the kit's row button
 * "+ Link" at its end, one that is linked says "Linked", and one that cannot
 * be linked now is drawn disabled and says "Unavailable" there. In the first run Continue waits for one linked app
 * and goes on to the import. Opened from Settings, by someone already signed
 * in, the same screen only links more apps and its button closes it.
 */
export function LinkAppsScreen() {
  const router = useRouter();
  const linked = useLinkedAccounts();
  const firstRun = useFirstRunActive();
  const reading = linked.inventory === "loading";
  const networks = linkedNetworks(linked.accounts);
  const action = linkAppsAction(networks.size, firstRun);
  return (
    <FlowPage
      title="Link Your Chat Apps"
      subtitle="Pick the apps you chat on. All your chats then show up in one list."
      opened={!firstRun}
      form
      action={{
        primary: {
          label: action.label,
          disabled: !action.enabled,
          onPress: () =>
            firstRun ? router.push(pathAfter("link-apps")) : router.back(),
        },
      }}
    >
      <FormSection footer="Your logins stay on this phone. You can link more apps any time in Settings.">
        {appRows(networks).map((row: r<AppRow>) => {
          const trailing = trailingOf(
            row,
            () => router.push(LINK_ROUTES[row.network]),
            reading,
          );
          return (
            <FormRow
              key={row.network}
              leading={{ kind: "logo", network: row.network }}
              title={row.name}
              subtitle={row.detail}
              disabled={
                row.state === "unavailable" ||
                (reading && row.state === "available")
              }
              {...(trailing === undefined ? {} : { trailing })}
            />
          );
        })}
      </FormSection>
    </FlowPage>
  );
}
