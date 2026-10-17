import { useRouter } from "expo-router";
import { NetworkTile } from "../../../ui/components/NetworkTile";
import { FirstRunPage } from "../../../ui/shell/FirstRunPage";
import { useFirstRunActive } from "../../auth/api";
import { pathAfter } from "../../auth/first-run";
import { FormRow } from "../../groups/components/form/FormRow";
import { FormSection } from "../../groups/components/form/FormSection";
import { PasscodeNotice } from "../../security/components/PasscodeNotice";
import { useLinkedAccounts } from "../api";
import {
  appRows,
  linkAppsAction,
  LINK_ROUTES,
  type AppRow,
} from "../link-apps";
import type { LinkedLocalAccount } from "../../../connectors/runtime";

/**
 * FTUE04, "Link Your Chat Apps": a native form with a row for each app, with
 * a "Link" button at its end, or "Linked". In the first run Continue waits for one linked app and goes on to
 * the import. Opened from Settings, by someone already signed in, the same
 * screen only links more apps and its button closes it.
 */
export function LinkAppsScreen() {
  const router = useRouter();
  const linked = useLinkedAccounts();
  const firstRun = useFirstRunActive();
  const networks = new Set(
    linked.accounts.map(
      (account: r<LinkedLocalAccount>) => account.connection.network,
    ),
  );
  const action = linkAppsAction(networks.size, firstRun);
  return (
    <FirstRunPage
      title="Link Your Chat Apps"
      subtitle="Pick the apps you chat on. All your chats then show up in one list."
      actions={{
        primary: {
          label: action.label,
          disabled: !action.enabled,
          onPress: () =>
            firstRun ? router.push(pathAfter("link-apps")) : router.back(),
        },
      }}
      form={
        <>
          {/* Linking brings chats onto the phone; warn first if it has no passcode. */}
          <PasscodeNotice />
          <FormSection footer="Your logins stay on this phone, and your messages never leave it. You can link more apps any time in Settings.">
            {appRows(networks).map((row: r<AppRow>) => (
              <FormRow
                key={row.network}
                leading={<NetworkTile network={row.network} />}
                title={row.name}
                subtitle={row.detail}
                {...(row.state === "linked" ? { value: "Linked" } : {})}
                {...(row.state === "available"
                  ? {
                      button: {
                        label: "Link",
                        icon: "add" as const,
                        accessibilityLabel: `Link ${row.name}`,
                        onPress: () => router.push(LINK_ROUTES[row.network]),
                      },
                    }
                  : {})}
              />
            ))}
          </FormSection>
        </>
      }
    />
  );
}
