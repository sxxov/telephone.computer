import { ChipBar, type ChipBarProps } from "../../controls/ChipBar";

/**
 * The filter pills under the search, drawn at once with every pill the phone knows (C146): All, New Space and the
 * Spaces it already has by name. A count or a Space still being read is a slot of its own in the bar's pills
 * (`ChipBar`), never a reason to hide the bar or hold the others back.
 */
export function Filters(props: r<{ bar: ChipBarProps }>) {
  return <ChipBar {...props.bar} />;
}
