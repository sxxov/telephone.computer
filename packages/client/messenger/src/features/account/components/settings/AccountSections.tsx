import type { AuthProvider } from "@common/contracts/http/auth";
import { useRouter } from "expo-router";
import { useState } from "react";
import { useApi } from "../../../../api/context";
import {
  appleSignInAvailable,
  googleSignInAvailable,
} from "../../../../auth/native-providers";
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
import { availableProviders, signedInText } from "../../settings-text";
import { DevicesGroup, type DeviceView } from "./DevicesGroup";
import { PrivacyGroup } from "./PrivacyGroup";
import { ProfileGroup, type ProfileView } from "./ProfileGroup";

const providers = availableProviders({
  apple: appleSignInAvailable,
  google: googleSignInAvailable,
});

const addedOn = (ms: number) =>
  new Date(ms).toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
    year: "numeric",
  });

/** Who is signed in, or why nobody is, with the way to sign out. */
export function ProfileSection() {
  const router = useRouter();
  const api = useApi();
  const account = useAccount();
  const signOut = useSignOut();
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
          signedIn: signedInText(providers),
          seed: state.userId,
          signingOut: signOut.isPending,
          signOutFailed: signOut.isError,
          onSignOut: () => signOut.mutate(),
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
          onSignIn: () => router.push("/onboarding"),
        };
    }
  })();
  return <ProfileGroup view={view} />;
}

function Devices(props: r<{ account: SignedInAccount }>) {
  const devices = useDevices(props.account);
  const revoke = useRevokeDevice(props.account);
  const [asking, setAsking] = useState<r<Device> | null>(null);
  const views = devices.items.map((device: r<Device>): DeviceView => ({
    key: device.deviceId,
    title: deviceName(device, addedOn),
    lastActive: device.current
      ? null
      : lastActiveText(device, Date.now(), addedOn),
    current: device.current,
    onRevoke: () => setAsking(device),
  }));
  return (
    <DevicesGroup
      devices={views}
      state={
        devices.error !== null
          ? "failed"
          : devices.pending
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
      asking={asking === null ? null : revokeTitle(asking, addedOn)}
      revoking={revoke.isPending}
      onConfirmRevoke={() => {
        if (asking !== null) revoke.mutate(asking);
        setAsking(null);
      }}
      onCancel={() => setAsking(null)}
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

function SignedInPrivacy(
  props: r<PrivacyState & { account: SignedInAccount }>,
) {
  const remove = useDeleteAccount(props.account, props.onOutcome);
  const [asking, setAsking] = useState(false);
  return (
    <PrivacyGroup
      passcodeNotice={props.notice}
      status={
        remove.isError
          ? deletionErrorText(remove.error)
          : deletionText(props.outcome)
      }
      deleted={isDeleted(props.outcome)}
      deleting={remove.isPending}
      canDelete
      asking={asking}
      providers={providers}
      onAsk={() => setAsking(true)}
      onConfirm={(provider: AuthProvider) => {
        setAsking(false);
        remove.mutate(provider);
      }}
      onCancel={() => setAsking(false)}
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
      asking={false}
      providers={providers}
      onAsk={() => undefined}
      onConfirm={() => undefined}
      onCancel={() => undefined}
    />
  );
}
