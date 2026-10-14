import { Platform, StyleSheet, Switch, Text, View } from "react-native";
import { Status } from "../../account/components/Form";
import { useNotificationSettings, useSetPreviews } from "../api";

const LABEL = "Show sender and message";

/**
 * Whether this phone's notifications show the sender and the message (C61).
 * The phone's lock screen setting still decides what shows while locked.
 */
export function NotificationSettings() {
  const settings = useNotificationSettings();
  const change = useSetPreviews();
  if (Platform.OS !== "android") return null;
  const previews = settings.data?.previews;
  return (
    <>
      <Text style={styles.section}>Notifications</Text>
      <View style={styles.row}>
        <Text style={styles.label}>{LABEL}</Text>
        <Switch
          accessibilityLabel={LABEL}
          disabled={previews === undefined || change.isPending}
          value={previews ?? true}
          onValueChange={(value: boolean) => change.mutate(value)}
        />
      </View>
      <Status
        text={
          settings.isError || change.isError
            ? "Could not change notifications on this phone."
            : previews === false
              ? "Notifications say only how many messages came."
              : ""
        }
      />
    </>
  );
}

const styles = StyleSheet.create({
  section: { marginTop: 24, fontSize: 20, fontWeight: "600", color: "#101820" },
  row: {
    marginTop: 12,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  label: { flex: 1, fontSize: 16, color: "#101820" },
});
