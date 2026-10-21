import type { ReactNode } from "react";
import { ScrollView } from "react-native";
import { ZOOM, pullCloses, type Size } from "./mediaZoom";

/**
 * iOS's zoom: the system's own scroll view, which pinches, pans the zoomed
 * photo and bounces as every iOS app's does. Pulling the photo down past its
 * top, at rest, and letting go closes the viewer.
 */
export function MediaZoomIos(
  props: r<{ size: Size; onClose: () => void; children: ReactNode }>,
) {
  return (
    <ScrollView
      minimumZoomScale={ZOOM.min}
      maximumZoomScale={ZOOM.max}
      bouncesZoom
      centerContent
      alwaysBounceVertical
      showsVerticalScrollIndicator={false}
      showsHorizontalScrollIndicator={false}
      contentInsetAdjustmentBehavior="never"
      contentContainerStyle={props.size}
      onScrollEndDrag={(event) => {
        const { contentOffset, zoomScale } = event.nativeEvent;
        if (pullCloses({ offsetY: contentOffset.y, zoomScale }))
          props.onClose();
      }}
    >
      {props.children}
    </ScrollView>
  );
}
