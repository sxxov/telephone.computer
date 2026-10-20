import * as Sentry from "@sentry/react-native";
import Constants from "expo-constants";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";
import { Linking } from "react-native";
import { PLATFORM } from "../../../lib/platform/platform";
import { Text } from "../../../ui/components/Text";
import { Action, FormScreen, Status } from "../components/Form";
import { storeListingUrl } from "../store-listing";

/** This build's store listing; the settings are read by name so the bundler can embed them. */
const STORE_URL = storeListingUrl(
  PLATFORM === "ios"
    ? process.env.EXPO_PUBLIC_STORE_URL_IOS
    : process.env.EXPO_PUBLIC_STORE_URL_ANDROID,
);

type UpdateViewProps = {
  current: string;
  /** The version the API asks for; unknown when the screen was opened without one. */
  minVersion: string | undefined;
  /** The store listing to open; null until the app has one. */
  storeUrl: string | null;
  /** The store could not be opened from here. */
  failed: boolean;
  onUpdate: () => void;
  onBack: () => void;
};

/**
 * What the update screen says (the bar's own title is "Update"): why the app
 * must update, the Update button that opens the store listing, and the way
 * back to the chats that keep working. Without a store listing the button is
 * not drawn, and the page says why.
 *
 * @public Drawn by `UpdateScreen`, and by the screen's tests directly.
 */
export function UpdateView(props: r<UpdateViewProps>) {
  const needed =
    props.minVersion === undefined
      ? ""
      : `; version ${props.minVersion} or later is`;
  return (
    <FormScreen>
      <Text role="body">
        {`This version (${props.current}) is no longer supported for your account${needed}. Install the latest version to use your account, Spaces and suggestions. Chats on this phone keep working.`}
      </Text>
      {props.storeUrl === null ? (
        <Status text="This app has no store link yet, so the update cannot be opened from here. Ask whoever gave you this version for the latest one." />
      ) : (
        <Action label="Update" onPress={props.onUpdate} />
      )}
      {props.failed && (
        <Status text="The store could not be opened. Try again, or open it yourself and search for the app." />
      )}
      <Action quiet label="Back to chats" onPress={props.onBack} />
    </FormScreen>
  );
}

/** Shown when the API answers 426: this app version is below its minimum. */
export function UpdateScreen() {
  const router = useRouter();
  const { minVersion } = useLocalSearchParams<{ minVersion?: string }>();
  const [failed, setFailed] = useState(false);
  return (
    <UpdateView
      current={Constants.expoConfig?.version ?? "unknown"}
      minVersion={minVersion}
      storeUrl={STORE_URL}
      failed={failed}
      onUpdate={() => {
        if (STORE_URL === null) return;
        Linking.openURL(STORE_URL).then(
          () => setFailed(false),
          (error: unknown) => {
            Sentry.captureException(error);
            setFailed(true);
          },
        );
      }}
      onBack={() => router.replace("/chats")}
    />
  );
}
