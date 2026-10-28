import { useState } from "react";
import {
  Callout,
  EmptyState,
  FormBlock,
  FormRow,
  FormScreen,
  FormSection,
  ListStatus,
  PagedSection,
  TextField,
  type EmptyStateProps,
  type FormRowProps,
  type FormSectionProps,
  type ListStatusProps,
  type PagedSectionProps,
  type RowContent,
} from "../../index";
import { NOTHING, Variant, Variants } from "../Demo";
import { CaptionRows } from "./captionRows";

/** Every slot of the shared content, in the native renderer's groups. */
const LEADING: readonly (RowContent &
  Pick<FormRowProps, "onPress"> & { name: string })[] = [
  {
    name: "icon",
    title: "Notifications",
    leading: { kind: "icon", icon: "bell" },
    trailing: { kind: "chevron" },
    onPress: NOTHING,
  },
  {
    name: "tile",
    title: "Requests",
    leading: { kind: "tile", icon: "requests" },
    trailing: { kind: "badge", count: 3 },
    onPress: NOTHING,
  },
  // The one tile that is not grey: the row that adds something (AD2-2).
  {
    name: "tile, a row that adds",
    title: "Invite people",
    leading: { kind: "tile", icon: "invite", tone: "accent" },
    trailing: { kind: "chevron" },
    onPress: NOTHING,
  },
  {
    name: "avatar",
    title: "Ben",
    subtitle: "Member",
    leading: { kind: "avatar", name: "Ben", badge: "whatsapp" },
    trailing: {
      kind: "button",
      label: "Remove",
      tone: "destructive",
      onPress: NOTHING,
    },
  },
  // A person's name in two roles (AD5-7): the number in the title role, "~Ben" in the secondary one.
  {
    name: "name in two roles",
    title: "+1 555-010-0006 ~Ben",
    subtitle: "Member",
    leading: { kind: "avatar", name: "Ben" },
  },
  {
    name: "logo",
    title: "Instagram",
    subtitle: "Linked",
    leading: { kind: "logo", network: "instagram" },
    trailing: { kind: "value", value: "2 chats" },
  },
];

const STATES: readonly (FormRowProps & { name: string })[] = [
  { name: "busy", title: "Exporting", busy: true },
  { name: "disabled", title: "Sign out", disabled: true, onPress: NOTHING },
  {
    name: "destructive",
    title: "Delete account",
    tone: "destructive",
    onPress: NOTHING,
  },
];

const PLANS = ["Monthly", "Yearly", "Family"];

