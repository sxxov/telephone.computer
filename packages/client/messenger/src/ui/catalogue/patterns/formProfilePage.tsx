import { useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import {
  FormProfileSkeleton,
  FormRow,
  FormScreen,
  PagedSection,
  type PagedSectionProps,
  type ProfileHeaderProps,
} from "../../index";
import { NOTHING } from "../Demo";

type Entry = { id: string; name: string; subtitle: string };

type Look = "read" | "reading" | "arrive";

/** How long the arriving look waits before the rows come, so a recording shows the placeholder, then the swap. */
const ARRIVES_AFTER_MS = 2500;

/** The first page of a group, ready or still pending. */
function readOf(
  items: readonly Entry[],
  ready: boolean,
): PagedSectionProps<Entry>["read"] {
  return {
    items: ready ? items : [],
    state: ready ? "ready" : "pending",
    failed: false,
    hasMore: false,
    loadingMore: false,
    loadMore: NOTHING,
    retry: NOTHING,
  };
}

const DEVICES: readonly Entry[] = [
  { id: "d1", name: "This phone", subtitle: "This device" },
  { id: "d2", name: "iPhone 17", subtitle: "Last active 2h ago" },
];

const SPACES: readonly Entry[] = [
  { id: "s1", name: "Family", subtitle: "Owner · 4 members" },
  { id: "s2", name: "Book club", subtitle: "Member · 12 members" },
];

const APPS: readonly Entry[] = [
  { id: "a1", name: "WhatsApp", subtitle: "+60 12-555 0100" },
  { id: "a2", name: "Telegram", subtitle: "@mei" },
];

/** The Space header the profile placeholder stands for. */
const SPACE_HEADER: ProfileHeaderProps = {
  name: "Family",
  subtitle: "4 members",
  spaceLook: { icon: "home", tone: 0 },
  actions: [
    { key: "invite", label: "Invite", icon: "invite", onPress: NOTHING },
    { key: "share", label: "Share", icon: "openInApp", onPress: NOTHING },
  ],
};

function lookOf(value: string | undefined): Look {
  return value === "reading" || value === "arrive" ? value : "read";
}

type GroupProps = { ready: boolean };

/** Devices: a tile, the device's activity and, on another phone, Revoke. */
function Devices(props: r<GroupProps>) {
  return (
    <PagedSection
      title="Devices"
      noun="devices"
      empty="No devices yet."
      read={readOf(DEVICES, props.ready)}
      skeleton={{
        leading: "tile",
        subtitle: true,
        // "This phone" never has Revoke: the first row draws none.
        trailing: [null, "button"],
        label: "Loading devices",
      }}
      row={(entry) => ({
        key: entry.id,
        title: entry.name,
        lines: 1,
        subtitle: entry.subtitle,
        leading: { kind: "tile", icon: "phone" },
        ...(entry.id === "d1"
          ? {}
          : {
              trailing: {
                kind: "button" as const,
                label: "Revoke",
                tone: "destructive" as const,
                icon: "exit" as const,
                onPress: NOTHING,
              },
            }),
      })}
    />
  );
}

/** Spaces: a tile, the role and the members, the chevron, and the row that adds one. */
function Spaces(props: r<GroupProps>) {
  return (
    <PagedSection
      title="Spaces"
      noun="Spaces"
      empty="No Spaces yet."
      read={readOf(SPACES, props.ready)}
      skeleton={{
        leading: "tile",
        subtitle: true,
        trailing: "chevron",
        label: "Loading Spaces",
      }}
      row={(entry) => ({
        key: entry.id,
        title: entry.name,
        subtitle: entry.subtitle,
        leading: { kind: "tile", icon: "space" },
        trailing: { kind: "chevron" },
        onPress: NOTHING,
      })}
      after={
        <FormRow
          title="New Space"
          leading={{ kind: "tile", icon: "add", tone: "accent" }}
          onPress={NOTHING}
        />
      }
    />
  );
}

/** Chat apps: a logo, the account, and "Linked". */
function Apps(props: r<GroupProps>) {
  return (
    <PagedSection
      title="Chat apps"
      noun="apps"
      empty="No chat apps linked yet."
      read={readOf(APPS, props.ready)}
      skeleton={{
        leading: "tile",
        subtitle: true,
        trailing: "value",
        label: "Loading chat apps",
      }}
      row={(entry) => ({
        key: entry.id,
        title: entry.name,
        subtitle: entry.subtitle,
        leading: { kind: "logo", network: "whatsapp" },
        trailing: { kind: "value", value: "Linked" },
        onPress: NOTHING,
      })}
    />
  );
}

/**
 * The Space header's placeholder over the paged section's placeholder rows
 * (OWN-6, T13), beside what replaces them, in a native form: three groups
 * (devices with a button, Spaces with a chevron, chat apps with a value), each
 * a `PagedSection` with its `skeleton`. `?state=reading` holds them reading,
 * `?state=arrive` reads for a moment and then arrives (a recording shows that
 * nothing moves), and the default is the groups read.
 */
export function FormProfileSkeletonPage() {
  const look = lookOf(useLocalSearchParams<{ state?: string }>().state);
  const [arrived, setArrived] = useState(look === "read");
  useEffect(() => {
    if (look !== "arrive") return undefined;
    const timer = setTimeout(() => setArrived(true), ARRIVES_AFTER_MS);
    return () => clearTimeout(timer);
  }, [look]);
  const ready = look === "read" || (look === "arrive" && arrived);
  return (
    <FormScreen {...(ready ? { profile: SPACE_HEADER } : {})}>
      {ready ? null : <FormProfileSkeleton actions={2} space />}
      <Devices ready={ready} />
      <Spaces ready={ready} />
      <Apps ready={ready} />
    </FormScreen>
  );
}
