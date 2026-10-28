import { Chip, Menu, SuggestionList, type MenuProps } from "../../../ui";
import type {
  SuggestionOption,
  SuggestionSource,
} from "../../suggestions/requests";
import { sourcesText, type SlotView } from "../../suggestions/slot";
import { SHOWN, sheetOptions, slotStatus } from "../sheet-options";

/** The words of one memory in the menu: the model does not say which words, only which memory. */
function memoryLabel(index: number): string {
  return `Memory ${String(index + 1)}`;
}

/**
 * The memories a suggestion came from, as a chip with the Memory glyph. When
 * it came from exactly one, the chip opens that memory's sources; when it
 * came from several, the platform's menu lists the ones that are known. The
 * model does not name the memories an option drew on, so a count with no
 * memory known is only a count.
 */
function Sources(
  props: r<{
    sources: SuggestionOption["sources"];
    onOpenSource: (source: r<SuggestionSource>) => void;
  }>,
) {
  const caption = sourcesText(props.sources.total);
  if (caption === null) return null;
  const known = props.sources.memories;
  const [only] = known;
  if (props.sources.total === 1 && only !== undefined)
    return (
      <Chip
        label={caption}
        icon="memory"
        accessibilityLabel={`${caption}. Opens its sources`}
        onPress={() => props.onOpenSource(only)}
      />
    );
  if (props.sources.total > 1 && known.length > 0)
    return (
      <Menu
        trigger={{
          kind: "button",
          label: caption,
          icon: "memory",
          accessibilityLabel: `${caption}. Lists its memories`,
        }}
        items={known.map(
          (
            _source: r<SuggestionSource>,
            index: number,
          ): MenuProps["items"][number] => ({
            key: String(index),
            label: memoryLabel(index),
            icon: "memory",
          }),
        )}
        onSelect={(key: string) => {
          const source = known[Number(key)];
          if (source !== undefined) props.onOpenSource(source);
        }}
      />
    );
  return <Chip label={caption} icon="memory" />;
}

export type SheetOptionsProps = {
  /** The answer to the person's ask; null when there is none. */
  answer: string | null;
  /** An ask is out: the answer's row is a placeholder, whatever answer there was before (R3). */
  asking?: boolean;
  view: SlotView;
  /** Puts a suggestion's text in the composer; it never sends (C104). */
  onPick: (text: string) => void;
  onOpenSource: (source: r<SuggestionSource>) => void;
  onRetry: () => void;
  /** The sheet is going: its rows leave with it, not on their own. */
  closing?: boolean;
};

/**
 * A row's key: the suggestion's words, with a count after a repeat of the same words. A key follows the suggestion, not its place,
 * so the options step down one slot when an ask puts the answer's row above them (R3); the answer's row is told apart by `answer`.
 */
function rowKeys(options: readonly r<SuggestionOption>[]): readonly string[] {
  const seen = new Map<string, number>();
  return options.map((option: r<SuggestionOption>) => {
    const times = seen.get(option.text) ?? 0;
    seen.set(option.text, times + 1);
    return times === 0 ? option.text : `${option.text}#${String(times)}`;
  });
}

/** The sheet's three suggestions, or the slot's state in words while it has none and nothing was asked. */
export function SheetOptions(props: r<SheetOptionsProps>) {
  const asking = props.asking === true;
  // While an ask is out the answer's row waits, so the Space's options fill the two rows after it: the ones the answer leaves in place.
  const options = asking
    ? sheetOptions(null, props.view).slice(0, SHOWN - 1)
    : sheetOptions(props.answer, props.view);
  // Reading or preparing with nothing asked: three placeholder rows at their final size (OWN-6), never "Preparing suggestions…" in one line.
  const waiting =
    props.view.kind === "loading" || props.view.kind === "generating";
  const status = waiting ? null : slotStatus(props.view, props.onRetry);
  const keys = rowKeys(options);
  const answered = !asking && props.answer !== null;
  return (
    <SuggestionList
      items={options.map((option: r<SuggestionOption>, index: number) => ({
        key: keys[index] ?? String(index),
        ...(answered && index === 0 ? { answer: true } : {}),
        text: option.text,
        footer: (
          <Sources sources={option.sources} onOpenSource={props.onOpenSource} />
        ),
      }))}
      onPick={(key: string) => {
        const option = options[keys.indexOf(key)];
        if (option !== undefined) props.onPick(option.text);
      }}
      loading={waiting}
      asking={asking}
      {...(props.closing === true ? { closing: true } : {})}
      {...(status === null ? {} : { status })}
    />
  );
}
