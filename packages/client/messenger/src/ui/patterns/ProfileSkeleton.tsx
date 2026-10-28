import { Animated, View, useWindowDimensions } from "react-native";
import { useRaisedFill } from "../controls/look";
import { Shimmer } from "../feedback/Shimmer";
import { Skeleton } from "../feedback/Skeleton";
import { SHAPE_OF } from "../theme/expressive";
import { screenMargin } from "../theme/layout";
import { useFormSurface } from "../lists/native/level";
import { useGlyphBox } from "../primitives/iconSize";
import { useTheme } from "../theme/useTheme";
import type { ActionTile } from "./ActionTiles";
import type { ProfileHeaderProps } from "./ProfileHeader";

type ProfileSkeletonProps = {
  /** The header is a Space's: on Android its placeholder is the Space icon's cookie, as the icon is. */
  space?: boolean;
  /** How many action tiles the header will have (a Space's: Invite, Share and so on; none draws no row). */
  actions?: number;
  /** The real tiles' height once they have laid out under the cover (iOS): the skeleton's tiles are exactly that tall, at any text size. */
  tileHeight?: number;
  /** Which tiles wait on the read (C146), in order: only these carry ink; the others are drawn whole and left clear. All wait when it is not given. */
  waiting?: readonly boolean[];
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
function TileSkeleton(props: r<{ height?: number }>) {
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
        // iOS: the real tile's system glass is drawn from the first frame under the ink, so the skeleton draws no card of its own (the cover's material is the tile's).
        ...(theme.platform === "ios" ? {} : { backgroundColor: raised }),
        ...(props.height === undefined ? {} : { height: props.height }),
      }}
    >
      <Skeleton.Circle size={glyph} />
      <Skeleton.Line textStyle="supporting" width="70%" native />
    </View>
  );
}

/** The tiles' row: equal shares of the width, the gap the real row has. A tile that does not wait keeps its share, clear: the real tile is drawn whole under it. */
function TilesSkeleton(
  props: r<{ count: number; height?: number; waiting?: readonly boolean[] }>,
) {
  const theme = useTheme();
  return (
    <View style={{ flexDirection: "row", gap: theme.layout.item }}>
      {Array.from({ length: props.count }, (_, index: number) =>
        props.waiting?.[index] === false ? (
          <View key={index} style={{ flex: 1 }} />
        ) : (
          <TileSkeleton
            key={index}
            {...(props.height === undefined ? {} : { height: props.height })}
          />
        ),
      )}
    </View>
  );
}

/**
 * `ProfileHeader`'s placeholder in a plain page (OWN-6, T13): the face, then
 * the row of tiles, under one shimmer of its own (a screen that wraps its
 * placeholders in a `Shimmer` sweeps them with it).
 */
function ProfileHeaderSkeletonView(props: r<ProfileSkeletonProps>) {
  const theme = useTheme();
  const count = props.actions ?? 0;
  return (
    <Shimmer label="Loading">
      <View style={{ alignItems: "center" }}>
        <ProfileFaceSkeleton space={props.space === true} />
        {count === 0 ? null : (
          <View style={{ alignSelf: "stretch", marginTop: theme.spacing[4] }}>
            <TilesSkeleton
              count={count}
              {...(props.waiting === undefined
                ? {}
                : { waiting: props.waiting })}
            />
          </View>
        )}
      </View>
    </Shimmer>
  );
}

/** One no-break space: a line of text at its own style, which no screen reader reads. */
const STAND_IN = "\u00A0";

/** A stand-in tile has no press. */
const IGNORE = () => undefined;

/**
 * The props of a profile that is still being read (OWN-6, T13): blank words, a
 * Space's icon, and one stand-in tile per action, so the profile block
 * (`FormScreen profile`) has its real height from the first frame and the
 * profile that replaces these changes nothing. `FormProfile` draws
 * `ProfileCover` over it while `pending`.
 */
