import { LetterIndex as Strip } from "../components/LetterIndex";

export type LetterIndexProps = {
  letters: readonly string[];
  /** The letter the person's finger is on. */
  onChange: (letter: string) => void;
};

/** The A–Z strip beside a long list of people. Stub: today's strip; UL-12 owns it. */
export function LetterIndex(props: r<LetterIndexProps>) {
  return <Strip letters={props.letters} onSelect={props.onChange} />;
}
