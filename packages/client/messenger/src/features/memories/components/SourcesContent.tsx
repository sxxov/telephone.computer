import { View } from "react-native";
import { formatDay } from "../../../lib/format";
import { Chip } from "../../../ui/components/Chip";
import { Icon } from "../../../ui/components/Icon";
import { SecondaryButton } from "../../../ui/components/SecondaryButton";
import { Text } from "../../../ui/components/Text";
import { useTheme } from "../../../ui/theme/useTheme";
import { FormCustom } from "../../../ui/form/FormCustom";
import { FormRow } from "../../../ui/form/FormRow";
import { FormScreen } from "../../../ui/form/FormScreen";
import { FormSection } from "../../../ui/form/FormSection";
import type { DeleteStep } from "../deletion";
import {
  citedFromLabel,
  ownerLabel,
  spaceLabel,
  type MemoryResult,
} from "../results";
import type { SourceEntry } from "../sources";
import { SourceRow, customInsets } from "./SourceRow";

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

/** Said under the sources, whoever's memory it is. */
const STAYS_ON_PHONE =
  "Message text stays on the phone it was sent from. Only the memory is shared.";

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
      <Icon name="checkCircle" size={44} color="mutedForeground" />
      <Text role="title" strong center header>
        Memory deleted
      </Text>
      <Text role="callout" color="mutedForeground" center>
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
    formatDay(memory.at, { now: props.now }),
  ].filter((part: string) => part !== "");
  return (
    <FormSection>
      <FormCustom>
        <View style={customInsets(theme)}>
          {/* iOS: a semibold title; Android: M3's titleLarge at its own weight, the sheet's headline. */}
          <Text role="title" strong={theme.platform === "ios"}>
            {memory.text}
          </Text>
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
            <Text role="caption" color="mutedForeground">
              {where.join(" · ")}
            </Text>
          </View>
        </View>
      </FormCustom>
    </FormSection>
  );
}

/** Delete this memory, for the person's own memory, with why a delete failed. */
function DeleteMemory(props: r<{ step: DeleteStep; onDelete: () => void }>) {
  const deleting = props.step === "deleting";
  return (
    <FormSection>
      <FormRow
        tone="destructive"
        title="Delete this memory"
        leading={<Icon name="trash" color="destructive" />}
        disabled={deleting}
        busy={deleting}
        onPress={props.onDelete}
      />
      {props.step === "failed" && (
        <FormRow
          tone="destructive"
          title="Couldn't delete this memory. Try again."
        />
      )}
    </FormSection>
  );
}

/**
 * The Sources sheet for one memory, as a native grouped form with no glass: its
 * text, owner, Space and date, the messages it cites (a group each), and for
 * the person's own memory a destructive Delete, confirmed by the screen. After
 * a delete it says the memory is gone.
 */
export function SourcesContent(props: r<SourcesContentProps>) {
  const { memory } = props;
  if (props.step === "deleted")
    return <Deleted onBack={props.onBackToSearch} />;
  const last = props.sources.length - 1;
  return (
    <FormScreen>
      <Heading memory={memory} now={props.now} />
      {props.sources.map((source: r<SourceEntry>, index: number) => (
        <SourceRow
          key={source.key}
          chat={memory.chat}
          sentAt={source.sentAt}
          now={props.now}
          sender={source.sender}
          display={source.display}
          title={
            index === 0 ? citedFromLabel(memory.citations.length) : undefined
          }
          footer={index === last ? STAYS_ON_PHONE : undefined}
          onOpenInChat={props.onOpenInChat}
        />
      ))}
      {memory.owner.kind === "own" && (
        <DeleteMemory step={props.step} onDelete={props.onDelete} />
      )}
    </FormScreen>
  );
}
