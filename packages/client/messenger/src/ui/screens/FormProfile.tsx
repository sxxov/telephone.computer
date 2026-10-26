import { Column } from "@expo/ui/jetpack-compose";
import { fillMaxWidth } from "@expo/ui/jetpack-compose/modifiers";
import { Section, VStack } from "@expo/ui/swift-ui";
import {
  listRowBackground,
  listRowInsets,
  listRowSeparator,
} from "@expo/ui/swift-ui/modifiers";
import { View } from "react-native";
import { FormCustom } from "../lists/native/FormCustom";
import { useTheme } from "../theme/useTheme";
import { tileLook, type ActionTile } from "../patterns/ActionTiles";
import { AndroidTileRow, IosTileRow } from "../patterns/native/tiles";
import {
  ProfileFace,
  type ProfileHeaderProps,
} from "../patterns/ProfileHeader";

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
      <View style={{ paddingTop: theme.spacing[4] }}>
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
  const looks = (props.actions ?? []).map((action: r<ActionTile>) =>
    tileLook(action),
  );
  if (theme.platform === "android")
    return (
      <Column
        verticalArrangement={{ spacedBy: theme.spacing[4] }}
        modifiers={[fillMaxWidth()]}
      >
        <Face {...props} />
        {looks.length === 0 ? null : <AndroidTileRow looks={looks} />}
      </Column>
    );
  return (
    <Section>
      <VStack modifiers={CLEAR_ROW}>
        <Face {...props} />
      </VStack>
      {looks.length === 0 ? null : (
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
          <IosTileRow looks={looks} />
        </VStack>
      )}
    </Section>
  );
}
