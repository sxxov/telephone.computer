import { EmptyState, ScreenHeader, type EmptyStateProps } from "../../../ui";

/**
 * A message screen that has nothing to show yet or at all (reading, could
 * not read, not on this phone): its title in the bar and the kit's centred
 * empty state under it, composed as a Space's notice and the invite link's
 * answer are (one empty state on every route). A status with no symbol of its
 * own gets the info symbol.
 */
export function ScreenStatus(
  props: r<{ title: string; status: EmptyStateProps }>,
) {
  const { status } = props;
  const state = status.state ?? "empty";
  return (
    <>
      <ScreenHeader title={props.title} display="inline" />
      <EmptyState
        {...status}
        {...(state === "empty" && status.icon === undefined
          ? { icon: "info" as const }
          : {})}
      />
    </>
  );
}
