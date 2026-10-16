import type { SourceNetwork } from "@common/contracts/source";
import { ConfirmDialog } from "../../../../ui/components/ConfirmDialog";
import { IconTile } from "../../../../ui/components/IconTile";
import { ListGroup } from "../../../../ui/components/ListGroup";
import { ListRow } from "../../../../ui/components/ListRow";
import { SectionHeader } from "../../../../ui/components/SectionHeader";
import { NETWORKS } from "../../../../ui/networks";
import { unlinkMessage } from "../../settings-text";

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
  /** The app the unlink confirmation is about, or null while none is asked. */
  asking: string | null;
  unlinking: boolean;
  onConfirmUnlink: () => void;
  onCancel: () => void;
};

/**
 * The chat apps linked on this phone, each "Linked" until the person unlinks
 * it behind a confirmation, and the row that links another (the first-run
 * link step).
 */
export function ChatAppsGroup(props: r<ChatAppsViewProps>) {
  return (
    <>
      <SectionHeader title="Chat apps" />
      <ListGroup inset="icon" footer={props.caption}>
        {props.apps.map((app: r<LinkedAppView>) => (
          <ListRow
            key={app.key}
            title={app.name}
            {...(app.detail === null ? {} : { subtitle: app.detail })}
            value={stateText(app.notice)}
            chevron
            leading={
              <IconTile
                icon={NETWORKS[app.network].icon}
                tone={{ network: app.network }}
              />
            }
            accessibilityHint={`Asks before unlinking ${app.name}`}
            onPress={app.onAsk}
          />
        ))}
        {props.more !== null && (
          <ListRow
            tinted
            title={props.more.loading ? "Reading apps…" : "Show more apps"}
            disabled={props.more.loading}
            leading={<IconTile icon="more" tone="tint" />}
            onPress={props.more.onLoad}
          />
        )}
        <ListRow
          tinted
          title="Link a chat app"
          chevron
          leading={<IconTile icon="add" tone="tint" />}
          onPress={props.onLink}
        />
      </ListGroup>
      <ConfirmDialog
        visible={props.asking !== null}
        title={`Unlink ${props.asking ?? ""}?`}
        message={unlinkMessage(props.asking ?? "")}
        actions={[
          {
            label: "Unlink",
            tone: "destructive",
            disabled: props.unlinking,
            onPress: props.onConfirmUnlink,
          },
        ]}
        onCancel={props.onCancel}
      />
    </>
  );
}
