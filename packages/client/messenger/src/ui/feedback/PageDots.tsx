import { PageDots as Dots } from "../components/PageDots";

export type PageDotsProps = {
  count: number;
  /** The page shown, from 0. */
  selected: number;
  onChange: (page: number) => void;
};

/** The dots under a set of pages. Stub: today's dots; UL-15 owns them. */
export function PageDots(props: r<PageDotsProps>) {
  return (
    <Dots
      count={props.count}
      current={props.selected}
      onSelect={props.onChange}
    />
  );
}
