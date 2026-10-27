import { View } from "react-native";
import {
  FormRow,
  FormScreen,
  FormSection,
  MediaGrid,
  MediaStrip,
  MediaTile,
  type MediaGridProps,
  type MediaPhoto,
  type MediaStripProps,
  type MediaTileProps,
} from "../../index";
import { NOTHING, Variant, Variants } from "../Demo";
import { SAMPLE_PICTURE } from "../sampleImage";

/** A sample photo as a read gives it. */
const PHOTO: MediaPhoto = {
  uri: SAMPLE_PICTURE,
  attempt: 0,
  onLoad: NOTHING,
  onError: NOTHING,
};

/** A video's tile, which names itself. */
const VIDEO: MediaTileProps = {
  label: "Video, 0:42",
  video: true,
  onPress: NOTHING,
};

/** The tile's three faces: a photo, a photo still being read, and a video. */
export function MediaTilePage() {
  return (
    <Variants>
      <Variant name="A photo">
        <View style={{ width: 96 }}>
          <MediaTile label="Photo" photo={PHOTO} onPress={NOTHING} />
        </View>
      </Variant>
      <Variant name="A photo being read">
        <View style={{ width: 96 }}>
          <MediaTile label="Photo" />
        </View>
      </Variant>
      <Variant name="A video">
        <View style={{ width: 96 }}>
          <MediaTile {...VIDEO} />
        </View>
      </Variant>
    </Variants>
  );
}

/** Two tiles of four: the slots the chat lacks stay empty. */
const STRIP: MediaStripProps = {
  children: [
    <MediaTile key="1" label="Photo" photo={PHOTO} onPress={NOTHING} />,
    <MediaTile key="2" {...VIDEO} />,
  ],
};

/**
 * Chat settings' media group: the strip over its row, in a native form as
 * chat settings has it. The row opens a page and adds nothing, so its tile is
 * the neutral one, as the screen draws it (AD2-2). A group's native views
 * live only inside the form's host (outside it SwiftUI crashes and Compose
 * reports a view without its Host).
 */
export function MediaStripPage() {
  return (
    <FormScreen>
      <FormSection>
        <MediaStrip {...STRIP} />
        <FormRow
          title="Media, links and docs"
          leading={{ kind: "tile", icon: "photos" }}
          trailing={{ kind: "value", value: "248", chevron: true }}
          onPress={NOTHING}
        />
      </FormSection>
    </FormScreen>
  );
}

const ITEMS = Array.from({ length: 30 }, (_: unknown, index: number) => ({
  id: String(index),
  video: index % 7 === 3,
}));

type Item = (typeof ITEMS)[number];

const GRID: MediaGridProps<Item> = {
  items: ITEMS,
  keyOf: (item: r<Item>) => item.id,
  tile: (item: r<Item>) =>
    item.video ? (
      <MediaTile {...VIDEO} />
    ) : (
      <MediaTile label="Photo" photo={PHOTO} onPress={NOTHING} />
    ),
};

/** The gallery's grid: thirty tiles, three to a row, a video among them. */
export function MediaGridPage() {
  return <MediaGrid {...GRID} />;
}
