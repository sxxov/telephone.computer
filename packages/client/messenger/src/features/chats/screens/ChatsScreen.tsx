import { useRouter } from "expo-router";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useApi } from "../../../api/context";
import { useDraftWriteFailed, useLocalStores } from "../../../db/stores";
import { useAuthIdentity } from "../../account/api";
import { useLinkedAccounts } from "../../connections/api";
import { MessengerHome } from "../MessengerHome";

/** The chat list; MessengerHome is replaced by the read-model list in M2b. */
export function ChatsScreen() {
  const router = useRouter();
  const api = useApi();
  const stores = useLocalStores();
  const linked = useLinkedAccounts();
  const identity = useAuthIdentity();
  const draftsFailed = useDraftWriteFailed();
  const ids = identity.data ?? null;
  return (
    <SafeAreaView style={styles.root}>
      {draftsFailed && (
        <Text accessibilityRole="alert">
          Drafts could not be saved on this device.
        </Text>
      )}
      {stores.data === undefined ? (
        <View style={styles.opening}>
          <Text>
            {stores.isError
              ? "Drafts could not be opened on this device."
              : "Opening drafts"}
          </Text>
          <Pressable
            accessibilityRole="button"
            onPress={() => router.push("/connections")}
          >
            <Text>Connections</Text>
          </Pressable>
        </View>
      ) : (
        <MessengerHome
          drafts={stores.data.drafts}
          groups={stores.data.groups}
          groupsUnavailable={false}
          linkedAccounts={linked.accounts}
          inventoryStatus={linked.status}
          inventoryHasMore={linked.more.length > 0}
          onConnections={() => router.push("/connections")}
          paid={
            api === null || ids === null
              ? null
              : {
                  client: api.cookieClient,
                  origin: api.origin,
                  userId: ids.userId,
                  sessionId: ids.sessionId,
                }
          }
        />
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: "#ffffff" },
  opening: { flex: 1, alignItems: "center", paddingTop: 20, gap: 16 },
});
