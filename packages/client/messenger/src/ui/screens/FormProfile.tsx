import { Column } from "@expo/ui/jetpack-compose";
import { fillMaxWidth } from "@expo/ui/jetpack-compose/modifiers";
import { Section, VStack } from "@expo/ui/swift-ui";
import {
  listRowBackground,
  listRowInsets,
  listRowSeparator,
} from "@expo/ui/swift-ui/modifiers";
import { useRef, useState } from "react";
import { View } from "react-native";
import { useCoverFade } from "../feedback/coverFade";
import { FormCustom } from "../lists/native/FormCustom";
import { RevealSlot } from "../lists/native/RevealSlot";
import { useTheme } from "../theme/useTheme";
import { tileLook, type ActionTile } from "../patterns/ActionTiles";
import { AndroidTileRow, IosTileRow } from "../patterns/native/tiles";
import {
  ProfileFace,
  type ProfileHeaderProps,
} from "../patterns/ProfileHeader";
import {
  ProfileHeaderSkeleton,
  type ProfilePart,
} from "../patterns/ProfileSkeleton";

/** A row with no card, no separator and no insets: the block lays itself out. */
const CLEAR_ROW = [
  listRowBackground("clear"),
  listRowSeparator("hidden"),
  listRowInsets({ top: 0, leading: 0, bottom: 0, trailing: 0 }),
];

/** The photo, name and subtitle, hosted, with room above them under the bar. */
function Face(props: r<ProfileHeaderProps>) {
  const theme = useTheme();
  return (
    <FormCustom bare>
      <View
        style={{
          paddingTop: theme.spacing[4],
          // While the profile is read its stand-in lays out the block but draws nothing: no tinted disc can show under (or beside) the skeleton that stands for it (UL-73-SPACE-2 New 2).
          ...(props.pending === true ? { opacity: 0 } : {}),
        }}
      >
        <ProfileFace {...props} />
      </View>
    </FormCustom>
  );
}

/**
 * `ProfileHeader` as the first block of a native form (`FormScreen profile`),
 * the same structure on both platforms (§0 R-12, R-13): the photo, name and
 * subtitle as a hosted view with no card, then the actions as the form's own
 * native row under them, so no native host sits inside a hosted view. iOS: a
 * section of clear rows, as the system's contact cards sit on the grouped
 * page; Android: one item of the list.
 */
export function FormProfile(props: r<ProfileHeaderProps>) {
  const theme = useTheme();
  const cover = useCoverFade(props.pending === true);
  // The real tiles' height, reported by the tiles under the cover: the skeleton's tiles are exactly as tall (1 to 2 pt short at the largest text before).
  const [tileHeight, setTileHeight] = useState<number | null>(null);
  const reportTiles = useRef((box: r<{ height: number }>) =>
    setTileHeight((was: number | null) =>
      was === box.height ? was : box.height,
    ),
  );
  // A tile is keyed by its place, so the stand-in tile becomes the real one in place and is not built again under the skeleton (a tile built again fades in on its own and the page shows through it).
  const looks = (props.actions ?? []).map(
    (action: r<ActionTile>, index: number) => ({
      ...tileLook(action),
      key: `tile-${String(index)}`,
    }),
  );
  // The tiles whose actions wait on the read carry ink; the others (a header's Invite and Share) are whole from the first
  // frame. The flags are the ones the header had while it was read: the real tiles that replace the stand-ins do not carry
  // them, and the ink over the waiting tiles must stay through its hold and fade.
  const waited = useRef<readonly boolean[]>([]);
  if (props.pending === true)
    waited.current = looks.map(
      (look: r<{ pending?: boolean }>) => look.pending === true,
    );
  const waiting = waited.current;
  // The skeleton over the block while the profile is read and then fades out over it: the stand-ins and the profile are one tree.
  const shape = {
    actions: looks.length,
    waiting,
    space: props.spaceLook !== undefined,
    ...(tileHeight === null ? {} : { tileHeight }),
  };
  const covering = (part: ProfilePart) =>
    cover.covered ? (
      <ProfileHeaderSkeleton.Cover
        shape={shape}
        part={part}
        opacity={cover.opacity}
      />
    ) : null;
  if (theme.platform === "android")
    return (
      <RevealSlot cover={covering("all")}>
        <Column
          verticalArrangement={{ spacedBy: theme.spacing[4] }}
          modifiers={[fillMaxWidth()]}
        >
          <Face {...props} />
          {looks.length === 0 ? null : <AndroidTileRow looks={looks} />}
        </Column>
      </RevealSlot>
    );
  return (
    <Section>
      <RevealSlot cover={covering("face")}>
        <VStack modifiers={CLEAR_ROW}>
          <Face {...props} />
        </VStack>
      </RevealSlot>
      {looks.length === 0 ? null : (
        <RevealSlot cover={waiting.includes(true) ? covering("tiles") : null}>
          <VStack
            modifiers={[
              listRowBackground("clear"),
              listRowSeparator("hidden"),
              listRowInsets({
                top: theme.spacing[4],
                leading: 0,
                bottom: 0,
                trailing: 0,
              }),
            ]}
          >
            <IosTileRow looks={looks} onFrame={reportTiles.current} />
          </VStack>
        </RevealSlot>
      )}
    </Section>
  );
}
