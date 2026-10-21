import {
  EmptyState,
  GroupedList,
  ListFooter,
  ListHeader,
  MemoryRow,
  Row,
} from "../../../ui";
import type { DeleteStep } from "../deletion";
import type { MemoryResult } from "../results";
import type { SourceEntry } from "../sources";
import { sourcesItems, type SourcesItem } from "../sources-items";

export type SourcesContentProps = {
  memory: MemoryResult;
  sources: readonly SourceEntry[];
  /** Where deleting the memory stands; only the person's own memory has a delete. */
  step: DeleteStep;
  now: number;
  onOpenInChat: () => void;
  onDelete: () => void;
  /** Leaves the sheet after the memory was deleted. */
  onBackToSearch: () => void;
};

type Actions = Pick<SourcesContentProps, "onOpenInChat" | "onDelete">;

/** One item of the sheet's list on the kit. */
function SourcesItemView(props: r<{ item: SourcesItem; actions: Actions }>) {
  const { item, actions } = props;
  switch (item.kind) {
    case "memory":
      return (
        <MemoryRow
          {...item.memory}
          size="heading"
          segment={{ index: 0, count: 1 }}
        />
      );
    case "header":
      return <ListHeader title={item.title} />;
    case "footer":
      return <ListFooter text={item.text} />;
    case "chat":
      return (
        <Row
          density="contact"
          title={item.title}
          subtitle={item.subtitle}
          leading={{
            kind: "avatar",
            name: item.avatar.name,
            seed: item.avatar.seed,
            ...(item.avatar.network === null
              ? {}
              : { badge: item.avatar.network }),
          }}
          segment={item.segment}
        />
      );
    case "quote":
      return <Row density="setting" title={item.text} segment={item.segment} />;
    case "open":
      return (
        <Row
          density="setting"
          title="Open in chat"
          trailing={{ kind: "chevron" }}
          segment={item.segment}
          onPress={actions.onOpenInChat}
        />
      );
    case "absent":
      return (
        <Row
          density="setting"
          title={item.text}
          leading={{ kind: "icon", icon: item.icon }}
          segment={item.segment}
        />
      );
    case "delete":
      return (
        <Row
          density="setting"
          tone="destructive"
          title="Delete this memory"
          leading={{ kind: "icon", icon: "trash" }}
          disabled={item.deleting}
          segment={item.segment}
          onPress={actions.onDelete}
        />
      );
    case "deleteFailed":
      return (
        <Row
          density="setting"
          tone="destructive"
          title="Couldn't delete this memory. Try again."
          segment={item.segment}
        />
      );
  }
}

/**
 * The Sources sheet for one memory (ui.md 3.8), a list of groups on the
 * sheet: the memory as its own group (its words in the heading style, whose
 * it is, the Space and day), the messages it cites (a group each), where
 * message text stays, and for the person's own memory a destructive Delete,
 * which the screen confirms. After a delete it says the memory is gone.
 */
export function SourcesContent(props: r<SourcesContentProps>) {
  if (props.step === "deleted")
    return (
      <EmptyState
        icon="checkCircle"
        title="Memory deleted"
        body="It will no longer be used for suggestions."
        action={{ label: "Back to search", onPress: props.onBackToSearch }}
      />
    );
  return (
    <GroupedList
      items={sourcesItems(props.memory, props.sources, props.step, props.now)}
      keyOf={(item: r<SourcesItem>) => item.key}
      kindOf={(item: r<SourcesItem>) => item.kind}
      renderItem={(item: r<SourcesItem>) => (
        <SourcesItemView item={item} actions={props} />
      )}
    />
  );
}
