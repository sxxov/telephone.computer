import { Column, DockedSearchBar, Icon, Row } from "@expo/ui/jetpack-compose";
import { height } from "@expo/ui/jetpack-compose/modifiers";
import { Redirect, Stack, useLocalSearchParams } from "expo-router";
import { Platform, ScrollView, Text, View } from "react-native";
import {
  ButtonView,
  IconButtonView,
  MenuButtonView,
  SearchFieldView,
  type ExpressiveSize,
  type NativeMenuItem,
} from "../modules/material-expressive";
import {
  ContextPreviewView,
  type ContextAction,
} from "../modules/context-preview";
import { NativeHost } from "../src/ui/components/NativeHost";
import type { IconName } from "../src/ui/icons";
import { useBar } from "../src/ui/shell/ShellStack";
import { useNativeSymbol } from "../src/ui/symbols";
import { useTheme } from "../src/ui/theme/useTheme";

// A developer's page for the native pieces UL-07 added (sized Expressive
// buttons and icon buttons, the menu's items, the 48 dp search field), one
// part per link (`native-lab?part=menu`), and on iOS the system header, the
// stacked search and the long-press menu without a shadow (UL-07b);
// development builds only. The UI library's catalogue pages replace it.

const SIZES: readonly ExpressiveSize[] = ["xsmall", "small", "medium"];
const ignore = () => undefined;

/** The file a Material Symbol was drawn to, for the module's icon props ("" until drawn). */
function useIcon(name: IconName): string {
  const source = useNativeSymbol(name, 24, "foreground").android;
  return source !== null && typeof source === "object" && "uri" in source
    ? (source.uri ?? "")
    : "";
}

function Label(props: r<{ text: string }>) {
  const { tokens } = useTheme();
  return (
    <Text style={{ color: tokens.mutedForeground, marginTop: 16 }}>
      {props.text}
    </Text>
  );
}

function Buttons() {
  const { tokens } = useTheme();
  const add = useIcon("add");
  const trash = useIcon("trash");
  const variants = ["filled", "tonal", "outlined", "text"] as const;
  return (
    <NativeHost matchContents={{ vertical: true }}>
      <Column verticalArrangement={{ spacedBy: 4 }}>
        {variants.map((variant) => (
          <Row key={variant} horizontalArrangement={{ spacedBy: 8 }}>
            {SIZES.map((size) => (
              <ButtonView
                key={size}
                label={size === "medium" ? "Medium" : "Label"}
                variant={variant}
                size={size}
                {...(size === "small" ? { icon: add } : {})}
                onButtonPress={ignore}
              />
            ))}
          </Row>
        ))}
        <Row horizontalArrangement={{ spacedBy: 8 }}>
          <ButtonView
            label="Delete"
            variant="filled"
            size="small"
            icon={trash}
            containerColor={tokens.destructive}
            contentColor={tokens.background}
            onButtonPress={ignore}
          />
          <ButtonView
            label="Delete"
            variant="outlined"
            size="small"
            contentColor={tokens.destructive}
            borderColor={tokens.destructive}
            onButtonPress={ignore}
          />
          <ButtonView
            label="Square"
            variant="tonal"
            size="small"
            shape="square"
            onButtonPress={ignore}
          />
        </Row>
        <Row>
          <ButtonView
            label="Disabled"
            variant="filled"
            size="small"
            disabled
            onButtonPress={ignore}
          />
        </Row>
      </Column>
    </NativeHost>
  );
}

function IconButtons() {
  const more = useIcon("more");
  const variants = ["standard", "filled", "tonal", "outlined"] as const;
  return (
    <NativeHost matchContents={{ vertical: true }}>
      <Column>
        {variants.map((variant) => (
          <Row key={variant} horizontalArrangement={{ spacedBy: 8 }}>
            {SIZES.map((size) => (
              <IconButtonView
                key={size}
                icon={more}
                description={`${variant} ${size}`}
                variant={variant}
                size={size}
                onButtonPress={ignore}
              />
            ))}
            <IconButtonView
              icon={more}
              description={`${variant} square`}
              variant={variant}
              size="small"
              shape="square"
              width="wide"
              onButtonPress={ignore}
            />
          </Row>
        ))}
      </Column>
    </NativeHost>
  );
}

