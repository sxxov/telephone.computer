import Constants from "expo-constants";
import { useLocalSearchParams, useRouter } from "expo-router";
import { Text } from "react-native";
import { Action, FormScreen } from "../components/Form";

/** Shown when the API answers 426: this app version is below its minimum. */
export function UpdateScreen() {
  const router = useRouter();
  const { minVersion } = useLocalSearchParams<{ minVersion?: string }>();
  const current = Constants.expoConfig?.version ?? "unknown";
  return (
    <FormScreen title="Update telephone.computer">
      <Text>
        This version ({current}) is no longer supported for your account
        {minVersion === undefined ? "" : `; version ${minVersion} or later is`}.
        Install the latest version to use your account, groups and suggestions.
        Chats on this phone keep working.
      </Text>
      <Action
        quiet
        label="Back to chats"
        onPress={() => router.replace("/chats")}
      />
    </FormScreen>
  );
}
