import { View } from "react-native";
import { IconTile } from "../../../../ui/components/IconTile";
import { ListGroup } from "../../../../ui/components/ListGroup";
import { ListRow } from "../../../../ui/components/ListRow";
import { RowAction } from "../../../../ui/components/RowAction";
import { SectionHeader } from "../../../../ui/components/SectionHeader";
import { SegmentedControl } from "../../../../ui/components/SegmentedControl";
import { Text } from "../../../../ui/components/Text";
import { FieldRow } from "../../../../ui/components/FieldRow";
import { useTheme } from "../../../../ui/theme/useTheme";

export type InviteRole = "admin" | "member";

const ROLES = [
  { key: "member", label: "Member" },
  { key: "admin", label: "Admin" },
] as const;

type InviteFormProps = {
  email: string;
  onEmail: (email: string) => void;
  /** The owner may invite admins; an admin only members. */
  role: InviteRole | null;
  onRole: (role: InviteRole) => void;
  busy: boolean;
  onInvite: () => void;
  /** The invitation just issued, whose code the owner can share, and whether it was revoked. */
  issued: { revoked: boolean; revoking: boolean } | null;
  onShare: () => void;
  onRevoke: () => void;
  /** The answer to the last try, or "". */
  status: string;
};

/** Invites by email: the person joins with the code shown, under Join a Space in Settings. */
export function InviteForm(props: r<InviteFormProps>) {
  const theme = useTheme();
  return (
    <View style={{ paddingHorizontal: theme.space.lg, gap: theme.space.md }}>
      <SectionHeader title="Invite someone" />
      <ListGroup>
        <FieldRow
          stacked
          label="Email to invite"
          value={props.email}
          onChangeText={props.onEmail}
          placeholder="name@example.com"
          kind="email"
          icon="mail"
        />
      </ListGroup>
      {props.role !== null && (
        <SegmentedControl
          label="Role of the person invited"
          options={ROLES}
          selected={props.role}
          onSelect={(key: string) => {
            if (key === "admin" || key === "member") props.onRole(key);
          }}
        />
      )}
      <ListGroup inset="icon">
        <ListRow
          tinted
          title="Send invitation"
          leading={<IconTile icon="invite" tone="tint" />}
          disabled={props.busy || props.email.trim() === ""}
          onPress={props.onInvite}
        />
      </ListGroup>
      {props.issued !== null && (
        <ListGroup inset="icon">
          <ListRow
            title="Send this code to the person you invited"
            subtitle="They enter it under Join a Space in Settings."
            leading={<IconTile icon="link" tone="tint" />}
            trailing={<RowAction label="Share code" onPress={props.onShare} />}
          />
          <ListRow
            tinted
            title={
              props.issued.revoked
                ? "Invitation revoked"
                : "Revoke this invitation"
            }
            disabled={props.issued.revoking || props.issued.revoked}
            onPress={props.onRevoke}
          />
        </ListGroup>
      )}
      {props.status !== "" && (
        <View style={{ paddingHorizontal: theme.space.xs }}>
          <Text role="caption" color="error">
            {props.status}
          </Text>
        </View>
      )}
    </View>
  );
}