export function pendingProfile(
  shape: r<
    Omit<ProfileSkeletonProps, "actions" | "waiting"> & {
      /**
       * How many stand-in tiles the header will have, all waiting; or the tiles themselves, for a header whose actions do
       * not wait on the read (Invite, Share): they are the real tiles from the first frame, so they never change.
       */
      actions?: number | readonly ActionTile[];
    }
  >,
): ProfileHeaderProps {
  return {
    name: STAND_IN,
    subtitle: STAND_IN,
    pending: true,
    ...(shape.space === true
      ? { spaceLook: { icon: "space" as const, tone: 0 } }
      : {}),
    actions:
      typeof shape.actions === "object"
        ? [...shape.actions]
        : Array.from({ length: shape.actions ?? 0 }, (_, index) => ({
            key: `pending-${String(index)}`,
            label: STAND_IN,
            icon: "invite" as const,
            onPress: IGNORE,
            pending: true,
          })),
  };
}

/** Which part of the profile block a cover is over: all of it (one Android item), or its face row, or its tiles row (iOS rows). */
export type ProfilePart = "all" | "face" | "tiles";

/**
 * The profile's skeleton, drawn over the profile block (OWN-6, T13): the face,
 * the tiles, or both, in the block's own geometry (the face's room above, the
 * gap before the tiles) on the page's colour, so it hides the stand-ins under
 * it whole. It stays whole while the platform draws the profile that replaces
 * them and then fades out (`opacity`); one shimmer sweeps it with the rows'.
 */
function ProfileCover(
  props: r<{
    shape: ProfileSkeletonProps;
    part: ProfilePart;
    opacity: Animated.Value;
  }>,
) {
  const theme = useTheme();
  const { base } = useFormSurface();
  const { width } = useWindowDimensions();
  const count = props.shape.actions ?? 0;
  const { part } = props;
  // iOS: a hosted view is laid out at the window's width, not its row's, and sits at the row's leading edge, so a centred disc
  // was drawn half a margin to the right of the photo it stands for. The cover is the row's own width (the window less the
  // list margins, as `FormCustom` lays the face out), so the disc, the bars and the tiles are where the real ones are.
  const room =
    theme.platform === "ios"
      ? {
          width:
            width - 2 * screenMargin(theme.layout.screenMargins, width).list,
        }
      : {};
  return (
    // One offscreen layer, composited at the fade's opacity: the page-tone fill and the tiles' cards drawn each at the opacity would blend over each other (the tiles dipped to 22 on 28).
    <Animated.View
      needsOffscreenAlphaCompositing
      style={{
        flexGrow: 1,
        // The tiles' cover on iOS has no fill: the glass under it shows from the first frame.
        ...(theme.platform === "ios" && part === "tiles"
          ? {}
          : { backgroundColor: base }),
        opacity: props.opacity,
        ...room,
      }}
    >
      <Shimmer {...(part === "tiles" ? {} : { label: "Loading" })}>
        {part === "tiles" ? null : (
          <View style={{ paddingTop: theme.spacing[4] }}>
            <ProfileFaceSkeleton space={props.shape.space === true} />
          </View>
        )}
        {part === "face" || count === 0 ? null : (
          <View
            style={{
              marginTop: part === "all" ? theme.spacing[4] : 0,
            }}
          >
            <TilesSkeleton
              count={count}
              {...(props.shape.tileHeight === undefined
                ? {}
                : { height: props.shape.tileHeight })}
              {...(props.shape.waiting === undefined
                ? {}
                : { waiting: props.shape.waiting })}
            />
          </View>
        )}
      </Shimmer>
    </Animated.View>
  );
}

/**
 * `ProfileHeader`'s placeholder in a plain page, and, as `ProfileHeaderSkeleton.Cover`, the skeleton `FormProfile`
 * draws over a native form's header while it is read.
 */
export const ProfileHeaderSkeleton = Object.assign(ProfileHeaderSkeletonView, {
  Cover: ProfileCover,
});
