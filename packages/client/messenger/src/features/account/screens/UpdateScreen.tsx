import { useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";
import { FormScreen, FormSection, type ActionAreaProps } from "../../../ui";
import { APP_VERSION, openStore, STORE_URL } from "../update";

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

const NO_STORE =
  "This app has no store link yet, so the update cannot be opened from here. Ask whoever gave you this version for the latest one.";
const STORE_FAILED =
  "The store could not be opened. Try again, or open it yourself and search for the app.";

/** What the page says: why the app must update, then why it cannot from here, or that the store did not open. */
function wordsOf(props: r<UpdateViewProps>): string {
  const needed =
    props.minVersion === undefined
      ? ""
      : `; version ${props.minVersion} or later is`;
  return [
    `This version (${props.current}) is no longer supported for your account${needed}. Install the latest version to use your account, Spaces and suggestions. Chats on this phone keep working.`,
    ...(props.storeUrl === null ? [NO_STORE] : []),
    ...(props.failed ? [STORE_FAILED] : []),
  ].join("\n\n");
}

/** Update, which opens the store listing, and the quiet way back; without a listing, only the way back. */
function actionOf(props: r<UpdateViewProps>): ActionAreaProps {
  const back = { label: "Back to chats", onPress: props.onBack };
  if (props.storeUrl === null) return { primary: back };
  return {
    primary: { label: "Update", onPress: props.onUpdate },
    secondary: { ...back, emphasis: "tertiary" },
  };
}

/**
 * What the update screen says (the bar's own title is "Update"): why the app
 * must update, the Update button that opens the store listing, and the way
 * back to the chats that keep working. Without a store listing the button is
 * not drawn, and the page says why.
 *
 * @public Drawn by `UpdateScreen`, and by the screen's tests directly.
 */
export function UpdateView(props: r<UpdateViewProps>) {
  return (
    <FormScreen action={actionOf(props)}>
      <FormSection footer={wordsOf(props)}>{null}</FormSection>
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
      current={APP_VERSION}
      minVersion={minVersion}
      storeUrl={STORE_URL}
      failed={failed}
      onUpdate={() => {
        if (STORE_URL === null) return;
        void openStore(STORE_URL).then((opened: boolean) => setFailed(!opened));
      }}
      onBack={() => router.replace("/chats")}
    />
  );
}
