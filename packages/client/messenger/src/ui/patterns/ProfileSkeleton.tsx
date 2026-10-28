import { Column } from "@expo/ui/jetpack-compose";
import { fillMaxWidth } from "@expo/ui/jetpack-compose/modifiers";
import { Section, VStack } from "@expo/ui/swift-ui";
import {
  listRowBackground,
  listRowInsets,
  listRowSeparator,
} from "@expo/ui/swift-ui/modifiers";
import { View } from "react-native";
import { useRaisedFill } from "../controls/look";
import { Shimmer } from "../feedback/Shimmer";
import { Skeleton } from "../feedback/Skeleton";
import { SHAPE_OF } from "../theme/expressive";
import { FormCustom } from "../lists/native/FormCustom";
import { useGlyphBox } from "../primitives/iconSize";
import { useTheme } from "../theme/useTheme";

type ProfileSkeletonProps = {
  /** The header is a Space's: on Android its placeholder is the Space icon's cookie, as the icon is. */
  space?: boolean;
  /** How many action tiles the header will have (a Space's: Invite, Share and so on; none draws no row). */
  actions?: number;
};

/**
 * The photo, name and subtitle of a profile still being read (OWN-6, T13): the
 * header-size circle, the heading's line and the supporting line, centred, at
 * the sizes `ProfileFace` draws them, so the name that replaces them does not
 * move what is under it. A Space's header is this too: its icon is a circle here.
 */
function ProfileFaceSkeleton(props: r<{ space?: boolean }>) {
  const theme = useTheme();
  return (
    <View style={{ alignItems: "center", alignSelf: "stretch" }}>
      <Skeleton.Circle
        size="header"
        {...(props.space === true && theme.platform === "android"
          ? { shape: SHAPE_OF.space }
          : {})}
      />
      <View
        style={{
          marginTop: theme.spacing[3],
          gap: theme.spacing[0.5],
          alignSelf: "stretch",
          alignItems: "center",
        }}
      >
        <Skeleton.Line textStyle="heading" width="48%" />
        <Skeleton.Line textStyle="supporting" width="32%" />
      </View>
    </View>
  );
}

/**
 * One action tile as it will be, the raised card with its glyph and its word
 * as placeholders: the tile's own padding, glyph box and gap, one line of label,
 * so the row of tiles that replaces it is the same height (a label that wraps
 * at the largest text makes a real tile taller; the row grows to it then).
 */
function TileSkeleton() {
  const theme = useTheme();
  const raised = useRaisedFill(theme);
  const glyph = useGlyphBox("iconButton");
  return (
    <View
      style={{
        flex: 1,
        alignItems: "center",
        gap: theme.spacing[1],
        padding: theme.spacing[2],
        borderRadius: theme.radius.card,
        backgroundColor: raised,
      }}
    >
      <Skeleton.Circle size={glyph} />
      <Skeleton.Line textStyle="supporting" width="70%" native />
    </View>
  );
}

/** The tiles' row: equal shares of the width, the gap the real row has. */
function TilesSkeleton(props: r<{ count: number }>) {
  const theme = useTheme();
  return (
    <View style={{ flexDirection: "row", gap: theme.layout.item }}>
      {Array.from({ length: props.count }, (_, index: number) => (
        <TileSkeleton key={index} />
      ))}
    </View>
  );
}

/**
 * `ProfileHeader`'s placeholder in a plain page (OWN-6, T13): the face, then
 * the row of tiles, under one shimmer of its own (a screen that wraps its
 * placeholders in a `Shimmer` sweeps them with it).
 */
export function ProfileHeaderSkeleton(props: r<ProfileSkeletonProps>) {
  const theme = useTheme();
  const count = props.actions ?? 0;
  return (
    <Shimmer label="Loading">
      <View style={{ alignItems: "center" }}>
        <ProfileFaceSkeleton space={props.space === true} />
        {count === 0 ? null : (
          <View style={{ alignSelf: "stretch", marginTop: theme.spacing[4] }}>
            <TilesSkeleton count={count} />
          </View>
        )}
      </View>
    </Shimmer>
  );
}

/** A row with no card, no separator and no insets: the block lays itself out, as `FormProfile`'s. */
const CLEAR_ROW = [
  listRowBackground("clear"),
  listRowSeparator("hidden"),
  listRowInsets({ top: 0, leading: 0, bottom: 0, trailing: 0 }),
];

/** The face, hosted in the form with the room above it `FormProfile` gives it. */
function Face(props: r<{ space: boolean }>) {
  const theme = useTheme();
  return (
    <FormCustom bare>
      <Shimmer label="Loading">
        <View style={{ paddingTop: theme.spacing[4] }}>
          <ProfileFaceSkeleton space={props.space} />
        </View>
      </Shimmer>
    </FormCustom>
  );
}

/** The tiles' row, hosted in the form on the same margins the native tile row has. */
function Tiles(props: r<{ count: number }>) {
  return (
    <FormCustom bare>
      <Shimmer>
        <TilesSkeleton count={props.count} />
      </Shimmer>
    </FormCustom>
  );
}

/**
 * `FormProfile`'s placeholder, the first block of a native form: the same
 * structure as the profile (the face hosted with no card, the tiles as the
 * form's own row under it, on iOS a section of clear rows, on Android items of
 * one column), at the same sizes, so the profile that replaces it moves
 * nothing. A form that is still reading draws this where `FormProfile` goes.
 */
export function FormProfileSkeleton(props: r<ProfileSkeletonProps>) {
  const theme = useTheme();
  const count = props.actions ?? 0;
  if (theme.platform === "android")
    return (
      <Column
        verticalArrangement={{ spacedBy: theme.spacing[4] }}
        modifiers={[fillMaxWidth()]}
      >
        <Face space={props.space === true} />
        {count === 0 ? null : <Tiles count={count} />}
      </Column>
    );
  return (
    <Section>
      <VStack modifiers={CLEAR_ROW}>
        <Face space={props.space === true} />
      </VStack>
      {count === 0 ? null : (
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
          <Tiles count={count} />
        </VStack>
      )}
    </Section>
  );
}
