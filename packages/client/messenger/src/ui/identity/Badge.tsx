import { Badge as Count } from "../components/Badge";

export type BadgeProps = {
  /** New things; nothing is drawn for none. */
  count: number;
  /** Say what the count means when nothing around it does: "3 unread". */
  accessibilityLabel?: string;
};

/** A count of new things. Counts only: a word in a pill is a `Chip`. Stub: today's badge. */
export function Badge(props: r<BadgeProps>) {
  return (
    <Count
      count={props.count}
      {...(props.accessibilityLabel === undefined
        ? {}
        : { accessibilityLabel: props.accessibilityLabel })}
    />
  );
}
