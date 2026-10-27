import { FlowPage, IconList, Progress, Stack, Text } from "../../../ui";
import { importedChatsText } from "../../sync/import-progress";
import type { MemoryProgress } from "../../sync/memory-progress";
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

/** How far the new Space's messages have been read for memories: the words, the bar and its note. */
function Reading(props: r<{ memories: MemoryProgress }>) {
  const { memories } = props;
  return (
    <Stack gap="item">
      <Text textStyle="body">{memories.text}</Text>
      <Progress
        value={memories.state === "waiting" ? null : memories.fraction}
        accessibilityLabel={memories.text}
      />
      {memories.note === null ? null : (
        <Text textStyle="supporting" tone="secondary">
          {memories.note}
        </Text>
      )}
    </Stack>
  );
}

/**
 * The page of FTUE11, "You're All Set": what was set up, each point with its
 * check, and "Open my chats". Once a Space was created, how far its messages
 * have been read for memories takes the place of the checklist's third point,
 * which it says in numbers: the page is no longer than it was, so nothing of
 * it runs under the button at rest (AD0-54).
 */
export function AllSetPage(props: r<AllSetPageProps>) {
  const { memories } = props;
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
          ...(memories === null
            ? [
                {
                  icon: "check" as const,
                  text: "Memories appear as we find them",
                },
              ]
            : []),
        ]}
      />
      {memories === null ? null : <Reading memories={memories} />}
    </FlowPage>
  );
}
