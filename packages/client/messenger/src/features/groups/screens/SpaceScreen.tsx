import { useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { FormScreen } from "../../../ui";
import { usePaidAccount, usePaidGroup, type ReadyAccount } from "../api";
import { LeaveDeleteSection } from "../components/space/LeaveDeleteSection";
import { MembersSection } from "../components/space/MembersSection";
import { SharedChatsSection } from "../components/space/SharedChatsSection";
import { SpaceBannersSection } from "../components/space/SpaceBannersSection";
import { SpaceIconSection } from "../components/space/SpaceIconSection";
import { SpaceNotice } from "../components/space/SpaceNotice";
import { SpaceStatusSection } from "../components/space/SpaceStatusSection";
import { SpaceSyncSection } from "../components/space/SpaceSyncSection";
import type { GroupItem } from "../requests";
import { accountText, SPACE_TITLE } from "../text";

/**
 * The Space as a native form under its large title, a top-level page on
 * both platforms (AD0-68, AD0-110) (C132, C137): first its icon, the
 * Space's identity at the top as Settings has the profile (AD0-113); its
 * plan row, with no heading; its banners (seats over the plan, history
 * paused to save usage, C134); how far its memories have come; its members
 * under the one "Invite people" row; its sync status (moved here from
 * Settings); the chats it shares and the way out. The header's search
 * narrows the form to the shared chats. The title is fixed words in every
 * state, never the Space's own name (DR-17): the name is what the owner
 * typed.
 */
function SpaceBody(props: r<{ account: ReadyAccount; group: GroupItem }>) {
  const { account, group } = props;
  const [query, setQuery] = useState("");
  const searching = query.trim() !== "";
  return (
    <FormScreen
      header={{
        title: SPACE_TITLE,
        search: {
          value: query,
          onChange: setQuery,
          placeholder: "Search chats",
        },
      }}
    >
      {!searching && <SpaceIconSection account={account} group={group} />}
      {!searching && <SpaceStatusSection account={account} group={group} />}
      {!searching && <SpaceBannersSection group={group} />}
      {!searching && <MembersSection account={account} group={group} />}
      {!searching && <SpaceSyncSection group={group} />}
      <SharedChatsSection account={account} group={group} query={query} />
      {!searching && <LeaveDeleteSection account={account} group={group} />}
    </FormScreen>
  );
}

function ReadySpace(props: r<{ account: ReadyAccount; groupId: string }>) {
  const { group, settled } = usePaidGroup(props.account, props.groupId);
  if (group === null)
    return (
      <SpaceNotice
        title={SPACE_TITLE}
        text={settled ? "This Space is not in your Spaces." : "Loading Space…"}
        loading={!settled}
      />
    );
  return <SpaceBody account={props.account} group={group} />;
}

/** `groups/[id]`: one Space, its members and the chats it shares. */
export function SpaceScreen() {
  const params = useLocalSearchParams<{ id: string }>();
  const paid = usePaidAccount();
  return paid.kind === "ready" ? (
    <ReadySpace account={paid.account} groupId={params.id} />
  ) : (
    <SpaceNotice
      title={SPACE_TITLE}
      text={accountText(paid.kind)}
      loading={paid.kind === "checking"}
    />
  );
}
