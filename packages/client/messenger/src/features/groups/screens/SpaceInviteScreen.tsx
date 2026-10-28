import { useLocalSearchParams } from "expo-router";
import { FormScreen } from "../../../ui";
import { usePaidAccount, usePaidGroup, type ReadyAccount } from "../api";
import { ActiveLinksView } from "../components/invite/ActiveLinksView";
import { InviteSections } from "../components/invite/InviteSections";
import { SpaceNotice } from "../components/space/SpaceNotice";
import { useSpaceInvitePage } from "../hooks/useSpaceInvitePage";
import type { GroupItem } from "../requests";
import { accountText, INVITE_TITLE } from "../text";

/** When a Space's invites go out (C137), said under the addresses. */
const SPACE_INVITE_FOOTER =
  "Invites go out as you add them. Each person sees theirs in the app when they sign in with that address.";

function InvitePage(props: r<{ account: ReadyAccount; group: GroupItem }>) {
  const page = useSpaceInvitePage(props.account, props.group);
  if (!page.allowed)
    return (
      <SpaceNotice
        title={INVITE_TITLE}
        text="Only the Space's owner or an admin can invite people while it is paid."
        loading={false}
      />
    );
  return (
    <FormScreen header={{ title: INVITE_TITLE, display: "inline" }}>
      <InviteSections
        addresses={page.addresses}
        onAdd={page.onAdd}
        onRemove={page.onRemove}
        emailError={page.emailError}
        adding={page.adding}
        footer={SPACE_INVITE_FOOTER}
        onShareLink={page.onShareLink}
        linkBusy={page.linkBusy}
        status={page.status}
        onUpgrade={page.onUpgrade}
      />
      <ActiveLinksView {...page.links} />
    </FormScreen>
  );
}

const noop = (): void => undefined;

/**
 * The page while the Space is read: its bar and its form as they will be (the field, the link row and their notes need
 * no read), with nothing to add or share yet and no address listed, which the invite page takes in place (C146: what
 * the phone has shows at once). The link row waits, busy, until the Space is known.
 */
function InviteReading() {
  return (
    <FormScreen header={{ title: INVITE_TITLE, display: "inline" }}>
      <InviteSections
        addresses={[]}
        onAdd={() => false}
        onRemove={noop}
        emailError={undefined}
        adding={false}
        footer={SPACE_INVITE_FOOTER}
        onShareLink={noop}
        linkBusy
        status=""
        onUpgrade={null}
      />
    </FormScreen>
  );
}

function ReadyInvite(props: r<{ account: ReadyAccount; groupId: string }>) {
  const { group, settled } = usePaidGroup(props.account, props.groupId);
  if (group === null)
    return settled ? (
      <SpaceNotice
        title={INVITE_TITLE}
        text="This Space is not in your Spaces."
        loading={false}
      />
    ) : (
      <InviteReading />
    );
  return <InvitePage account={props.account} group={group} />;
}

/**
 * `groups/invite?groupId=…`: a Space's invite page, the same page as the new
 * Space flow's (C137), opened by "Invite people" on the Space, a form under
 * its header. Here an address is invited as it is added.
 */
export function SpaceInviteScreen() {
  const params = useLocalSearchParams<{ groupId?: string }>();
  const paid = usePaidAccount();
  return paid.kind === "ready" ? (
    <ReadyInvite account={paid.account} groupId={params.groupId ?? ""} />
  ) : (
    <SpaceNotice
      title={INVITE_TITLE}
      text={accountText(paid.kind)}
      loading={paid.kind === "checking"}
    />
  );
}
