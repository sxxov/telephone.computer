import { useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { countText } from "../../../lib/format";
import { useRememberedTally } from "../../last-known";
import {
  FormScreen,
  ProfileHeader,
  type ProfileHeaderProps,
} from "../../../ui";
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

/** How many members the Space has, as the phone last knew it or as the read now says (`more`: the first page was full). */
type MemberTally = { count: number; more: boolean };

/**
 * The Space's profile header (AD0-113, §0 R-13): its icon (the owner's carries the (+) that opens the icon sheet),
 * its name and its member count, at the top of the page as Settings and a chat's profile put theirs. Until the Space is
 * known (`group` null: the list that holds it is still being read) it is the kit's pending profile, which the real one
 * replaces in place (C146: a Space the phone already has shows at once).
 */
function spaceProfile(
  props: r<{
    group: GroupItem | null;
    tally: r<MemberTally> | null;
    onIcon: () => void;
  }>,
): ProfileHeaderProps {
  const { group, tally, onIcon } = props;
  if (group === null) return ProfileHeader.pending({ space: true });
  const owner = group.role === "owner" && group.status !== "expired";
  return {
    name: group.name,
    // The member count's line is the kit's pending subtitle (a line of ink) until the members are read, so the header is
    // one height from its first frame and the count takes its place without the page moving (OWN-6).
    ...(tally === null
      ? { subtitlePending: true }
      : {
          subtitle: tally.more
            ? `${String(tally.count)}+ members`
            : countText(tally.count, "member"),
        }),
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
function SpaceBody(
  props: r<{ account: ReadyAccount; groupId: string; group: GroupItem | null }>,
) {
  const { account, groupId, group } = props;
  const [query, setQuery] = useState("");
  const [choosing, setChoosing] = useState(false);
  const searching = query.trim() !== "";
  // The count the phone last had draws until the members are read (the Settings list keeps the same one): the header's
  // line and the plan row's seats are whole from the first frame and the number is replaced in place if it changed.
  const members = useMembers(account, groupId);
  const tally = useRememberedTally(
    `space.${groupId}`,
    members.read.kind === "ready"
      ? { count: members.read.members.length, more: members.hasMore }
      : null,
  );
  const profile = spaceProfile({
    group,
    tally,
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
        {group !== null && (
          <SpaceSections
            account={account}
            group={group}
            query={query}
            members={tally?.count ?? null}
          />
        )}
      </FormScreen>
      {group === null || profile.onPhotoPress === undefined ? null : (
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

/** The Space's sections in order; a search narrows the form to the shared chats. */
function SpaceSections(
  props: r<{
    account: ReadyAccount;
    group: GroupItem;
    query: string;
    members: number | null;
  }>,
) {
  const { account, group } = props;
  const searching = props.query.trim() !== "";
  return (
    <>
      {!searching && (
        <SpaceStatusSection
          account={account}
          group={group}
          members={props.members}
        />
      )}
      {!searching && <SpaceBannersSection group={group} />}
      {!searching && <MembersSection account={account} group={group} />}
      {!searching && <SpaceSyncSection group={group} />}
      <SharedChatsSection account={account} group={group} query={props.query} />
      {!searching && <LeaveDeleteSection account={account} group={group} />}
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
      profile={ProfileHeader.pending({ space: true })}
    >
      {null}
    </FormScreen>
  );
}

/** The page's field holds nothing while the Space is read. */
function noSearch(): void {}

function ReadySpace(props: r<{ account: ReadyAccount; groupId: string }>) {
  const { group, settled } = usePaidGroup(props.account, props.groupId);
  // The list that holds the Space is still being read: the page is its frame, the profile pending, and the Space takes
  // the same page in place when it is known (C146).
  if (group === null && !settled)
    return (
      <SpaceBody account={props.account} groupId={props.groupId} group={null} />
    );
  if (group === null)
    return (
      <SpaceNotice
        title={SPACE_TITLE}
        text="This Space is not in your Spaces."
        loading={false}
      />
    );
  return (
    <SpaceBody account={props.account} groupId={props.groupId} group={group} />
  );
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
