import { ChatsScreen } from "../../src/features/chats/screens/ChatsScreen";
import { SpaceHistoryNotice } from "../../src/features/sync/components/SpaceHistoryNotice";

/** Chats, with a Space's history notice above its chats. */
export default function Chats() {
  return (
    <ChatsScreen
      spaceNotice={(groupId: string) => (
        <SpaceHistoryNotice key={groupId} groupId={groupId} />
      )}
    />
  );
}
