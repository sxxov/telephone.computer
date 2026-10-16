import { View } from "react-native";
import { IconTile } from "../../../../ui/components/IconTile";
import { ListGroup } from "../../../../ui/components/ListGroup";
import { ListRow } from "../../../../ui/components/ListRow";
import { RowAction } from "../../../../ui/components/RowAction";
import { SectionHeader } from "../../../../ui/components/SectionHeader";
import { useTheme } from "../../../../ui/theme/useTheme";
import type { IssuedInvitation } from "../../space-creation";

type IssuedInvitationsViewProps = {
  invitations: readonly r<IssuedInvitation>[];
  onShare: (invitation: r<IssuedInvitation>) => void;
};

/** The codes of the invitations made with the Space, for the owner to send on. */
export function IssuedInvitationsView(props: r<IssuedInvitationsViewProps>) {
  const theme = useTheme();
  if (props.invitations.length === 0) return null;
  return (
    <View style={{ paddingHorizontal: theme.space.lg }}>
      <SectionHeader title="Invitation codes" />
      <ListGroup
        inset="icon"
        footer="Send each code to the person it is for. They enter it under Join a Space in Settings. The codes are shown once."
      >
        {props.invitations.map((invitation: r<IssuedInvitation>) => (
          <ListRow
            key={invitation.email}
            title={invitation.email}
            leading={<IconTile icon="mail" tone="tint" />}
            trailing={
              <RowAction
                label="Share code"
                accessibilityLabel={`Share the code for ${invitation.email}`}
                onPress={() => props.onShare(invitation)}
              />
            }
          />
        ))}
      </ListGroup>
    </View>
  );
}
