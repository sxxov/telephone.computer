import { useState } from "react";
import {
  FlowPage,
  FormRow,
  FormScreen,
  FormSection,
  ListScreen,
  Row,
  ScreenHeader,
  SelectionBar,
  SheetScreen,
  Text,
  type FlowPageProps,
  type FormScreenProps,
  type ListScreenProps,
  type ScreenHeaderProps,
  type SelectionBarProps,
  type SheetScreenProps,
} from "../../index";
import { NOTHING, Variant, Variants } from "../Demo";

function useHeader(): ScreenHeaderProps {
  const [query, setQuery] = useState("");
  const [space, setSpace] = useState("all");
  return {
    title: "Chats",
    search: { value: query, onChange: setQuery, placeholder: "Search" },
    filters: {
      items: [
        { key: "all", label: "All" },
        { key: "work", label: "Work", icon: "work" },
        { key: "family", label: "Family", icon: "home" },
      ],
      selected: space,
      onChange: setSpace,
      add: { label: "New Space", onPress: NOTHING },
      accessibilityLabel: "Spaces",
    },
  };
}

export function ScreenHeaderPage() {
  const header = useHeader();
  return (
    <Variants>
      <Variant name="Large title, search and pills">
        <ScreenHeader {...header} />
      </Variant>
      <Variant name="Inline title">
        <ScreenHeader title="Message info" display="inline" />
      </Variant>
    </Variants>
  );
}

type Chat = { id: string; title: string; preview: string };

const CHATS: readonly Chat[] = Array.from({ length: 12 }, (_, index) => ({
  id: String(index),
  title: `Chat ${String(index + 1)}`,
  preview: "See you at 8",
}));

export function ListScreenPage() {
  const header = useHeader();
  const list: ListScreenProps<Chat> = {
    header,
    items: CHATS,
    keyOf: (chat) => chat.id,
    renderItem: (chat) => (
      <Row
        density="chat"
        title={chat.title}
        subtitle={chat.preview}
        leading={{ kind: "avatar", name: chat.title }}
        meta={{ time: "09:41" }}
        onPress={NOTHING}
      />
    ),
    status: { state: "loading", label: "Reading chats…" },
  };
  return <ListScreen {...list} />;
}

export function FormScreenPage() {
  const form: Omit<FormScreenProps, "children"> = {
    header: { title: "Settings" },
    action: { primary: { label: "Save", onPress: NOTHING } },
  };
  return (
    <FormScreen {...form}>
      <FormSection title="Account">
        <FormRow
          title="Aisha Rahman"
          subtitle="aisha@example.com"
          trailing={{ kind: "chevron" }}
          onPress={NOTHING}
        />
      </FormSection>
    </FormScreen>
  );
}

export function FlowPagePage() {
  const page: Omit<FlowPageProps, "children"> = {
    title: "Link your chats",
    subtitle: "Pick the apps whose chats you want here.",
    step: { step: 1, count: 3 },
    action: {
      primary: { label: "Continue", onPress: NOTHING },
      secondary: { label: "Not now", emphasis: "tertiary", onPress: NOTHING },
    },
  };
  return (
    <FlowPage {...page}>
      <Text textStyle="body">The step's content.</Text>
    </FlowPage>
  );
}

export function SheetScreenPage() {
  const sheet: Omit<SheetScreenProps, "children"> = {
    title: "Sources",
    action: { primary: { label: "Done", onPress: NOTHING } },
  };
  return (
    <SheetScreen {...sheet}>
      <Text textStyle="body">The sheet's content.</Text>
    </SheetScreen>
  );
}

const BAR: SelectionBarProps = {
  title: "2 selected",
  actions: [
    {
      key: "forward",
      label: "Forward",
      icon: "forwardMessage",
      onPress: NOTHING,
    },
    { key: "copy", label: "Copy", icon: "copy", onPress: NOTHING },
    {
      key: "delete",
      label: "Delete",
      icon: "trash",
      tone: "destructive",
      onPress: NOTHING,
    },
  ],
  onClose: NOTHING,
};

export function SelectionBarPage() {
  return (
    <Variants>
      <Variant name="Three actions">
        <SelectionBar {...BAR} />
      </Variant>
    </Variants>
  );
}
