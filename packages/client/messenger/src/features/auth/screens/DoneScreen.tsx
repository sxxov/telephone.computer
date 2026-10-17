import { useRouter } from "expo-router";
import { chatsMade } from "../../sync/import-progress";
import { useAllSetMemoryProgress, usePhoneImports } from "../../sync/api";
import { AllSetPage } from "../components/AllSetPage";
import { firstRun, pathAfter } from "../first-run";
import { profileDraft } from "../profile";

/** FTUE11's screen: "Open my chats" ends the first run and opens the app. */
export function DoneScreen() {
  const router = useRouter();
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
        router.replace(pathAfter("done"));
      }}
    />
  );
}
