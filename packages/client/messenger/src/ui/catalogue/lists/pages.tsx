import { useState } from "react";
import {
  EmptyState,
  FormRow,
  FormScreen,
  FormSection,
  LetterIndex,
  ListSection,
  ListStatus,
  PagedSection,
  Row,
  SelectionMark,
  type EmptyStateProps,
  type FormRowProps,
  type FormSectionProps,
  type LetterIndexProps,
  type ListSectionProps,
  type ListStatusProps,
  type PagedSectionProps,
  type RowContent,
  type RowProps,
  type SelectionMarkProps,
} from "../../index";
import { Cluster, NOTHING, Variant, Variants } from "../Demo";

/** The content both renderers share, shown on each. */
const CONTENTS: readonly (RowContent & { name: string })[] = [
  { name: "Title", title: "Notifications" },
  {
    name: "Subtitle and chevron",
    title: "Account",
    subtitle: "aisha@example.com",
    trailing: { kind: "chevron" },
  },
  {
    name: "Icon and value",
    title: "Storage",
    leading: { kind: "icon", icon: "document" },
    trailing: { kind: "value", value: "1.2 GB" },
  },
  {
    name: "Tile and badge",
    title: "Requests",
    leading: { kind: "tile", icon: "invite", tone: "accent" },
    trailing: { kind: "badge", count: 3 },
  },
  {
    name: "Avatar and button",
    title: "Ben",
    leading: { kind: "avatar", name: "Ben", badge: "whatsapp" },
    trailing: {
      kind: "button",
      label: "Remove",
      tone: "destructive",
      onPress: NOTHING,
    },
  },
  {
    name: "Logo",
    title: "Instagram",
    subtitle: "Linked",
    leading: { kind: "logo", network: "instagram" },
  },
  {
    name: "Single choice",
    title: "Newest first",
    selection: { kind: "single", selected: true },
  },
  {
    name: "Multiple choice",
    title: "Family",
    selection: { kind: "multi", selected: false },
  },
  { name: "Destructive", title: "Delete account", tone: "destructive" },
];

const ROWS: readonly (RowProps & { name: string })[] = [
  {
    name: "Chat density, meta",
    density: "chat",
    title: "Family",
    subtitle: "Aisha: see you at 8, and bring the cake",
    lines: 2,
    leading: { kind: "avatar", name: "Family", badge: "whatsapp" },
    meta: { time: "09:41", badge: 2 },
    onPress: NOTHING,
  },
  {
    name: "Contact density, multiple choice",
    density: "contact",
    title: "Ben",
    subtitle: "Instagram",
    leading: { kind: "avatar", name: "Ben", badge: "instagram" },
    selection: { kind: "multi", selected: true },
    onPress: NOTHING,
  },
  ...CONTENTS.flatMap(({ trailing, ...content }) =>
    trailing?.kind === "badge" || trailing?.kind === "switch"
      ? []
      : [
          {
            ...content,
            ...(trailing === undefined ? {} : { trailing }),
            density: "setting" as const,
            onPress: NOTHING,
          },
        ],
  ),
];

export function RowPage() {
  return (
    <Variants>
      {ROWS.map(({ name, ...row }) => (
        <Variant key={name} name={name}>
          <Row {...row} />
        </Variant>
      ))}
    </Variants>
  );
}

export function FormRowPage() {
  const [on, setOn] = useState(true);
  const rows: readonly (FormRowProps & { name: string })[] = [
    ...CONTENTS,
    {
      name: "Switch",
      title: "Notifications",
      subtitle: "New messages",
      trailing: { kind: "switch", value: on, onChange: setOn },
    },
    { name: "Busy", title: "Exporting", busy: true },
    { name: "Disabled", title: "Sign out", disabled: true, onPress: NOTHING },
  ];
  return (
    <FormScreen>
      <FormSection title="Every slot">
        {rows.map(({ name, ...row }) => (
          <FormRow key={name} {...row} />
        ))}
      </FormSection>
    </FormScreen>
  );
}

const SECTION: Omit<FormSectionProps, "children"> = {
  title: "Devices",
  footer: "Signed in with your account.",
};

export function FormSectionPage() {
  return (
    <FormScreen>
      <FormSection {...SECTION}>
        <FormRow title="iPhone 17" subtitle="This phone" />
        <FormRow
          title="Pixel 8"
          trailing={{
            kind: "button",
            label: "Revoke",
            tone: "destructive",
            onPress: NOTHING,
          }}
        />
      </FormSection>
      <FormSection>
        <FormRow title="A group with no title" />
      </FormSection>
    </FormScreen>
  );
}

