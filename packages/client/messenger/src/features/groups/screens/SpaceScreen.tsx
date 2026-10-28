import { useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { countText } from "../../../lib/format";
import { FormScreen, type ProfileHeaderProps } from "../../../ui";
import {
  useMembers,
  usePaidAccount,
  usePaidGroup,
  type ReadyAccount,
} from "../api";
import { LeaveDeleteSection } from "../components/space/LeaveDeleteSection";
import { MembersSection } from "../components/space/MembersSection";
import { SharedChatsSection } from "../components/space/SharedChatsSection";
import { SpaceBannersSection } from "../components/space/SpaceBannersSection";
import { SpaceIconSheet } from "../components/space/SpaceIconSheet";
import { SpaceNotice } from "../components/space/SpaceNotice";
import { SpaceStatusSection } from "../components/space/SpaceStatusSection";
import { SpaceSyncSection } from "../components/space/SpaceSyncSection";
import { iconLook } from "../icon";
import type { GroupItem } from "../requests";
import { accountText, SPACE_TITLE } from "../text";

/**
 * The Space's profile header (AD0-113, §0 R-13): its icon (the owner's carries the (+) that opens the icon sheet),
 * its name and its member count, at the top of the page as Settings and a chat's profile put theirs.
 */
function useSpaceProfile(
  props: r<{ account: ReadyAccount; group: GroupItem; onIcon: () => void }>,
): ProfileHeaderProps {
  const { account, group, onIcon } = props;
  const members = useMembers(account, group.groupId);
  const owner = group.role === "owner" && group.status !== "expired";
  return {
    name: group.name,
    // The member count's line is held (a space that never breaks) until the members are read, so the header is
    // one height from its first frame and the count takes its place without the page moving (OWN-6).
    subtitle:
      members.read.kind === "ready"
        ? countText(members.read.members.length, "member")
        : "\u00A0",
    spaceLook: iconLook(group.icon),
    ...(owner ? { onPhotoPress: onIcon } : {}),
  };
}

/**
 * The Space as a native form under its large title, a top-level page on
 * both platforms (AD0-68, AD0-110) (C132, C137): first its profile header,
 * the Space's identity at the top as Settings has the profile (AD0-113): its
 * icon, name and member count; then its plan row, with no heading; its
 * banners (seats over the plan, history paused to save usage, C134); how far
 * its memories have come; its members under the one "Invite people" row; its
 * sync status (moved here from Settings); the chats it shares and the way
 * out. The header's search narrows the form to the shared chats. The title
 * is fixed words in every state, never the Space's own name (DR-17): the
 * name is what the owner typed, and it is the profile's.
 */
function SpaceBody(props: r<{ account: ReadyAccount; group: GroupItem }>) {
  const { account, group } = props;
  const [query, setQuery] = useState("");
  const [choosing, setChoosing] = useState(false);
  const searching = query.trim() !== "";
  const profile = useSpaceProfile({
    account,
    group,
    onIcon: () => setChoosing(true),
  });
  return (
    <>
      <FormScreen
        header={{
          title: SPACE_TITLE,
          search: {
            value: query,
            onChange: setQuery,
            placeholder: "Search chats",
          },
        }}
        {...(searching ? {} : { profile })}
      >
        {!searching && <SpaceStatusSection account={account} group={group} />}
        {!searching && <SpaceBannersSection group={group} />}
        {!searching && <MembersSection account={account} group={group} />}
        {!searching && <SpaceSyncSection group={group} />}
        <SharedChatsSection account={account} group={group} query={query} />
        {!searching && <LeaveDeleteSection account={account} group={group} />}
      </FormScreen>
      {profile.onPhotoPress === undefined ? null : (
        <SpaceIconSheet
          account={account}
          group={group}
          open={choosing}
          onDismiss={() => setChoosing(false)}
        />
      )}
    </>
  );
}

/** The Space while it is read: its page header and the profile's placeholder at its final size (OWN-6, T13). */
function SpaceReading() {
  return (
    <FormScreen
      header={{
        title: SPACE_TITLE,
        search: {
          value: "",
          onChange: noSearch,
          placeholder: "Search chats",
        },
      }}
      profileSkeleton={{ space: true }}
    >
      {null}
    </FormScreen>
  );
}

/** The page's field holds nothing while the Space is read. */
function noSearch(): void {}

function ReadySpace(props: r<{ account: ReadyAccount; groupId: string }>) {
  const { group, settled } = usePaidGroup(props.account, props.groupId);
  if (group === null && !settled) return <SpaceReading />;
  if (group === null)
    return (
      <SpaceNotice
        title={SPACE_TITLE}
        text="This Space is not in your Spaces."
        loading={false}
      />
    );
  return <SpaceBody account={props.account} group={group} />;
}

/** `groups/[id]`: one Space, its members and the chats it shares. */
export function SpaceScreen() {
  const params = useLocalSearchParams<{ id: string }>();
  const paid = usePaidAccount();
  if (paid.kind === "checking") return <SpaceReading />;
  return paid.kind === "ready" ? (
    <ReadySpace account={paid.account} groupId={params.id} />
  ) : (
    <SpaceNotice
      title={SPACE_TITLE}
      text={accountText(paid.kind)}
      loading={false}
    />
  );
}
