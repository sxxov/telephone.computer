import { useRouter } from "expo-router";
import { View } from "react-native";
import { ListGroup } from "../../../ui/components/ListGroup";
import { ProgressRing } from "../../../ui/components/ProgressRing";
import { Text } from "../../../ui/components/Text";
import { FirstRunPage } from "../../../ui/shell/FirstRunPage";
import { useTheme } from "../../../ui/theme/useTheme";
import { pathAfter } from "../../auth/first-run";
import { useLinkedAccounts } from "../../connections/api";
import { useImportProgress } from "../api";
import { ImportRowView } from "../components/ImportRowView";
import type { ImportRow } from "../import-progress";

/**
 * FTUE08, "Importing Chats": how far the history import of each linked app
 * has come, from the coverage counts, and the whole as a ring. The person can
 * go on at once: the import keeps running behind the app.
 */
export function ImportingScreen() {
  const router = useRouter();
  const theme = useTheme();
  const linked = useLinkedAccounts();
  const { rows, overall } = useImportProgress(linked.accounts);
  return (
    <FirstRunPage
      title={overall.done ? "History Imported" : "Importing Chats"}
      subtitle={
        overall.done
          ? "Everything we found is imported. New messages arrive as they come."
          : "Newest chats first. You can start using the app while this runs."
      }
      {...(router.canGoBack() ? { onBack: () => router.back() } : {})}
      actions={{
        primary: {
          label: overall.done ? "Done" : "Continue",
          onPress: () => router.push(pathAfter("importing")),
        },
      }}
    >
      <View style={{ alignItems: "center" }}>
        <ProgressRing
          value={overall.fraction}
          figure={overall.figure}
          caption={overall.caption}
          label={overall.label}
        />
      </View>
      <View style={{ marginTop: theme.space.xxl }}>
        <ListGroup inset="app">
          {rows.map((row: r<ImportRow>) => (
            <ImportRowView key={row.network} row={row} />
          ))}
        </ListGroup>
      </View>
      <View
        style={{ marginTop: theme.space.sm, paddingHorizontal: theme.space.xs }}
      >
        <Text role="caption" color="labelSecondary">
          Your chats are read on this phone. Memories appear as they are found.
        </Text>
      </View>
    </FirstRunPage>
  );
}
