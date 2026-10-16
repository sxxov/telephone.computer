import { useRouter } from "expo-router";
import { Action, FormScreen, Status } from "../../account/components/Form";
import type { LinkedLocalAccount } from "../../../connectors/runtime";
import { useLinkedAccounts } from "../api";
import { UnlinkAccounts } from "../components/UnlinkAccounts";
import { WhatsAppLink } from "../components/WhatsAppLink";
import { useMetaLogin } from "../meta";
import { settled } from "../meta-login";
import { useWhatsAppLogin } from "../whatsapp";
import { PasscodeNotice } from "../../security/components/PasscodeNotice";
import { SyncStatusLines } from "../../sync/components/SyncStatusLines";

/** Accounts linked on this phone, and the screens that link more. */
export function ConnectionsScreen() {
  const router = useRouter();
  const linked = useLinkedAccounts();
  const login = useWhatsAppLogin();
  const meta = useMetaLogin();
  const metaActive = meta.network !== null && !settled(meta.status);
  const hasWhatsApp = linked.accounts.some(
    (account: r<LinkedLocalAccount>) =>
      account.connection.network === "whatsapp",
  );
  return (
    <FormScreen title="Connections">
      {/* Linking brings chats onto the phone; warn first if it has no passcode. */}
      <PasscodeNotice />
      <Status text={linked.status} />
      <WhatsAppLink
        inventory={linked.whatsapp}
        hasAccount={hasWhatsApp}
        disabled={metaActive}
      />
      {!login.active && (
        <>
          <Action
            label={metaActive ? "Continue Instagram sign-in" : "Link Instagram"}
            disabled={login.busy}
            onPress={() =>
              router.push({
                pathname: "/connections/[network]",
                params: { network: "instagram" },
              })
            }
          />
          <Status text="Messenger linking temporarily unavailable" />
        </>
      )}
      <Status
        text={`${String(linked.accounts.length)} linked accounts observed; open them from Chats`}
      />
      <SyncStatusLines accounts={linked.accounts} />
      <UnlinkAccounts accounts={linked.accounts} />
      {linked.more.map((more: r<(typeof linked.more)[number]>) => (
        <Action
          key={more.network}
          label={`Load more ${more.network} accounts`}
          disabled={linked.loadingMore}
          onPress={more.load}
        />
      ))}
      <Action
        quiet
        label="Account and paid groups"
        onPress={() => router.push("/settings")}
      />
    </FormScreen>
  );
}
