import { View } from "react-native";
import { Chip } from "../../../ui/components/Chip";
import { GlassSurface } from "../../../ui/components/GlassSurface";
import { Icon } from "../../../ui/components/Icon";
import { ListRow } from "../../../ui/components/ListRow";
import { SecondaryButton } from "../../../ui/components/SecondaryButton";
import { SectionHeader } from "../../../ui/components/SectionHeader";
import { Text } from "../../../ui/components/Text";
import { useTheme } from "../../../ui/theme/useTheme";
import type { DeleteStep } from "../deletion";
import {
  citedFromLabel,
  dayLabel,
  ownerLabel,
  spaceLabel,
  type MemoryResult,
} from "../results";
import type { SourceEntry } from "../sources";
import { SourceRow } from "./SourceRow";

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

/** Room kept at the text's right edge for the sheet's Close button. */
const CLOSE_ROOM = 56;

function Deleted(props: r<{ onBack: () => void }>) {
  const theme = useTheme();
  return (
    <View
      style={{
        alignItems: "center",
        gap: theme.space.sm,
        paddingTop: theme.space.xxxl + theme.space.lg,
        paddingHorizontal: theme.space.xxl,
      }}
    >
      <GlassSurface radius={32}>
        <View
          style={{
            width: 64,
            height: 64,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Icon name="check" size={28} color="tint" />
        </View>
      </GlassSurface>
      <Text role="title" strong center header>
        Memory deleted
      </Text>
      <Text role="callout" color="labelSecondary" center>
        It will no longer be used for suggestions.
      </Text>
      <SecondaryButton
        variant="text"
        label="Back to search"
        onPress={props.onBack}
      />
    </View>
  );
}

/** The memory's text, then its owner and where and when it came from. */
function Heading(props: r<{ memory: MemoryResult; now: number }>) {
  const theme = useTheme();
  const { memory } = props;
  const where = [
    memory.spaceName === null ? "" : spaceLabel(memory.spaceName),
    dayLabel(memory.at, props.now),
  ].filter((part: string) => part !== "");
  return (
    <>
      <View style={{ marginRight: CLOSE_ROOM }}>
        <Text role="title" strong>
          {memory.text}
        </Text>
      </View>
      <View
        style={{
          marginTop: theme.space.md,
          flexDirection: "row",
          flexWrap: "wrap",
          alignItems: "center",
          gap: theme.space.sm,
        }}
      >
        <Chip
          label={ownerLabel(memory.owner)}
          tone={memory.owner.kind === "own" ? "tint" : "neutral"}
          strong
        />
        <Text role="caption" color="labelSecondary">
          {where.join(" · ")}
        </Text>
      </View>
    </>
  );
}

/** Delete this memory, for the person's own memory, with why a delete failed. */
function DeleteMemory(props: r<{ step: DeleteStep; onDelete: () => void }>) {
  const theme = useTheme();
  return (
    <View style={{ marginTop: theme.space.xxl }}>
      <GlassSurface radius={theme.radius.card}>
        <ListRow
          title="Delete this memory"
          destructive
          disabled={props.step === "deleting"}
          leading={<Icon name="trash" color="destructive" />}
          onPress={props.onDelete}
        />
      </GlassSurface>
      {props.step === "failed" && (
        <View
          style={{
            marginTop: theme.space.sm,
            marginHorizontal: theme.space.xs,
          }}
        >
          <Text role="caption" color="error">
            Couldn't delete this memory. Try again.
          </Text>
        </View>
      )}
    </View>
  );
}

/**
 * The Sources sheet for one memory: its text, owner, Space and date, the
 * messages it cites, and for the person's own memory a Delete. After a
 * delete it says the memory is gone.
 */
export function SourcesContent(props: r<SourcesContentProps>) {
  const theme = useTheme();
  const { memory } = props;
  if (props.step === "deleted")
    return <Deleted onBack={props.onBackToSearch} />;
  return (
    <View style={{ paddingTop: theme.space.sm }}>
      <Heading memory={memory} now={props.now} />
      <SectionHeader
        title={citedFromLabel(memory.citations.length)}
        icon="memory"
      />
      <View style={{ gap: theme.space.md }}>
        {props.sources.map((source: r<SourceEntry>) => (
          <SourceRow
            key={source.key}
            chat={memory.chat}
            sentAt={source.sentAt}
            now={props.now}
            sender={source.sender}
            display={source.display}
            onOpenInChat={props.onOpenInChat}
          />
        ))}
      </View>
      <View
        style={{ marginTop: theme.space.md, marginHorizontal: theme.space.xs }}
      >
        <Text role="caption" color="labelSecondary">
          Message text stays on the phone it was sent from. Only the memory is
          shared.
        </Text>
      </View>
      {memory.owner.kind === "own" && (
        <DeleteMemory step={props.step} onDelete={props.onDelete} />
      )}
    </View>
  );
}
