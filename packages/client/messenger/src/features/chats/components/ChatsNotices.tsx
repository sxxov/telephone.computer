import type { SourceNetwork } from "@common/contracts/source";
import { Callout, Stack } from "../../../ui";
import type { AccountNotice } from "../../connections/account-status";
import { networkLabel, TRY_AGAIN } from "../../../lib";

export type ChatsNoticesProps = {
  /** A draft could not be written to this phone. */
  draftsFailed: boolean;
  /** What the sources hold back or ask of an account (M12), most urgent first. */
  accountNotices: readonly AccountNotice[];
  /** What the connections are doing, when it is worth saying; "" otherwise. */
  status: string;
  /** Networks whose chats could not be read. */
  failed: readonly SourceNetwork[];
  onRetry: () => void;
  /** More accounts exist than are loaded: the status offers the way to link them. */
  offerLink: boolean;
  onLink: () => void;
};

/** What the person can do about the status line: link the accounts it mentions. */
const LINK = "Link a chat app";

/**
 * What needs saying above the chats, as callouts (§0 R-10), and nothing when
 * all is well: a source that holds an account back (a ban as a loss) or asks
 * something of it, a draft that could not be saved, a network that did not
 * read (with Try again), and what the connections are doing, with the way to
 * link more accounts. They scroll with the chats.
 */
export function ChatsNotices(props: r<ChatsNoticesProps>) {
  const quiet =
    props.accountNotices.length === 0 &&
    !props.draftsFailed &&
    props.status === "" &&
    props.failed.length === 0;
  if (quiet) return null;
  return (
    <Stack gap="item" padding={{ horizontal: "screenMargin", bottom: "item" }}>
      {props.accountNotices.map((notice: r<AccountNotice>) => (
        <Callout
          key={notice.text}
          tone={notice.tone === "blocked" ? "destructive" : "warning"}
          body={notice.text}
        />
      ))}
      {props.draftsFailed ? (
        <Callout
          tone="destructive"
          body="Drafts could not be saved on this device."
        />
      ) : null}
      {props.failed.length > 0 ? (
        <Callout
          tone="destructive"
          body={`${props.failed.map(networkLabel).join(", ")} chats could not be read.`}
          action={{ label: TRY_AGAIN, onPress: props.onRetry }}
        />
      ) : null}
      {props.status === "" ? null : (
        <Callout
          body={props.status}
          {...(props.offerLink
            ? { action: { label: LINK, onPress: props.onLink } }
            : {})}
        />
      )}
    </Stack>
  );
}
