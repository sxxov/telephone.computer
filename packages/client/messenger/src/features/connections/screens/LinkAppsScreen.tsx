import { useRouter } from "expo-router";
import { FirstRunPage } from "../../../ui/shell/FirstRunPage";
import { useFirstRunActive } from "../../auth/api";
import { FirstRunFormIntro } from "../../auth/components/FirstRunIntro";
import { pathAfter } from "../../auth/first-run";
import { FormRow } from "../../../ui/form/FormRow";
import { FormSection } from "../../../ui/form/FormSection";
import { useLinkedAccounts } from "../api";
import { BrandLogo } from "../../../ui/components/BrandLogo";
import {
  appRows,
  linkAppsAction,
  LINK_ROUTES,
  type AppRow,
} from "../link-apps";
import type { LinkedLocalAccount } from "../../../connectors/runtime";

/** The app's logo at the start of its row: Material's leading avatar size. */
const LOGO = 40;

/**
 * FTUE04, "Link Your Chat Apps": a native form with a row for each app, with
 * the app's own logo (C137): one that can be linked has a visible "Link"
 * button at its end, one that is linked says "Linked", and one that cannot be
 * linked now says so. In the first run Continue waits for one linked app and
 * goes on to the import. Opened from Settings, by someone already signed in,
 * the same screen only links more apps and its button closes it. The phone's
 * missing passcode is warned about in Settings, not here (DR-03).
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
          <FirstRunFormIntro subtitle="Pick the apps you chat on. All your chats then show up in one list." />
          <FormSection footer="Your logins stay on this phone. You can link more apps any time in Settings.">
            {appRows(networks).map((row: r<AppRow>) => (
              <FormRow
                key={row.network}
                leading={<BrandLogo network={row.network} size={LOGO} />}
                title={row.name}
                subtitle={row.detail}
                {...(row.state === "linked" ? { value: "Linked" } : {})}
                {...(row.state === "available"
                  ? {
                      button: {
                        label: "Link",
                        icon: "add" as const,
                        accessibilityLabel: `Link ${row.name}, ${row.detail}`,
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
