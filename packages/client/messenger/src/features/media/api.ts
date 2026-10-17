import { MediaHandle } from "@common/contracts/native/media";
import { useQuery } from "@tanstack/react-query";
import { createContext, useContext, useMemo, useState } from "react";
import { useReadModel } from "../../native/context";
import { mediaQuery } from "../../native/queries";
import {
  unopenedConnection,
  type ReadConnection,
} from "../../native/read-model";
import { mediaState, type MediaState } from "./labels";

/**
 * Whether the list around a media view is still. Reads start only then, so
 * scrolling past rows starts no source download (M3d); outside a list, reads
 * start at once.
 */
export const MediaReadsOpen = createContext(true);

/** The scroll events of a list, which say when it moves and when it settles. */
export type ScrollHandlers = {
  onScrollBeginDrag: () => void;
  onScrollEndDrag: () => void;
  onMomentumScrollBegin: () => void;
  onMomentumScrollEnd: () => void;
};

/** Whether a list is still, from its own scroll events. */
export function useScrollIdle(): {
  idle: boolean;
  handlers: ScrollHandlers;
} {
  const [idle, setIdle] = useState(true);
  const handlers = useMemo(
    () => ({
      onScrollBeginDrag: () => setIdle(false),
      onScrollEndDrag: () => setIdle(true),
      onMomentumScrollBegin: () => setIdle(false),
      onMomentumScrollEnd: () => setIdle(true),
    }),
    [],
  );
  return { idle, handlers };
}

/**
 * One avatar or attachment, read by its media handle once it is on screen
 * and its list is still, or at once when the person has asked for it
 * (`wanted`). A cached read shows at once, even while scrolling.
 */
export function useMedia(
  connection: r<ReadConnection> | null,
  handle: string | null,
  wanted = false,
): { state: MediaState; retry: () => void; updatedAt: number } {
  const readModel = useReadModel();
  const open = useContext(MediaReadsOpen);
  const valid = handle !== null && MediaHandle.allows(handle);
  const query = useQuery({
    ...mediaQuery(
      readModel,
      connection ?? unopenedConnection("whatsapp"),
      valid ? handle : "",
    ),
    enabled: connection !== null && valid && (open || wanted),
  });
  return {
    state: mediaState(query.data),
    retry: () => void query.refetch(),
    updatedAt: query.dataUpdatedAt,
  };
}

/** A media file shown as an image: whether it drew, and its load events. */
export type MediaImage = {
  readonly state: MediaState;
  /** The file to draw; null until ready, or after it failed twice. */
  readonly uri: string | null;
  readonly drawn: boolean;
  /** Changes when a failed file is read again, so the image loads anew. */
  readonly attempt: number;
  onLoad(): void;
  onError(): void;
};

/**
 * A media file drawn as an image. A file that fails to draw is read once
 * more, since the cache may have let it go (the connector reads it from the
 * source again); after a second failure the placeholder stays.
 */
export function useMediaImage(
  connection: r<ReadConnection> | null,
  handle: string | null,
): MediaImage {
  const media = useMedia(connection, handle);
  const [drawn, setDrawn] = useState<string | null>(null);
  const [failures, setFailures] = useState(0);
  const uri =
    media.state.kind === "ready" && failures < 2 ? media.state.uri : null;
  return {
    state: media.state,
    uri,
    drawn: uri !== null && drawn === uri,
    attempt: failures,
    onLoad: () => setDrawn(uri),
    onError: () => {
      if (failures === 0) media.retry();
      setFailures(failures + 1);
    },
  };
}
