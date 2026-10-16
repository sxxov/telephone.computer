import { View } from "react-native";
import { ConfirmDialog } from "../../../../ui/components/ConfirmDialog";
import { IconTile } from "../../../../ui/components/IconTile";
import { ListGroup } from "../../../../ui/components/ListGroup";
import { ListRow } from "../../../../ui/components/ListRow";
import { Text } from "../../../../ui/components/Text";
import { useTheme } from "../../../../ui/theme/useTheme";
import { deleteQuestion } from "../../text";

type LeaveDeleteViewProps = {
  name: string;
  /** The owner deletes a Space; everyone else leaves it. */
  owner: boolean;
  asking: boolean;
  busy: boolean;
  onAsk: () => void;
  onCancel: () => void;
  onConfirm: () => void;
  /** The answer to the last try, or "". */
  status: string;
};

/** What leaving asks before it removes the Space's memories from this phone. */
function leaveQuestion(name: string): string {
  return `Leave “${name}”? Its shared memories are removed from this phone.`;
}

/** Leave this Space, or for the owner Delete this Space, after a confirmation. */
export function LeaveDeleteView(props: r<LeaveDeleteViewProps>) {
  const theme = useTheme();
  const verb = props.owner ? "Delete" : "Leave";
  return (
    <View style={{ paddingHorizontal: theme.space.lg }}>
      <View style={{ marginTop: theme.space.xxl }}>
        <ListGroup inset="icon">
          <ListRow
            destructive
            title={`${verb} this Space`}
            leading={
              <IconTile
                icon={props.owner ? "trash" : "exit"}
                tone="destructive"
              />
            }
            disabled={props.busy}
            onPress={props.onAsk}
          />
        </ListGroup>
      </View>
      {props.status !== "" && (
        <View
          style={{
            marginTop: theme.space.sm,
            paddingHorizontal: theme.space.xs,
          }}
        >
          <Text role="caption" color="error">
            {props.status}
          </Text>
        </View>
      )}
      <ConfirmDialog
        visible={props.asking}
        title={`${verb} ${props.name}?`}
        message={
          props.owner ? deleteQuestion(props.name) : leaveQuestion(props.name)
        }
        actions={[
          {
            label: props.owner ? "Delete for everyone" : "Leave",
            tone: "destructive",
            disabled: props.busy,
            onPress: props.onConfirm,
          },
        ]}
        onCancel={props.onCancel}
      />
    </View>
  );
}
