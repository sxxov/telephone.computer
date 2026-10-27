import { FlowPage, IconList, Progress, Stack, Text } from "../../../ui";
import { importedChatsText } from "../../sync/import-progress";
import {
  finishedReadingText,
  type MemoryProgress,
} from "../../sync/memory-progress";
import { linkedChatAppsText } from "../first-run";
import { AllSetArt } from "./Illustrations";

type AllSetPageProps = {
  /** Chat apps linked, and the chats made from them on this phone. */
  apps: number;
  chats: number;
  /** Reading progress; null unless a Space was created, and then nothing is drawn. */
  memories: MemoryProgress | null;
  onOpen: () => void;
};

/** The note a finished reading may end with: how many messages could not be read. */
function Unread(props: r<{ note: string }>) {
  return (
    <Text textStyle="supporting" tone="secondary">
      {props.note}
    </Text>
  );
}

/** How far the new Space's messages have been read for memories, while they are: the words, the bar with its track and its note. */
function Reading(props: r<{ memories: MemoryProgress }>) {
  const { memories } = props;
  return (
    <Stack gap="item">
      <Text textStyle="body">{memories.text}</Text>
      <Progress
        value={memories.state === "waiting" ? null : memories.fraction}
        accessibilityLabel={memories.text}
      />
      {memories.note === null ? null : <Unread note={memories.note} />}
    </Stack>
  );
}

/**
 * The checklist's third point, by what is known of the new Space's reading: without a Space it says memories
 * appear as they are found; while the messages are read it is the bar (`Reading`), which takes the point's place,
 * so the page is no longer than it was and nothing of it runs under the button at rest (AD0-54); once they are
 * all read it is a point like the two above it, "21 messages read" with its check, and no bar (AD2-10).
 */
function thirdPoint(memories: r<MemoryProgress> | null) {
  if (memories === null)
    return [
      { icon: "check" as const, text: "Memories appear as we find them" },
    ];
  return memories.state === "done"
    ? [{ icon: "check" as const, text: finishedReadingText(memories) }]
    : [];
}

/**
 * The page of FTUE11, "You're All Set": what was set up, each point with its
 * check, and "Open my chats". Once a Space was created, how far its messages
 * have been read for memories is the checklist's third point: a bar while
 * they are read, a ticked line when they all are.
 */
export function AllSetPage(props: r<AllSetPageProps>) {
  const { memories } = props;
  const reading = memories !== null && memories.state !== "done";
  return (
    <FlowPage
      title="You're All Set"
      subtitle="Your chats are in one place, with reply ideas ready when you need them."
      illustration={<AllSetArt />}
      action={{ primary: { label: "Open my chats", onPress: props.onOpen } }}
    >
      <IconList
        size="hero"
        items={[
          { icon: "check", text: linkedChatAppsText(props.apps) },
          { icon: "check", text: importedChatsText(props.chats) },
          ...thirdPoint(memories),
        ]}
      />
      {reading ? <Reading memories={memories} /> : null}
      {memories?.state === "done" && memories.note !== null ? (
        <Unread note={memories.note} />
      ) : null}
    </FlowPage>
  );
}
