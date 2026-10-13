import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { useEffect } from "react";
import { Action, FormScreen, Status } from "../../account/components/Form";
import { MetaLoginStep, stepText } from "../components/MetaLoginStep";
import { metaLogin, useMetaLogin } from "../meta";
import { settled, type MetaNetwork } from "../meta-login";

function metaNetwork(value: string | undefined): MetaNetwork | null {
  return value === "instagram" || value === "facebook_messenger" ? value : null;
}

function Steps() {
  const router = useRouter();
  const login = useMetaLogin();
  const { status } = login;
  const ended =
    settled(status) || (status === null && login.error !== "" && !login.busy);
  return (
    <>
      <Status text={stepText(status)} />
      {status?.status === "input_required" && (
        <MetaLoginStep
          key={status.stepToken}
          step={status}
          busy={login.busy}
          onSubmit={(values: r<Record<string, string>>) =>
            void metaLogin.submit(values)
          }
        />
      )}
      <Status text={login.error} />
      {status !== null && !settled(status) && (
        <Action
          quiet
          label="Cancel sign-in"
          disabled={login.busy}
          onPress={() => void metaLogin.cancel()}
        />
      )}
      {ended && (
        <Action
          label="Back to connections"
          onPress={() => {
            metaLogin.reset();
            router.back();
          }}
        />
      )}
    </>
  );
}

/**
 * `connections/[network]`: an Instagram or Messenger sign-in. It continues
 * when the screen is left, and this screen shows it again on return.
 */
export function MetaLoginScreen() {
  const params = useLocalSearchParams<{ network: string }>();
  const network = metaNetwork(params.network);
  const login = useMetaLogin();
  useEffect(() => {
    if (network !== null) void metaLogin.start(network);
  }, [network]);
  const title =
    network === "facebook_messenger" ? "Link Messenger" : "Link Instagram";
  const other =
    login.network !== null &&
    login.network !== network &&
    !settled(login.status);
  return (
    <FormScreen title={title}>
      <Stack.Screen options={{ title }} />
      {network === null ? (
        <Status text="This account cannot be linked here." />
      ) : other ? (
        <Status text="Another sign-in is in progress. Finish or cancel it first." />
      ) : (
        <Steps />
      )}
    </FormScreen>
  );
}
