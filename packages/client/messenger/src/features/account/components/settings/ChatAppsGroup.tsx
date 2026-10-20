import type { SourceNetwork } from "@common/contracts/source";
import { IconTile } from "../../../../ui/components/IconTile";
import { FormRow } from "../../../../ui/form/FormRow";
import { FormSection } from "../../../../ui/form/FormSection";
import { reading, showMore } from "../../../../lib/copy";

/** One linked app, and what asking to unlink it does. */
export type LinkedAppView = {
  key: string;
  network: SourceNetwork;
  /** "WhatsApp". */
  name: string;
  /** Which account it is, under the name: a number, a handle or a name; null until known. */
  detail: string | null;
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
  apps: readonly LinkedAppView[];
  /** The lines under the apps: what each held-back account says, then the count or what an unlink did. */
  caption: string;
  onLink: () => void;
  /** A network with more accounts to read, or null. */
  more: { loading: boolean; onLoad: () => void } | null;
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

/**
 * The chat apps linked on this phone, each with its logo and "Linked" until
 * the person unlinks it (a tap, or on iOS a swipe, which ask first), and the
 * row that links another (the first-run link step).
 */
export function ChatAppsGroup(props: r<ChatAppsViewProps>) {
  return (
    <FormSection title="Chat apps" footer={props.caption}>
      {props.apps.map((app: r<LinkedAppView>) => (
        <FormRow
          key={app.key}
          title={app.name}
          {...(app.detail === null ? {} : { subtitle: app.detail })}
          value={stateText(app.notice)}
          // The app's real logo at a tile's size (the kit draws a network's tile as its logo, C137).
          leading={<IconTile tone={{ network: app.network }} />}
          disabled={props.unlinking}
          swipe={[{ label: "Unlink", destructive: true, onPress: app.onAsk }]}
          accessibilityLabel={appLabel(app)}
          onPress={app.onAsk}
        />
      ))}
      {props.more !== null && (
        <FormRow
          tone="tint"
          title={props.more.loading ? reading("apps") : showMore("apps")}
          busy={props.more.loading}
          disabled={props.more.loading}
          leading={<IconTile icon="more" tone="tint" />}
          onPress={props.more.onLoad}
        />
      )}
      <FormRow
        tone="tint"
        title="Link a chat app"
        chevron
        leading={<IconTile icon="add" tone="tint" />}
        onPress={props.onLink}
      />
    </FormSection>
  );
}
