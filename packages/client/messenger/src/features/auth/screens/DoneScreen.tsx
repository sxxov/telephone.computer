import { useRouter } from "expo-router";
import { IconTile } from "../../../ui/components/IconTile";
import { ListGroup } from "../../../ui/components/ListGroup";
import { ListRow } from "../../../ui/components/ListRow";
import { FirstRunPage } from "../../../ui/shell/FirstRunPage";
import { useLinkedAccounts } from "../../connections/api";
import { importedText } from "../../sync/import-progress";
import { useImportProgress } from "../../sync/api";
import { AllSetArt } from "../components/Illustrations";
import { firstRun, linkedChatAppsText, pathAfter } from "../first-run";
import { profileDraft } from "../profile";

/** FTUE11, "You're All Set": a recap, and "Open my chats" opens the app. */
export function DoneScreen() {
  const router = useRouter();
  const linked = useLinkedAccounts();
  const { rows, overall } = useImportProgress(linked.accounts);
  const open = () => {
    firstRun.finish();
    profileDraft.clear();
    router.replace(pathAfter("done"));
  };
  return (
    <FirstRunPage
      title="You're All Set"
      subtitle="Your chats are in one place, with reply ideas ready when you need them."
      illustration={<AllSetArt />}
      actions={{ primary: { label: "Open my chats", onPress: open } }}
    >
      <ListGroup inset="icon">
        <ListRow
          leading={<IconTile round icon="check" />}
          title={linkedChatAppsText(rows.length)}
        />
        <ListRow
          leading={<IconTile round icon="check" />}
          title={importedText(overall.processed)}
        />
        <ListRow
          leading={<IconTile round icon="check" />}
          title="Memories appear as we find them"
        />
      </ListGroup>
    </FirstRunPage>
  );
}
