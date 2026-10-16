type Role = "owner" | "admin" | "member";

/** One member of a paid group, as the group screen shows them. */
export type Member = {
  memberTenantId: string;
  name: string | null;
  role: Role;
  /** Whether the member's memories can be shared yet. */
  status: "ready" | "provisioning" | "failed";
  joinedAt: number;
};

/** One page of a paid group's members, as the API returned it. */
export type MembersPage =
  | {
      kind: "members";
      accessEpoch: number;
      items: readonly Member[];
      next: string | null;
    }
  | { kind: "not_authorized" | "access_changed" };

export type MembersRead =
  | { kind: "loading" }
  | { kind: "ready"; members: readonly Member[] }
  | { kind: "not_authorized" }
  /** Membership changed while the list was paged; it is read again. */
  | { kind: "changed" };

/** Combines the pages read so far; pages of two access epochs never mix. */
export function readMembers(
  pages: readonly r<MembersPage>[] | undefined,
): MembersRead {
  const first = pages?.[0];
  if (pages === undefined || first === undefined) return { kind: "loading" };
  if (first.kind === "not_authorized") return { kind: "not_authorized" };
  if (first.kind !== "members") return { kind: "changed" };
  const members: Member[] = [];
  for (const page of pages) {
    if (page.kind !== "members" || page.accessEpoch !== first.accessEpoch)
      return { kind: "changed" };
    members.push(...page.items);
  }
  return { kind: "ready", members };
}

/**
 * Who may remove whom (P1-04): the owner removes admins and members, an admin
 * removes members. Nobody removes the owner, and people leave rather than
 * remove themselves.
 */
function canRemove(actor: Role, member: r<Member>, selfId: string): boolean {
  if (member.memberTenantId === selfId || member.role === "owner") return false;
  return actor === "owner" || (actor === "admin" && member.role === "member");
}

/** The role the owner can give a member instead; null when it is fixed. */
function otherRole(actor: Role, member: r<Member>): "admin" | "member" | null {
  if (actor !== "owner" || member.role === "owner") return null;
  return member.role === "admin" ? "member" : "admin";
}

const ROLE_NAMES = {
  owner: "Owner",
  admin: "Admin",
  member: "Member",
} as const;
const MEMBER_STATUS_NAMES = {
  ready: "",
  provisioning: " · getting ready",
  failed: " · could not get ready",
} as const;

/** What a member's row on the Space screen says and offers. */
export type MemberRow = {
  memberTenantId: string;
  /** "You", the member's name, or "Unnamed member". */
  name: string;
  /** "Owner", or "Member · getting ready". */
  subtitle: string;
  /** The role "Make admin" or "Make member" gives, or null when it is fixed. */
  makeRole: "admin" | "member" | null;
  /** The viewer may remove this member. */
  removable: boolean;
};

/**
 * One member as the viewer's role lets them act on it. An expired Space can
 * no longer be changed.
 */
export function memberRow(
  member: r<Member>,
  viewer: r<{ role: Role; expired: boolean; selfId: string }>,
): MemberRow {
  const self = member.memberTenantId === viewer.selfId;
  return {
    memberTenantId: member.memberTenantId,
    name: self ? "You" : (member.name ?? "Unnamed member"),
    subtitle: `${ROLE_NAMES[member.role]}${MEMBER_STATUS_NAMES[member.status]}`,
    makeRole: viewer.expired ? null : otherRole(viewer.role, member),
    removable: !viewer.expired && canRemove(viewer.role, member, viewer.selfId),
  };
}
