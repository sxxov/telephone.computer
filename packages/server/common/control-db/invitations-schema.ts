/** The invites table (C137: invites matched to the invitee's sign-in email, and emailed), joined to `ControlSchema`. */
export interface InvitationTables {
  group_invitations: {
    id: string;
    group_id: string;
    invited_by: string;
    email: string;
    role: "admin" | "member";
    created_at: number;
    expires_at: number;
    consumed_by: string | null;
    consumed_at: number | null;
    revoked_at: number | null;
    declined_at: number | null;
    /** When this round of the invite was emailed (C137); null until then, and again when it is renewed. */
    emailed_at: number | null;
  };
}
