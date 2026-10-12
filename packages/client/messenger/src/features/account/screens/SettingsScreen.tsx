import { useRouter } from "expo-router";
import { Text } from "react-native";
import { useApi } from "../../../api/context";
import type { AppApi } from "../../../api/app";
import { useLinkedAccounts } from "../../connections/api";
import { PaidGroups } from "../../groups/PaidGroups";
import { useAccount, useAuthIdentity, useSignOut } from "../api";
import { Action, FormScreen, Status } from "../components/Form";

function SignedIn({ api, email }: r<{ api: AppApi; email: string }>) {
  const identity = useAuthIdentity();
  const linked = useLinkedAccounts();
  const signOut = useSignOut();
  const ids = identity.data ?? null;
  return (
    <>
      <Text>{email}</Text>
      {ids !== null && (
        <PaidGroups
          client={api.cookieClient}
          linkedAccounts={linked.accounts}
          origin={api.origin}
          sessionId={ids.sessionId}
          userId={ids.userId}
        />
      )}
      <Action
        label="Sign out"
        disabled={signOut.isPending}
        onPress={() => signOut.mutate()}
      />
      <Status
        text={
          signOut.isError
            ? "Could not reach the account service; this phone is signed out."
            : ""
        }
      />
    </>
  );
}

function AccountSection({ api }: r<{ api: AppApi }>) {
  const router = useRouter();
  const account = useAccount();
  if (account.isError)
    return (
      <>
        <Status text="Could not load your account." />
        <Action label="Try again" onPress={() => void account.refetch()} />
      </>
    );
  const state = account.data;
  if (state === undefined) return <Status text="Checking your account…" />;
  switch (state.kind) {
    case "signed_in":
      return <SignedIn api={api} email={state.email} />;
    case "upgrade_required":
      return (
        <Action
          label="Update the app to use your account"
          onPress={() =>
            router.push({
              pathname: "/update",
              params: { minVersion: state.minVersion },
            })
          }
        />
      );
    case "signed_out":
      return (
        <>
          <Text>Sign in to create paid groups and use suggestions.</Text>
          <Action label="Sign in" onPress={() => router.push("/sign-in")} />
          <Action
            quiet
            label="Create an account"
            onPress={() => router.push("/sign-up")}
          />
        </>
      );
  }
}

export function SettingsScreen() {
  const api = useApi();
  return (
    <FormScreen title="Account">
      {api === null ? (
        <Text>Account features are not set up in this build.</Text>
      ) : (
        <AccountSection api={api} />
      )}
    </FormScreen>
  );
}