function Menu() {
  const { tokens } = useTheme();
  const kebab = useNativeSymbol("kebab", 24, "foreground").android;
  const [reply, copy, share, trash, check] = [
    useIcon("reply"),
    useIcon("copy"),
    useIcon("share"),
    useIcon("trash"),
    useIcon("check"),
  ];
  const items: NativeMenuItem[] = [
    { key: "reply", label: "Reply", icon: reply, group: "act" },
    { key: "copy", label: "Copy", icon: copy, group: "act" },
    { key: "share", label: "Share", icon: share, group: "act" },
    { key: "newest", label: "Newest first", checked: true, group: "sort" },
    { key: "oldest", label: "Oldest first", checked: false, group: "sort" },
    { key: "delete", label: "Delete", icon: trash, destructive: true },
  ];
  if (kebab === null) return null;
  return (
    <NativeHost size={{ width: 48, height: 48 }}>
      <MenuButtonView
        items={items}
        description="More actions"
        containerColor={tokens.popover}
        contentColor={tokens.foreground}
        destructiveColor={tokens.destructive}
        checkIcon={check}
        onItemChosen={ignore}
      >
        <Icon source={kebab} size={24} />
      </MenuButtonView>
    </NativeHost>
  );
}

function Search() {
  const search = useIcon("search");
  const clear = useIcon("close");
  const field = (value: string) => (
    <NativeHost matchContents={{ vertical: true }}>
      <SearchFieldView
        value={value}
        placeholder="Search chats"
        searchIcon={search}
        clearIcon={clear}
        clearDescription="Clear"
        onQueryChange={ignore}
      />
    </NativeHost>
  );
  return (
    <>
      {field("")}
      <Label text="With text" />
      {field("Lunch")}
      <Label text="@expo/ui DockedSearchBar with height(48)" />
      <NativeHost matchContents={{ vertical: true }}>
        <DockedSearchBar modifiers={[height(48)]}>
          <DockedSearchBar.Placeholder>
            <Text>Search chats</Text>
          </DockedSearchBar.Placeholder>
        </DockedSearchBar>
      </NativeHost>
    </>
  );
}

const ANDROID_PARTS = {
  buttons: Buttons,
  "icon-buttons": IconButtons,
  menu: Menu,
  search: Search,
};

function AndroidLab(props: r<{ part: string }>) {
  const { tokens } = useTheme();
  const bar = useBar();
  const parts = Object.entries(ANDROID_PARTS).filter(
    ([name]) => props.part === "" || props.part === name,
  );
  return (
    <ScrollView
      style={{ backgroundColor: tokens.background }}
      contentContainerStyle={{ padding: 16 }}
    >
      <Stack.Screen options={{ title: "Native Lab", ...bar.standard }} />
      {parts.map(([name, Part]) => (
        <View key={name}>
          <Label text={name} />
          <Part />
        </View>
      ))}
    </ScrollView>
  );
}

const BUBBLE_ACTIONS: readonly ContextAction[] = [
  { key: "reply", title: "Reply", systemImage: "arrowshape.turn.up.left" },
  { key: "copy", title: "Copy", systemImage: "doc.on.doc" },
  { key: "delete", title: "Delete", systemImage: "trash", destructive: true },
];

/** A message bubble under the system's long-press menu, lifted without a shadow (UL-07b). */
function ContextMenu() {
  const theme = useTheme();
  const { tokens } = theme;
  return (
    <View style={{ padding: 16, alignItems: "flex-start" }}>
      <ContextPreviewView
        actions={BUBBLE_ACTIONS}
        cornerRadius={theme.radius.bubble}
        onActionChosen={ignore}
      >
        <View
          style={{
            backgroundColor: tokens.bubbleIn,
            borderRadius: theme.radius.bubble,
            paddingHorizontal: 12,
            paddingVertical: 8,
            maxWidth: 280,
          }}
        >
          <Text style={{ color: tokens.bubbleInForeground }}>
            Long-press this bubble: the lifted preview has no shadow.
          </Text>
        </View>
      </ContextPreviewView>
    </View>
  );
}

/**
 * iOS: a large-title page (`header`), with the stacked header search
 * (`search`), for measuring the system header; or a bubble under the
 * long-press menu (`context-menu`).
 */
function IosLab(props: r<{ part: string }>) {
  const { tokens } = useTheme();
  const bar = useBar();
  return (
    <>
      <Stack.Screen options={{ title: "Native Lab", ...bar.largeTitle }} />
      {props.part === "search" ? (
        <Stack.SearchBar
          placeholder="Search"
          placement="stacked"
          hideWhenScrolling={false}
        />
      ) : null}
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        style={{ backgroundColor: tokens.background }}
      >
        <View style={{ height: 8, backgroundColor: tokens.destructive }} />
        <View style={{ padding: 16 }}>
          <Label text="The red rule marks where the content starts." />
        </View>
        {props.part === "context-menu" ? <ContextMenu /> : null}
      </ScrollView>
    </>
  );
}

function Lab() {
  const { part } = useLocalSearchParams<{ part?: string }>();
  const chosen = typeof part === "string" ? part : "";
  return Platform.OS === "ios" ? (
    <IosLab part={chosen} />
  ) : (
    <AndroidLab part={chosen} />
  );
}

export default function NativeLab() {
  return __DEV__ ? <Lab /> : <Redirect href="/chats" />;
}
