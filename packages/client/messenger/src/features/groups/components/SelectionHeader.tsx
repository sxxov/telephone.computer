import { StyleSheet, Text } from "react-native";
import { Action, Status } from "../../account/components/Form";
import {
  selectAll,
  selectionSummary,
  stopFutureChats,
  type SelectionChange,
  type SelectionRead,
} from "../selection";

function readText(read: r<SelectionRead>, failed: boolean): string {
  if (failed) return "Could not read this group's chats.";
  switch (read.kind) {
    case "loading":
    case "changed":
      return "Reading this group's chats…";
    case "not_authorized":
      return "You no longer have access to this group.";
    case "ready":
      return read.selection.complete
        ? selectionSummary(read.selection)
        : `${selectionSummary(read.selection)} Reading more of the group's chats…`;
  }
}

/**
 * The group's shared chats: Select All includes chats found later (C44);
 * removing one chat then keeps the others as a list (C55).
 */
export function SelectionHeader(
  props: r<{
    read: SelectionRead;
    failed: boolean;
    busy: boolean;
    status: string;
    onChange: (change: r<SelectionChange>) => void;
    onRetry: () => void;
  }>,
) {
  const selection = props.read.kind === "ready" ? props.read.selection : null;
  const all = selection === null ? null : selectAll(selection);
  const stop = selection === null ? null : stopFutureChats(selection);
  return (
    <>
      <Text style={styles.section}>Shared chats</Text>
      <Text style={styles.detail}>
        Members see memories from the shared chats, never the messages.
      </Text>
      <Text style={styles.detail}>{readText(props.read, props.failed)}</Text>
      {props.failed && <Action label="Try again" onPress={props.onRetry} />}
      {all !== null && (
        <Action
          label="Select all chats, including new ones"
          disabled={props.busy}
          onPress={() => props.onChange(all)}
        />
      )}
      {stop !== null && (
        <Action
          quiet
          label="Keep today's chats and stop adding new ones"
          disabled={props.busy}
          onPress={() => props.onChange(stop)}
        />
      )}
      <Status text={props.status} />
    </>
  );
}

const styles = StyleSheet.create({
  section: { marginTop: 20, fontSize: 17, fontWeight: "600", color: "#101820" },
  detail: { marginTop: 8, color: "#35454f", fontSize: 15 },
});
