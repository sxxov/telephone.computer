import { useRouter } from "expo-router";
import { useState } from "react";
import { MetaLoginForm } from "../MetaLoginForm";
import { Action, FormScreen, Status } from "../../account/components/Form";
import type { LinkedLocalAccount } from "../../../connectors/runtime";
import { connectionKeys, useLinkedAccounts } from "../api";
import { WhatsAppLink } from "../components/WhatsAppLink";
import { useWhatsAppLogin } from "../whatsapp";
import { useQueryClient } from "@tanstack/react-query";

export function ConnectionsScreen() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const linked = useLinkedAccounts();
  const login = useWhatsAppLogin();
  const [meta, setMeta] = useState<"instagram" | null>(null);
  const hasWhatsApp = linked.accounts.some(
    (account: r<LinkedLocalAccount>) =>
      account.connection.network === "whatsapp",
  );
  return (
    <FormScreen title="Connections">
      <Status text={linked.status} />
      <WhatsAppLink
        inventory={linked.whatsapp}
        hasAccount={hasWhatsApp}
        disabled={meta !== null}
      />
      {meta === null && !login.active && (
        <>
          <Action
            label="Link Instagram"
            disabled={login.busy}
            onPress={() => setMeta("instagram")}
          />
          <Status text="Messenger linking temporarily unavailable" />
        </>
      )}
      {meta !== null && (
        <MetaLoginForm
          network={meta}
          onClose={() => {
            setMeta(null);
            void queryClient.invalidateQueries({
              queryKey: connectionKeys.accounts,
            });
          }}
        />
      )}
      <Status
        text={`${String(linked.accounts.length)} linked accounts observed; open them from Chats`}
      />
      {meta === null &&
        linked.more.map((more: r<(typeof linked.more)[number]>) => (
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
