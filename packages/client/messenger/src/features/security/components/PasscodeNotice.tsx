import { View } from "react-native";
import { IconTile } from "../../../ui/components/IconTile";
import { ListGroup } from "../../../ui/components/ListGroup";
import { ListRow } from "../../../ui/components/ListRow";
import { useTheme } from "../../../ui/theme/useTheme";
import { useDeviceSecurity } from "../api";
import { passcodeNotice } from "../notice";

/**
 * Warns while the phone has no passcode, before chats are brought onto it;
 * renders nothing otherwise.
 */
export function PasscodeNotice() {
  const theme = useTheme();
  const notice = passcodeNotice(useDeviceSecurity().data);
  if (notice === null) return null;
  return (
    <View style={{ marginBottom: theme.space.lg }}>
      <ListGroup inset="icon">
        <ListRow
          leading={<IconTile icon="warning" tone="destructive" />}
          title="This phone has no passcode"
          subtitle={notice}
        />
      </ListGroup>
    </View>
  );
}
