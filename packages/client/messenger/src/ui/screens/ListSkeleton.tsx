import type { ComponentProps } from "react";
import { useWindowDimensions } from "react-native";
import { Shimmer } from "../feedback/Shimmer";
import { RowSkeleton } from "../lists/RowSkeleton";
import { rowMetrics } from "../theme/rows";
import { useTheme } from "../theme/useTheme";

/** What the rows of a list still being read look like: the row's density and the parts it will have (`RowSkeleton`). */
export type ListSkeletonShape = Omit<
  ComponentProps<typeof RowSkeleton>,
  "seed" | "segment"
> & {
  /** What a screen reader says while the rows are read: "Loading chats". */
  label: string;
  /** How many rows the list last had: that many placeholders, never more than fill the window. Omitted: the window's worth. */
  rows?: number;
};

/**
 * A list's placeholder rows (OWN-6, T13): as many rows of the list's own density as fill the window, so the first
 * paint is the size the list will have (never a spinner and a line of words that the rows then replace), under one
 * shimmer. Each row takes its own seeded widths, so they do not all end in the same place.
 */
export function ListSkeleton(props: r<{ shape: ListSkeletonShape }>) {
  const theme = useTheme();
  const { width, height } = useWindowDimensions();
  const { label, rows, ...row } = props.shape;
  const least = rowMetrics(
    theme,
    row.density,
    { lines: row.subtitle === true ? 2 : 1, leading: row.leading },
    width,
  ).minHeight;
  const fill = Math.ceil(height / least);
  const count = rows === undefined ? fill : Math.min(rows, fill);
  return (
    <Shimmer label={label}>
      {Array.from({ length: count }, (_, index: number) => (
        <RowSkeleton key={index} {...row} seed={(index % 3) as 0 | 1 | 2} />
      ))}
    </Shimmer>
  );
}