const LIST_SECTION: Omit<ListSectionProps, "children"> = {
  title: "Recent",
  footer: "Chats from the last week.",
};

export function ListSectionPage() {
  return (
    <Variants>
      <ListSection {...LIST_SECTION}>
        <Row
          density="contact"
          title="Aisha"
          leading={{ kind: "avatar", name: "Aisha" }}
          onPress={NOTHING}
        />
        <Row
          density="contact"
          title="Ben"
          leading={{ kind: "avatar", name: "Ben" }}
          onPress={NOTHING}
        />
      </ListSection>
    </Variants>
  );
}

const MARKS: readonly (SelectionMarkProps & { name: string })[] = [
  { name: "Single, chosen", kind: "single", selected: true },
  { name: "Single", kind: "single", selected: false },
  { name: "Multiple, chosen", kind: "multi", selected: true },
  { name: "Multiple", kind: "multi", selected: false },
  { name: "Disabled", kind: "multi", selected: true, disabled: true },
];

export function SelectionMarkPage() {
  return (
    <Variants>
      <Cluster>
        {MARKS.map(({ name, ...mark }) => (
          <Variant key={name} name={name}>
            <SelectionMark {...mark} />
          </Variant>
        ))}
      </Cluster>
    </Variants>
  );
}

type Member = { id: string; name: string };

const MEMBERS: readonly Member[] = [
  { id: "a", name: "Aisha" },
  { id: "b", name: "Ben" },
];

const READS: Readonly<Record<string, PagedSectionProps<Member>["read"]>> = {
  "Rows and more": {
    items: MEMBERS,
    state: "ready",
    hasMore: true,
    loadingMore: false,
    loadMore: NOTHING,
    retry: NOTHING,
  },
  Reading: {
    items: [],
    state: "pending",
    hasMore: false,
    loadingMore: false,
    loadMore: NOTHING,
    retry: NOTHING,
  },
  Failed: {
    items: [],
    state: "failed",
    hasMore: false,
    loadingMore: false,
    loadMore: NOTHING,
    retry: NOTHING,
  },
  Empty: {
    items: [],
    state: "empty",
    hasMore: false,
    loadingMore: false,
    loadMore: NOTHING,
    retry: NOTHING,
  },
};

export function PagedSectionPage() {
  return (
    <FormScreen>
      {Object.entries(READS).map(([name, read]) => (
        <PagedSection
          key={name}
          title={name}
          read={read}
          row={(member) => ({
            key: member.id,
            title: member.name,
            leading: { kind: "avatar", name: member.name },
          })}
          noun="members"
          empty="No members yet"
        />
      ))}
    </FormScreen>
  );
}

const STATUSES: readonly (ListStatusProps & { name: string })[] = [
  { name: "Loading", state: "loading", label: "Reading chats…" },
  {
    name: "Failed",
    state: "failed",
    label: "Couldn't read chats",
    onRetry: NOTHING,
  },
  { name: "Empty", state: "empty", label: "No more chats" },
];

export function ListStatusPage() {
  return (
    <Variants>
      {STATUSES.map(({ name, ...status }) => (
        <Variant key={name} name={name}>
          <ListStatus {...status} />
        </Variant>
      ))}
    </Variants>
  );
}

const EMPTIES: readonly (EmptyStateProps & { name: string })[] = [
  {
    name: "Empty, with an action",
    icon: "chats",
    title: "No chats yet",
    body: "Link an app to see your chats here.",
    action: { label: "Link an app", onPress: NOTHING },
  },
  { name: "Loading", state: "loading", title: "Reading your chats" },
  {
    name: "Failed",
    state: "failed",
    icon: "warning",
    title: "Couldn't read your chats",
    action: { label: "Try again", onPress: NOTHING },
  },
];

export function EmptyStatePage() {
  return (
    <Variants>
      {EMPTIES.map(({ name, ...empty }) => (
        <Variant key={name} name={name}>
          <EmptyState {...empty} />
        </Variant>
      ))}
    </Variants>
  );
}

const LETTERS: LetterIndexProps["letters"] = [
  "A",
  "B",
  "C",
  "D",
  "E",
  "F",
  "#",
];

export function LetterIndexPage() {
  return (
    <Variants>
      <LetterIndex letters={LETTERS} onChange={NOTHING} />
    </Variants>
  );
}
