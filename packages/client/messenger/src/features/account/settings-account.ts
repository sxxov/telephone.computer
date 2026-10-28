import type { AuthProvider } from "@common/contracts/http/auth";
import * as Sentry from "@sentry/react-native";
import { useRouter } from "expo-router";
import { useState } from "react";
import { useApi } from "../../api/context";
import {
  appleSignInAvailable,
  googleSignInAvailable,
} from "../../auth/native-providers";
import { formatDay } from "../../lib/format";
import { dialogs, type ProfileHeaderProps } from "../../ui";
import {
  useAccount,
  useDeleteAccount,
  useDevices,
  useRevokeDevice,
  useSignOut,
  type SignedInAccount,
} from "./api";
import type { ProfileView } from "./components/settings/AccountGroup";
import type { DeviceView } from "./components/settings/DevicesGroup";
import { askFirst } from "./ask";
import {
  chosenProvider,
  deletionQuestion,
  revokeQuestion,
  signOutQuestion,
} from "./components/settings/questions";
import { SIGN_IN_ROUTE } from "./components/settings/sign-in-sheet";
import {
  deletionErrorText,
  deletionText,
  type DeleteOutcome,
} from "./deletion";
import {
  deviceErrorText,
  deviceReadFailureText,
  deviceName,
  lastActiveText,
  revokeText,
  revokeTitle,
  thisPhoneFirst,
  type Device,
} from "./devices";
import {
  availableProviders,
  signedInText,
  signInProviders,
} from "./settings-text";

// What this build can sign in with: offered only while the account does not say how it signs in.
const buildProviders = availableProviders({
  apple: appleSignInAvailable,
  google: googleSignInAvailable,
});

const addedOn = (ms: number) => formatDay(ms, { now: Date.now() });

/** The account's state as the top of Settings shows it, with the way out of each. */
function useView(): ProfileView {
  const router = useRouter();
  const api = useApi();
  const account = useAccount();
  const signOut = useSignOut();
  if (api === null) return { kind: "unconfigured" };
  if (account.isError)
    return { kind: "failed", onRetry: () => void account.refetch() };
  const state = account.data;
  if (state === undefined) return { kind: "checking" };
  switch (state.kind) {
    case "signed_in":
      return {
        kind: "signed_in",
        signingOut: signOut.isPending,
        signOutFailed: signOut.isError,
        onSignOut: () => askFirst(signOutQuestion(), () => signOut.mutate()),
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
      return { kind: "signed_out", onSignIn: () => router.push(SIGN_IN_ROUTE) };
  }
}

/**
 * The top of Settings (ui.md 3.10): the signed-in person's profile (their
 * avatar, name and "Signed in with Apple"), and the account's rows: Sign out,
 * or why nobody is signed in and the way to.
 */
export function useAccountTop(): {
  profile: ProfileHeaderProps | null;
  view: ProfileView;
} {
  const account = useAccount();
  const view = useView();
  const state = account.data;
  if (view.kind !== "signed_in" || state?.kind !== "signed_in")
    return { profile: null, view };
  return {
    profile: {
      name: state.name ?? "Your account",
      // No name yet: the heading says so, and the photo is the person glyph.
      ...(state.name === undefined || state.name === null
        ? { photoName: "" }
        : {}),
      subtitle: signedInText(signInProviders(state.providers, buildProviders)),
    },
    view,
  };
}

/** The account's devices as a paged read, each with its revoke, which asks first. */
export function useDevicesView(account: SignedInAccount) {
  const devices = useDevices(account);
  const revoke = useRevokeDevice(account);
  const items = thisPhoneFirst(devices.items).map(
    (device: r<Device>): DeviceView => ({
      key: device.deviceId,
      title: deviceName(device, addedOn),
      lastActive: device.current
        ? null
        : lastActiveText(device, Date.now(), addedOn),
      current: device.current,
      onRevoke: () =>
        askFirst(revokeQuestion(revokeTitle(device, addedOn)), () =>
          revoke.mutate(device),
        ),
    }),
  );
  // What the last revoke answered, or why the list could not be read.
  const footer = revoke.isError
    ? deviceErrorText(revoke.error)
    : devices.error !== null
      ? deviceReadFailureText(devices.error)
      : revokeText(revoke.data);
  return {
    read: { ...devices, items },
    footer,
    revoking: revoke.isPending,
  };
}

/** Whether the account is gone, from a deletion's answer. */
export function isDeleted(outcome: DeleteOutcome | undefined): boolean {
  return outcome === "deleted" || outcome === "deleted_unerased";
}

/**
 * Deleting the account: the question with the message the account's store
 * subscriptions make (P3-22), read as the question opens (the row waits
 * meanwhile), offering only the providers that sign the account in (R3-59).
 */
export function useAccountDeletion(
  account: SignedInAccount,
  outcome: DeleteOutcome | undefined,
  onOutcome: (outcome: DeleteOutcome) => void,
) {
  const remove = useDeleteAccount(account, onOutcome);
  const state = useAccount().data;
  const [reading, setReading] = useState(false);
  const providers: readonly AuthProvider[] = signInProviders(
    state?.kind === "signed_in" ? state.providers : [],
    buildProviders,
  );
  const ask = async () => {
    setReading(true);
    try {
      const question = await deletionQuestion({
        providers,
        loadMessage: remove.loadConfirmationMessage,
      });
      setReading(false);
      const provider = chosenProvider(
        providers,
        await dialogs.choose(question),
      );
      if (provider !== null) remove.mutate(provider);
    } finally {
      setReading(false);
    }
  };
  return {
    status: remove.isError
      ? deletionErrorText(remove.error)
      : deletionText(outcome),
    deleting: remove.isPending || reading,
    onAsk: () => {
      ask().catch((error: unknown) => Sentry.captureException(error));
    },
  };
}
