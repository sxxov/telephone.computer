import { useRouter } from "expo-router";
import { FlowPage } from "../../../ui";
import { FirstSpaceArt } from "../components/Illustrations";
import { firstRun, pathAfter } from "../first-run";

/** Where "Create Space" goes: the new Space flow. */
const NEW_SPACE_PATH = "/groups/new";

/**
 * FTUE10, "First Space": what a Space is, with a preview, and the note.
 * "Create Space" opens the new Space flow, which carries on from here;
 * "Maybe later" goes to the last page. Both platforms put the add as the
 * last of the Space pills (§0 R-7), so the note says the same on both.
 */
export function FirstSpaceScreen() {
  const router = useRouter();
  return (
    <FlowPage
      title="First Space"
      subtitle="A Space shares memories from chats you choose with family or teammates."
      illustration={<FirstSpaceArt />}
      note="Not ready? Add a Space any time with the Plus icon after your Space pills."
      action={{
        primary: {
          label: "Create Space",
          onPress: () => {
            // The record keeps that the first run ended here, so the new Space shows the first run's notice.
            firstRun.finish("first-space");
            router.push(NEW_SPACE_PATH);
          },
        },
        secondary: {
          label: "Maybe later",
          emphasis: "tertiary",
          onPress: () => router.push(pathAfter("first-space")),
        },
      }}
    />
  );
}
