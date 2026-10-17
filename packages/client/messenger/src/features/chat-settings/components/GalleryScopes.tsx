import type {
  GalleryCounts,
  GalleryTab,
} from "@common/contracts/native/gallery";
import { SegmentedControl } from "../../../ui/components/SegmentedControl";
import { useTheme } from "../../../ui/theme/useTheme";
import { GALLERY_TABS, tabTitle } from "../gallery";

export type GalleryScopesProps = {
  tab: GalleryTab;
  /** The size of the three shelves; null before the first read, when each is named without a count. */
  counts: r<GalleryCounts> | null;
  onSelect: (tab: GalleryTab) => void;
};

/**
 * The gallery's scope: Media, Links or Docs, each with how many it holds, in
 * the platform's own segmented control (the system's on iOS, Material 3's on
 * Android), above the shelf it picks.
 */
export function GalleryScopes(props: r<GalleryScopesProps>) {
  const theme = useTheme();
  return (
    <SegmentedControl
      label="Show"
      options={GALLERY_TABS.map((each: GalleryTab) => ({
        key: each,
        label: tabTitle(each, props.counts),
      }))}
      selected={props.tab}
      onSelect={(key: string) =>
        props.onSelect(
          GALLERY_TABS.find((each: GalleryTab) => each === key) ?? props.tab,
        )
      }
      layout={{
        marginHorizontal: theme.space.lg,
        marginVertical: theme.space.md,
      }}
    />
  );
}
