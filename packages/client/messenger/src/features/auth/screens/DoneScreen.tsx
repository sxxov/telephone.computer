import { useNavigation } from "expo-router";
import { chatsMade } from "../../sync/import-progress";
import { useAllSetMemoryProgress, usePhoneImports } from "../../sync/api";
import { AllSetPage } from "../components/AllSetPage";
import { firstRun } from "../first-run";
import { chatsOnly } from "../first-run-end";
import { profileDraft } from "../profile";

/** FTUE11's screen: "Open my chats" ends the first run and opens the app. */
export function DoneScreen() {
  const navigation = useNavigation();
  const imports = usePhoneImports();
  const memories = useAllSetMemoryProgress();
  return (
    <AllSetPage
      apps={imports.apps.length}
      chats={chatsMade(imports.apps)}
      memories={memories}
      onOpen={() => {
        firstRun.finish();
        profileDraft.clear();
        chatsOnly(navigation);
      }}
    />
  );
}
