import { useRouter } from "expo-router";
import { Text } from "react-native";
import { useApi } from "../../../api/context";
import type { AppApi } from "../../../api/app";
import { PaidGroupsSection } from "../../groups/components/PaidGroupsSection";
import { NotificationSettings } from "../../push/components/NotificationSettings";
import { PasscodeNotice } from "../../security/components/PasscodeNotice";
import { useAccount, useSignOut } from "../api";
import { DeleteAccount } from "../components/DeleteAccount";
import { Devices } from "../components/Devices";
import { Action, FormScreen, Status } from "../components/Form";
import { Storage } from "../components/Storage";

function SignedIn({
  api,
  email,
  userId,
}: r<{ api: AppApi; email: string; userId: string }>) {
  const signOut = useSignOut();
  return (
    <>
      <Text>{email}</Text>
      <PaidGroupsSection account={{ api, userId }} />
      <Devices account={{ api, userId }} />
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
      <DeleteAccount account={{ api, userId }} />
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
      return <SignedIn api={api} email={state.email} userId={state.userId} />;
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
      <PasscodeNotice />
      <NotificationSettings />
      <Storage />
      {api === null ? (
        <Text>Account features are not set up in this build.</Text>
      ) : (
        <AccountSection api={api} />
      )}
    </FormScreen>
  );
}
