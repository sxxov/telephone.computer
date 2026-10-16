import { useRouter } from "expo-router";
import { View } from "react-native";
import { Icon } from "../../../ui/components/Icon";
import { ListGroup } from "../../../ui/components/ListGroup";
import { ListRow } from "../../../ui/components/ListRow";
import { NetworkTile } from "../../../ui/components/NetworkTile";
import { PillButton } from "../../../ui/components/PillButton";
import { Text } from "../../../ui/components/Text";
import { FirstRunPage } from "../../../ui/shell/FirstRunPage";
import { useFirstRunActive } from "../../auth/api";
import { pathAfter } from "../../auth/first-run";
import { PasscodeNotice } from "../../security/components/PasscodeNotice";
import { useLinkedAccounts } from "../api";
import {
  appRows,
  linkAppsAction,
  LINK_ROUTES,
  type AppRow,
} from "../link-apps";
import type { LinkedLocalAccount } from "../../../connectors/runtime";

function Linked() {
  return (
    <View
      accessible
      accessibilityLabel="Linked"
      style={{ flexDirection: "row", alignItems: "center", gap: 6 }}
    >
      <Icon name="check" size={16} color="labelSecondary" />
      <Text role="callout" color="labelSecondary">
        Linked
      </Text>
    </View>
  );
}

/**
 * FTUE04, "Link Your Chat Apps": a row for each app with a "+ Link" pill, or
 * "Linked". In the first run Continue waits for one linked app and goes on to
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
      {...(router.canGoBack() ? { onBack: () => router.back() } : {})}
      actions={{
        primary: {
          label: action.label,
          disabled: !action.enabled,
          onPress: () =>
            firstRun ? router.push(pathAfter("link-apps")) : router.back(),
        },
      }}
    >
      {/* Linking brings chats onto the phone; warn first if it has no passcode. */}
      <PasscodeNotice />
      <ListGroup
        inset="app"
        footer="Your logins stay on this phone, and your messages never leave it. You can link more apps any time in Settings."
      >
        {appRows(networks).map((row: r<AppRow>) => (
          <ListRow
            key={row.network}
            leading={<NetworkTile network={row.network} />}
            title={row.name}
            subtitle={row.detail}
            trailing={
              row.state === "linked" ? (
                <Linked />
              ) : row.state === "available" ? (
                <PillButton
                  icon="add"
                  label="Link"
                  accessibilityLabel={`Link ${row.name}`}
                  onPress={() => router.push(LINK_ROUTES[row.network])}
                />
              ) : undefined
            }
          />
        ))}
      </ListGroup>
    </FirstRunPage>
  );
}