export function FormRowPage() {
  const [on, setOn] = useState(true);
  const [plan, setPlan] = useState("Yearly");
  const [picked, setPicked] = useState<readonly string[]>(["Monthly"]);
  const toggle = (name: string) =>
    setPicked((before: readonly string[]) =>
      before.includes(name)
        ? before.filter((other: string) => other !== name)
        : [...before, name],
    );
  return (
    <FormScreen>
      <FormSection title="Leading and trailing">
        {LEADING.map(({ name, ...row }) => (
          <FormRow key={name} {...row} />
        ))}
        <FormRow
          title="Notifications"
          subtitle="New messages"
          trailing={{ kind: "switch", value: on, onChange: setOn }}
        />
      </FormSection>
      <CaptionRows />
      <FormSection title="Single choice" footer="A radio on both platforms.">
        {PLANS.map((name: string) => (
          <FormRow
            key={name}
            title={name}
            selection={{ kind: "single", selected: plan === name }}
            onPress={() => setPlan(name)}
          />
        ))}
      </FormSection>
      <FormSection
        title="Multiple choice"
        footer="A round check on iOS, a checkbox on Android."
      >
        {PLANS.map((name: string) => (
          <FormRow
            key={name}
            title={name}
            selection={{ kind: "multi", selected: picked.includes(name) }}
            onPress={() => toggle(name)}
          />
        ))}
      </FormSection>
      <FormSection
        title="Progress"
        footer="A bar at the row's end: a share read, or waiting while it cannot be told."
      >
        <FormRow
          title="Reading your messages"
          subtitle="2 chats could not be read"
          leading={{ kind: "tile", icon: "memory" }}
          trailing={{ kind: "progress", value: 0.45 }}
        />
        <FormRow
          title="Looking for messages"
          leading={{ kind: "tile", icon: "memory" }}
          trailing={{ kind: "progress", value: null }}
        />
      </FormSection>
      <FormSection title="States">
        {STATES.map(({ name, ...row }) => (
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
  const [name, setName] = useState("Aisha");
  const [email, setEmail] = useState("");
  return (
    <FormScreen>
      <FormSection {...SECTION}>
        {/* The device rows Settings draws (AD2-17, AD3-2): this phone first, no model; another by its model, when it was last active, and Revoke. */}
        <FormRow title="This phone" subtitle="This device" />
        <FormRow
          title="Pixel 8"
          subtitle="Last active 12h ago"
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
      <FormSection title="With a callout">
        <FormRow title="Pixel 8" />
      </FormSection>
      <FormBlock>
        <Callout
          tone="destructive"
          body="Could not remove Pixel 8. Check your connection and try again."
        />
      </FormBlock>
      <FormBlock>
        <Callout
          icon="pause"
          title="History paused to save usage"
          body="A callout alone, with no rows: a banner between groups."
          action={{ label: "Continue", onPress: NOTHING }}
          secondaryAction={{ label: "Keep paused", onPress: NOTHING }}
        />
      </FormBlock>
      <FormSection
        title="Text fields"
        footer="No card around the fields on Android."
        fields
      >
        <TextField label="Name" value={name} onChange={setName} />
        <TextField
          label="Email"
          kind="email"
          value={email}
          onChange={setEmail}
        />
      </FormSection>
    </FormScreen>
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
    failed: false,
    hasMore: true,
    loadingMore: false,
    loadMore: NOTHING,
    retry: NOTHING,
  },
  Reading: {
    items: [],
    state: "pending",
    failed: false,
    hasMore: false,
    loadingMore: false,
    loadMore: NOTHING,
    retry: NOTHING,
  },
  Failed: {
    items: [],
    state: "failed",
    failed: true,
    hasMore: false,
    loadingMore: false,
    loadMore: NOTHING,
    retry: NOTHING,
  },
  "Reading more": {
    items: MEMBERS,
    state: "ready",
    failed: false,
    hasMore: true,
    loadingMore: true,
    loadMore: NOTHING,
    retry: NOTHING,
  },
  "A later page failed": {
    items: MEMBERS,
    state: "ready",
    failed: true,
    hasMore: true,
    loadingMore: false,
    loadMore: NOTHING,
    retry: NOTHING,
  },
  Empty: {
    items: [],
    state: "empty",
    failed: false,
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
      <PagedSection
        title="Reading, with placeholder rows (the rows' own size)"
        read={READS.Reading!}
        row={(member) => ({
          key: member.id,
          title: member.name,
          subtitle: "Member",
          leading: { kind: "avatar", name: member.name },
        })}
        noun="members"
        empty="No members yet"
        skeleton={{
          leading: "avatar",
          subtitle: true,
          label: "Loading members",
        }}
      />
      <PagedSection
        title="With a lead row and a callout"
        read={READS["Rows and more"]!}
        row={(member) => ({
          key: member.id,
          title: member.name,
          leading: { kind: "avatar", name: member.name },
        })}
        noun="members"
        empty="No members yet"
        lead={{
          title: "Invite people",
          leading: { kind: "icon", icon: "invite" },
          trailing: { kind: "chevron" },
          onPress: NOTHING,
        }}
        callout={{
          tone: "destructive",
          body: "You cannot change this member.",
        }}
      />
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
  { name: "More", state: "more", label: "More chats", onMore: NOTHING },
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
    title: "Couldn't read your chats",
    body: "Check your connection, then try again.",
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
