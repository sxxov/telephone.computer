import { IconTile } from "../../../ui/components/IconTile";
import { FirstRunPage } from "../../../ui/shell/FirstRunPage";
import { FormProgress } from "../../../ui/form/FormProgress";
import { FormRow } from "../../../ui/form/FormRow";
import { FormSection } from "../../../ui/form/FormSection";
import { importedChatsText } from "../../sync/import-progress";
import type { MemoryProgress } from "../../sync/memory-progress";
import { linkedChatAppsText } from "../first-run";
import { FirstRunFormIntro } from "./FirstRunIntro";
import { AllSetArt } from "./Illustrations";

type AllSetPageProps = {
  /** Chat apps linked, and the chats made from them on this phone. */
  apps: number;
  chats: number;
  /** Reading progress; null unless a Space was created, and then nothing is drawn. */
  memories: MemoryProgress | null;
  onOpen: () => void;
};

/**
 * The page of FTUE11, "You're All Set": what was set up, and "Open my chats",
 * in a native form. Once a Space was created it also shows how far its
 * messages have been read for memories, in the system's progress view.
 */
export function AllSetPage(props: r<AllSetPageProps>) {
  const { memories } = props;
  return (
    <FirstRunPage
      title="You're All Set"
      actions={{ primary: { label: "Open my chats", onPress: props.onOpen } }}
      form={
        <>
          <FirstRunFormIntro
            subtitle="Your chats are in one place, with reply ideas ready when you need them."
            illustration={<AllSetArt />}
          />
          <FormSection>
            <FormRow
              leading={<IconTile round icon="check" />}
              title={linkedChatAppsText(props.apps)}
            />
            <FormRow
              leading={<IconTile round icon="check" />}
              title={importedChatsText(props.chats)}
            />
            <FormRow
              leading={<IconTile round icon="check" />}
              title="Memories appear as we find them"
            />
          </FormSection>
          {memories !== null && (
            <FormSection>
              <FormProgress
                title={memories.text}
                fraction={
                  memories.state === "waiting" ? null : memories.fraction
                }
                note={memories.note}
              />
            </FormSection>
          )}
        </>
      }
    />
  );
}
