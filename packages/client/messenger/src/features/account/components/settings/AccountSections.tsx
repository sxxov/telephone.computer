import type { AuthProvider } from "@common/contracts/http/auth";
import * as Sentry from "@sentry/react-native";
import { useRouter } from "expo-router";
import { useState } from "react";
import { useApi } from "../../../../api/context";
import {
  appleSignInAvailable,
  googleSignInAvailable,
} from "../../../../auth/native-providers";
import { formatDay } from "../../../../lib/format";
import { useConfirm } from "../../../../ui/form/ConfirmHost";
import { useDeviceSecurity } from "../../../security/api";
import { passcodeNotice } from "../../../security/notice";
import {
  useAccount,
  useDeleteAccount,
  useDevices,
  useRevokeDevice,
  useSignedInAccount,
  useSignOut,
  type SignedInAccount,
} from "../../api";
import {
  deletionErrorText,
  deletionText,
  type DeleteOutcome,
} from "../../deletion";
import {
  deviceErrorText,
  deviceName,
  lastActiveText,
  revokeText,
  revokeTitle,
  type Device,
} from "../../devices";
import {
  availableProviders,
  signedInText,
  signInProviders,
} from "../../settings-text";
import { DevicesGroup, type DeviceView } from "./DevicesGroup";
import { PrivacyGroup } from "./PrivacyGroup";
import { ProfileGroup, type ProfileView } from "./ProfileGroup";
import { deletionQuestion, revokeQuestion, signOutQuestion } from "./questions";
import { SIGN_IN_ROUTE } from "./sign-in-sheet";

// What this build can sign in with: offered only while the account does not say how it signs in.
const buildProviders = availableProviders({
  apple: appleSignInAvailable,
  google: googleSignInAvailable,
});

const addedOn = (ms: number) => formatDay(ms, { now: Date.now() });

/** Who is signed in, or why nobody is, with the way to sign out. */
export function ProfileSection() {
  const router = useRouter();
  const api = useApi();
  const account = useAccount();
  const signOut = useSignOut();
  const ask = useConfirm();
  const view = ((): ProfileView => {
    if (api === null) return { kind: "unconfigured" };
    if (account.isError)
      return { kind: "failed", onRetry: () => void account.refetch() };
    const state = account.data;
    if (state === undefined) return { kind: "checking" };
    switch (state.kind) {
      case "signed_in":
        return {
          kind: "signed_in",
          name: state.name,
          signedIn: signedInText(
            signInProviders(state.providers, buildProviders),
          ),
          seed: state.userId,
          signingOut: signOut.isPending,
          signOutFailed: signOut.isError,
          onSignOut: () => ask(signOutQuestion(() => signOut.mutate())),
        };
      case "upgrade_required":
        return {
          kind: "upgrade_required",
          onUpdate: () =>
            router.push({
              pathname: "/update",
              params: { minVersion: state.minVersion },
            }),
        };
      case "signed_out":
        return {
          kind: "signed_out",
          onSignIn: () => router.push(SIGN_IN_ROUTE),
        };
    }
  })();
  return <ProfileGroup view={view} />;
}

function Devices(props: r<{ account: SignedInAccount }>) {
  const devices = useDevices(props.account);
  const revoke = useRevokeDevice(props.account);
  const ask = useConfirm();
  const views = devices.items.map((device: r<Device>): DeviceView => ({
    key: device.deviceId,
    title: deviceName(device, addedOn),
    lastActive: device.current
      ? null
      : lastActiveText(device, Date.now(), addedOn),
    current: device.current,
    onRevoke: () =>
      ask(
        revokeQuestion(revokeTitle(device, addedOn), () =>
          revoke.mutate(device),
        ),
      ),
  }));
  return (
    <DevicesGroup
      devices={views}
      state={
        devices.error !== null
          ? "failed"
          : devices.state === "pending"
            ? "loading"
            : "ready"
      }
      failure={devices.error === null ? "" : deviceErrorText(devices.error)}
      onRetry={devices.retry}
      more={
        devices.hasMore
          ? { loading: devices.loadingMore, onLoad: devices.loadMore }
          : null
      }
      footer={
        revoke.isError ? deviceErrorText(revoke.error) : revokeText(revoke.data)
      }
      revoking={revoke.isPending}
    />
  );
}

/** The account's devices; nothing while nobody is signed in. */
export function DevicesSection() {
  const account = useSignedInAccount();
  return account === null ? null : <Devices account={account} />;
}

type PrivacyState = {
  notice: string | null;
  outcome: DeleteOutcome | undefined;
  onOutcome: (outcome: DeleteOutcome) => void;
};

/**
 * Deleting the account asks its confirmation with the message the account's
 * store subscriptions make (P3-22), which is read as the question opens; the
 * row waits meanwhile.
 */
function SignedInPrivacy(
  props: r<PrivacyState & { account: SignedInAccount }>,
) {
  const remove = useDeleteAccount(props.account, props.onOutcome);
  const account = useAccount();
  const ask = useConfirm();
  const [reading, setReading] = useState(false);
  const question = async () => {
    setReading(true);
    try {
      ask(
        await deletionQuestion({
          providers: signInProviders(
            account.data?.kind === "signed_in" ? account.data.providers : [],
            buildProviders,
          ),
          loadMessage: remove.loadConfirmationMessage,
          confirm: (provider: AuthProvider) => remove.mutate(provider),
        }),
      );
    } finally {
      setReading(false);
    }
  };
  return (
    <PrivacyGroup
      passcodeNotice={props.notice}
      status={
        remove.isError
          ? deletionErrorText(remove.error)
          : deletionText(props.outcome)
      }
      deleted={isDeleted(props.outcome)}
      deleting={remove.isPending || reading}
      canDelete
      onAsk={() => {
        question().catch((error: unknown) => Sentry.captureException(error));
      }}
    />
  );
}

function isDeleted(outcome: DeleteOutcome | undefined): boolean {
  return outcome === "deleted" || outcome === "deleted_unerased";
}

/**
 * The privacy group: the passcode warning, and the account's deletion. The
 * answer to a deletion is kept here, because once the account is gone the
 * signed-in view is gone too.
 */
export function PrivacySection() {
  const account = useSignedInAccount();
  const security = useDeviceSecurity();
  const [outcome, setOutcome] = useState<DeleteOutcome | undefined>(undefined);
  const notice = passcodeNotice(security.data);
  if (account !== null)
    return (
      <SignedInPrivacy
        account={account}
        notice={notice}
        outcome={outcome}
        onOutcome={setOutcome}
      />
    );
  return (
    <PrivacyGroup
      passcodeNotice={notice}
      status={deletionText(outcome)}
      deleted={isDeleted(outcome)}
      deleting={false}
      canDelete={false}
      onAsk={() => undefined}
    />
  );
}
