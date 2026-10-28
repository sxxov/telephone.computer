import type { SourceNetwork } from "@common/contracts/source";
import {
  FormRow,
  PagedSection,
  type FormRowProps,
  type PagedSectionProps,
} from "../../../../ui";
import { useRememberedShape } from "../../../last-known";

/** One linked app, and what asking to unlink it does. */
export type LinkedAppView = {
  key: string;
  network: SourceNetwork;
  /** "WhatsApp". */
  name: string;
  /** Which account it is, under the name: a number, a handle or a name; null when the device has none. */
  detail: string | null;
  /**
   * The account's names are still being read: the row's subtitle is the kit's pending slot (a line of ink), so the row is two
   * lines tall from the first frame and the number takes its place without the rows below moving (OWN-6).
   */
  detailPending?: boolean;
  /** What the account's source holds back or asks, by how much: null when nothing (M12). */
  notice: "warning" | "blocked" | null;
  /** Asks the confirmation that unlinks the app. */
  onAsk: () => void;
};

/** The word on a linked app's row: "Linked", or what is wrong with it. */
function stateText(notice: LinkedAppView["notice"]): string {
  switch (notice) {
    case null:
      return "Linked";
    case "warning":
      return "Needs attention";
    case "blocked":
      return "Paused";
  }
}

export type ChatAppsViewProps = {
  /** The linked apps, read a page at a time (a network with more accounts reads on). */
  read: PagedSectionProps<LinkedAppView>["read"];
  /** The lines under the apps: what each held-back account says, then the count or what an unlink did. */
  caption: string;
  onLink: () => void;
  /** An unlink is running: the apps wait for it. */
  unlinking: boolean;
};

/** What a screen reader says of a linked app: the row's words, and that pressing it asks first. */
function appLabel(app: r<LinkedAppView>): string {
  const words = [app.name, app.detail, stateText(app.notice)]
    .filter((part: string | null) => part !== null)
    .join(", ");
  return `${words}. Asks before unlinking ${app.name}`;
}

/** What a linked app's row will be while the phone's accounts are read: its logo, name and account, and its state (OWN-6). */
const CHAT_APP_ROWS = {
  leading: "logo",
  subtitle: true,
  trailing: "value",
  rows: 1,
  label: "Loading chat apps",
} as const;

/** A linked app's row: its logo, name and account, its state, and a tap that asks before unlinking it. */
function appRow(
  app: r<LinkedAppView>,
  unlinking: boolean,
): FormRowProps & { key: string } {
  return {
    key: app.key,
    title: app.name,
    // The account's names are still being read: the row's subtitle is the kit's own slot, one line of ink under its shimmer.
    ...(app.detailPending === true
      ? { subtitlePending: true }
      : app.detail === null
        ? {}
        : { subtitle: app.detail }),
    leading: { kind: "logo", network: app.network },
    trailing: { kind: "value", value: stateText(app.notice) },
    disabled: unlinking,
    accessibilityLabel: appLabel(app),
    onPress: app.onAsk,
  };
}

/**
 * The chat apps linked on this phone, each with its logo and "Linked" until
 * the person unlinks it (a tap, which asks first), and the row that links
 * another (the first-run link step).
 */
export function ChatAppsGroup(props: r<ChatAppsViewProps>) {
  return (
    <PagedSection
      title="Chat apps"
      leadingColumn="glyph"
      footer={props.caption}
      noun="apps"
      empty="No chat apps linked yet."
      read={props.read}
      skeleton={useRememberedShape(
        CHAT_APP_ROWS,
        "settings.chatApps",
        props.read,
      )}
      row={(app: r<LinkedAppView>) => appRow(app, props.unlinking)}
      after={
        <FormRow
          title="Link a chat app"
          leading={{ kind: "tile", icon: "add", tone: "accent" }}
          trailing={{ kind: "chevron" }}
          onPress={props.onLink}
        />
      }
    />
  );
}
