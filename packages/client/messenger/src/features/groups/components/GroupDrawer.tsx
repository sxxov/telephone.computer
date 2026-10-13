import { GlassView } from "expo-glass-effect";
import { useEffect, useState } from "react";
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native";
import type { LocalChatFilter } from "../../../data/groups";
import { usePaidAccount, usePaidGroups } from "../api";
import { useGlass } from "../hooks/useGlass";
import { chooseGroupView } from "../hooks/useGroupView";
import { useCreateFilter, useLocalFilters } from "../hooks/useLocalFilters";
import { viewName, type GroupView } from "../view";
import { LocalChoices, PaidChoices } from "./GroupChoices";

function Toggle(
  props: r<{ open: boolean; label: string; onPress: () => void }>,
) {
  const glass = useGlass();
  return (
    <View style={styles.surface}>
      {glass && (
        <GlassView
          accessible={false}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          pointerEvents="none"
          glassEffectStyle="regular"
          style={styles.glass}
        />
      )}
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: props.open }}
        onPress={props.onPress}
        style={[styles.toggle, glass && styles.toggleGlass]}
      >
        <Text style={styles.toggleText}>
          {props.open ? "Close groups" : `Groups · ${props.label}`}
        </Text>
      </Pressable>
    </View>
  );
}

/** Makes a local filter and shows it (C29: it never leaves this phone). */
function NewFilter(props: r<{ disabled: boolean }>) {
  const [name, setName] = useState("");
  const create = useCreateFilter();
  const submit = () => {
    if (name.trim() === "" || create.isPending) return;
    create.mutate(name, {
      onSuccess: (filterId: string) => {
        setName("");
        chooseGroupView({ kind: "local", filterId });
      },
    });
  };
  return (
    <>
      <View style={styles.create}>
        <TextInput
          accessibilityLabel="New local filter name"
          editable={!props.disabled && !create.isPending}
          maxLength={120}
          onChangeText={setName}
          onSubmitEditing={submit}
          placeholder="New filter"
          returnKeyType="done"
          style={styles.input}
          value={name}
        />
        <Pressable
          accessibilityRole="button"
          disabled={props.disabled || create.isPending || name.trim() === ""}
          onPress={submit}
          style={styles.createButton}
        >
          <Text style={styles.createText}>Create</Text>
        </Pressable>
      </View>
      {create.isError && (
        <Text style={styles.detail}>Could not create the local filter.</Text>
      )}
    </>
  );
}

// A view whose local filter was deleted falls back to All Chats.
function useExistingView(
  view: r<GroupView>,
  filters: readonly r<LocalChatFilter>[] | null,
): void {
  const missing =
    view.kind === "local" &&
    filters !== null &&
    !filters.some((filter: r<LocalChatFilter>) => filter.id === view.filterId);
  useEffect(() => {
    if (missing) chooseGroupView({ kind: "all" });
  }, [missing]);
}

/** Switches the chat list between All Chats, local filters and paid groups. */
export function GroupDrawer({ view }: r<{ view: GroupView }>) {
  const [open, setOpen] = useState(false);
  const { height } = useWindowDimensions();
  const paid = usePaidAccount();
  const groups = usePaidGroups(paid);
  const local = useLocalFilters();
  useExistingView(view, local.filters);
  const close = () => setOpen(false);
  return (
    <>
      <Toggle
        open={open}
        label={viewName(view, local.filters, groups.items)}
        onPress={() => setOpen((value: boolean) => !value)}
      />
      {open && (
        <View accessibilityLabel="Chat groups" style={styles.drawer}>
          <ScrollView
            nestedScrollEnabled
            style={{ maxHeight: Math.max(96, height * 0.3) }}
          >
            <PaidChoices
              paid={paid}
              groups={groups}
              view={view}
              onChosen={close}
            />
            <LocalChoices
              filters={local.filters}
              failed={local.failed}
              view={view}
              onChosen={close}
            />
          </ScrollView>
          {groups.hasMore && (
            <Pressable
              accessibilityRole="button"
              disabled={groups.loadingMore}
              onPress={groups.loadMore}
              style={styles.more}
            >
              <Text style={styles.moreText}>More paid groups</Text>
            </Pressable>
          )}
          <NewFilter disabled={local.failed || local.filters === null} />
        </View>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  surface: { marginTop: 12, borderRadius: 12, overflow: "hidden" },
  glass: { ...StyleSheet.absoluteFill, borderRadius: 12 },
  toggle: {
    minHeight: 48,
    justifyContent: "center",
    paddingHorizontal: 12,
    borderRadius: 12,
    backgroundColor: "#f1f4f6",
  },
  toggleGlass: { backgroundColor: "transparent" },
  toggleText: { fontSize: 16, color: "#101820" },
  drawer: {
    marginTop: 8,
    padding: 12,
    borderRadius: 14,
    backgroundColor: "#f1f4f6",
  },
  more: { alignSelf: "flex-start", minHeight: 44, justifyContent: "center" },
  moreText: { color: "#204d75", fontSize: 15, fontWeight: "600" },
  create: { flexDirection: "row", alignItems: "center", gap: 8, marginTop: 8 },
  input: {
    flex: 1,
    minHeight: 44,
    borderWidth: 1,
    borderColor: "#70818b",
    borderRadius: 8,
    paddingHorizontal: 10,
    fontSize: 16,
  },
  createButton: {
    minHeight: 44,
    justifyContent: "center",
    paddingHorizontal: 12,
    borderRadius: 8,
    backgroundColor: "#101820",
  },
  createText: { color: "#ffffff", fontSize: 15 },
  detail: { marginTop: 6, color: "#9a2020", fontSize: 15 },
});
