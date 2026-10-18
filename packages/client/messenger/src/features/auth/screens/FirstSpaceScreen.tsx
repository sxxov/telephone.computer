import { useRouter } from "expo-router";
import { View } from "react-native";
import { FirstRunPage } from "../../../ui/shell/FirstRunPage";
import { useTheme } from "../../../ui/theme/useTheme";
import {
  FirstRunIntro,
  FirstRunNote,
  firstRunSpace,
} from "../components/FirstRunIntro";
import { FirstSpaceArt } from "../components/Illustrations";
import { firstRun, pathAfter } from "../first-run";

/** Where "Create Space" goes: the new Space flow. */
const NEW_SPACE_PATH = "/groups/new";

/**
 * FTUE10, "First Space": what a Space is, with a preview, and the note left
 * aligned like every other page's words. "Create Space" opens the new Space
 * flow, which carries on from here; "Maybe later" goes to the last page.
 */
export function FirstSpaceScreen() {
  const router = useRouter();
  const space = firstRunSpace(useTheme());
  return (
    <FirstRunPage
      title="First Space"
      actions={{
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
          onPress: () => router.push(pathAfter("first-space")),
        },
      }}
    >
      <FirstRunIntro
        subtitle="A Space shares memories from chats you choose with family or teammates."
        illustration={<FirstSpaceArt />}
      />
      <View style={{ marginTop: space.block }}>
        <FirstRunNote>
          Not ready? Add a Space any time with the Plus icon after your chat
          tabs.
        </FirstRunNote>
      </View>
    </FirstRunPage>
  );
}
