import { View } from "react-native";
import { IconTile } from "../../../ui/components/IconTile";
import { ListGroup } from "../../../ui/components/ListGroup";
import { ListRow } from "../../../ui/components/ListRow";
import { FirstRunPage } from "../../../ui/shell/FirstRunPage";
import { useTheme } from "../../../ui/theme/useTheme";
import { MemoryProgressView } from "../../sync/components/MemoryProgressView";
import { importedChatsText } from "../../sync/import-progress";
import type { MemoryProgress } from "../../sync/memory-progress";
import { linkedChatAppsText } from "../first-run";
import { AllSetArt } from "./Illustrations";

type AllSetPageProps = {
  /** Chat apps linked, and the chats made from them on this phone. */
  apps: number;
  chats: number;
  /** Reading progress; null unless a Space was created, and then nothing is drawn. */
  memories: MemoryProgress | null;
  onOpen: () => void;
};

/**
 * The page of FTUE11, "You're All Set": what was set up, and "Open my chats".
 * Once a Space was created it also shows how far its messages have been read
 * for memories, in a native progress bar.
 */
export function AllSetPage(props: r<AllSetPageProps>) {
  const theme = useTheme();
  return (
    <FirstRunPage
      title="You're All Set"
      subtitle="Your chats are in one place, with reply ideas ready when you need them."
      illustration={<AllSetArt />}
      actions={{ primary: { label: "Open my chats", onPress: props.onOpen } }}
    >
      <ListGroup inset="icon">
        <ListRow
          leading={<IconTile round icon="check" />}
          title={linkedChatAppsText(props.apps)}
        />
        <ListRow
          leading={<IconTile round icon="check" />}
          title={importedChatsText(props.chats)}
        />
        <ListRow
          leading={<IconTile round icon="check" />}
          title="Memories appear as we find them"
        />
      </ListGroup>
      {props.memories !== null && (
        <View style={{ marginTop: theme.space.xxl }}>
          <MemoryProgressView progress={props.memories} />
        </View>
      )}
    </FirstRunPage>
  );
}
