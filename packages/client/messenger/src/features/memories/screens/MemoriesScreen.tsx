import { MEMORY_SEARCH_QUERY_MAX_LENGTH } from "@common/contracts/limits";
import { ChatKey } from "@common/contracts/primitives";
import { Stack, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { FormScreen, Status } from "../../account/components/Form";
import { usePaidAccount, type ReadyAccount } from "../../groups/api";
import { accountText } from "../../groups/text";
import { useMemorySearch, useOwnerMemories } from "../api";
import { MemoryList } from "../components/MemoryList";
import { MemoryRowView } from "../components/MemoryRowView";

type RouteParams = { chatKey?: string | string[] };

/** Search results: the chat's active memories that match, best first. */
function SearchResults(
  props: r<{ account: ReadyAccount; chatKey: string; text: string }>,
) {
  const search = useMemorySearch(props.account, props.chatKey, props.text);
  if (search.failed)
    return (
      <Pressable accessibilityRole="button" onPress={search.retry}>
        <Text style={styles.detail}>Search failed. Try again</Text>
      </Pressable>
    );
  if (search.rows === null)
    return <Text style={styles.detail}>Searching…</Text>;
  if (search.rows.length === 0)
    return <Text style={styles.detail}>No memories match.</Text>;
  return (
    <View>
      {search.rows.map((memory) => (
        <MemoryRowView
          key={memory.id}
          memory={{ ...memory, replacements: [] }}
          onShow={() => undefined}
        />
      ))}
    </View>
  );
}

function ChatMemories(props: r<{ account: ReadyAccount; chatKey: string }>) {
  const memories = useOwnerMemories(props.account, props.chatKey);
  const [draft, setDraft] = useState("");
  // A search runs when it is submitted, not on every keystroke.
  const [text, setText] = useState("");
  const header = (
    <View>
      <TextInput
        accessibilityLabel="Search this chat's memories"
        autoCorrect={false}
        clearButtonMode="while-editing"
        maxLength={MEMORY_SEARCH_QUERY_MAX_LENGTH}
        onChangeText={(value: string) => {
          setDraft(value);
          if (value.trim() === "") setText("");
        }}
        onSubmitEditing={() => setText(draft.trim())}
        placeholder="Search memories"
        returnKeyType="search"
        style={styles.input}
        value={draft}
      />
      {text !== "" && (
        <SearchResults
          account={props.account}
          chatKey={props.chatKey}
          text={text}
        />
      )}
      <Text style={styles.section}>
        {text === "" ? "Memories, newest first" : "All memories"}
      </Text>
    </View>
  );
  return (
    <MemoryList
      memories={memories}
      empty="No memories from this chat yet."
      header={header}
    />
  );
}

/** A memories screen that cannot show memories, and why. */
export function MemoriesStatus(props: r<{ text: string }>) {
  return (
    <FormScreen title="Memories">
      <Stack.Screen options={{ title: "Memories" }} />
      <Status text={props.text} />
    </FormScreen>
  );
}

/** The signed-in owner's memories of one chat, with their history and search (P3-05). */
export function MemoriesScreen() {
  const params = useLocalSearchParams<RouteParams>();
  const paid = usePaidAccount();
  if (!ChatKey.allows(params.chatKey))
    return <MemoriesStatus text="Open memories from a chat." />;
  if (paid.kind !== "ready")
    return <MemoriesStatus text={accountText(paid.kind)} />;
  return (
    <SafeAreaView edges={["bottom"]} style={styles.root}>
      <Stack.Screen options={{ title: "Memories" }} />
      <ChatMemories account={paid.account} chatKey={params.chatKey} />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, paddingHorizontal: 20, backgroundColor: "#ffffff" },
  input: {
    minHeight: 44,
    marginTop: 12,
    paddingHorizontal: 12,
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: "#8a979f",
    color: "#101820",
    fontSize: 17,
  },
  section: { marginTop: 20, fontSize: 17, fontWeight: "600", color: "#101820" },
  detail: { marginTop: 12, color: "#35454f", fontSize: 15 },
});
