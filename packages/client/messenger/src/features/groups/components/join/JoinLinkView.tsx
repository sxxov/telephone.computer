import { SPACE_SERVICE_BUSY, TRY_AGAIN } from "../../../../lib/copy";
import { EmptyState, ScreenHeader, type EmptyStateProps } from "../../../../ui";
import type { JoinViewState } from "../../pending-invite";

export type JoinLinkViewProps = {
  state: JoinViewState;
  onRetry: () => void;
  onChats: () => void;
  /** Close, in the bar: leaves the page for Chats, as the link has nothing to go back to. */
  onClose: () => void;
};

type Answer = Pick<EmptyStateProps, "icon" | "title" | "body"> & {
  /** Trying again can help: the answer offers it, and says it failed. */
  retry: boolean;
};

/** Why joining did not happen, in an empty state's words. */
const ANSWERS: Record<Exclude<JoinViewState, "joining">, Answer> = {
  not_a_link: {
    icon: "link",
    title: "Not an invite link",
    body: "This is not a Space invite link.",
    retry: false,
  },
  invalid: {
    icon: "link",
    title: "This link no longer works",
    body: "Ask the person who sent it for a new one.",
    retry: false,
  },
  full: {
    icon: "people",
    title: "This Space is full",
    body: "Ask its owner to make room or upgrade the plan, then try again.",
    retry: true,
  },
  busy: {
    icon: "clock",
    title: "Could not join yet",
    body: SPACE_SERVICE_BUSY,
    retry: true,
  },
  error: {
    icon: "offline",
    title: "Could not join the Space",
    body: "Check your connection and try again.",
    retry: true,
  },
};

/** The page's empty state: the wait while it joins, then the answer and the way on. */
function stateOf(props: r<JoinLinkViewProps>): EmptyStateProps {
  if (props.state === "joining")
    return { state: "loading", title: "Joining the Space…" };
  const { retry, ...answer } = ANSWERS[props.state];
  return {
    ...answer,
    state: retry ? "failed" : "empty",
    action: retry
      ? { label: TRY_AGAIN, onPress: props.onRetry }
      : { label: "Go to Chats", onPress: props.onChats },
  };
}

/**
 * What opening a Space invite link shows while it joins, and why it did not
 * when it could not: the kit's empty state, waiting while it joins, then the
 * answer with its way on (Chats, or another try when trying again can help).
 * The bar ("Join a Space") has Close, which goes to Chats, since a link
 * opened cold has nothing to go back to.
 */
export function JoinLinkView(props: r<JoinLinkViewProps>) {
  return (
    <>
      <ScreenHeader
        title="Join a Space"
        display="inline"
        actions={{ close: props.onClose }}
      />
      <EmptyState {...stateOf(props)} />
    </>
  );
}
