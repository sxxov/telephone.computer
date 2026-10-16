import { type } from "arktype";
import { NativeConnection } from "./read-model";

// Media on the device (M3d). The connector mints a local content handle for
// each avatar and message attachment as the source describes it, and fetches
// nothing while it syncs. The app reads one by handle when it is on screen:
// the first read starts one download from the source into the protected
// attachment cache and answers `loading`; when the download ends, a media
// change hint names the handle and the next read answers how it ended.

/** A media handle: the local content URI the connector minted for one avatar or attachment. */
export const MediaHandle = type("string").matching(
  /^mxc:\/\/telephone\.computer\.local\/[0-9a-f]{48}$/,
);
export type MediaHandle = typeof MediaHandle.infer;

// A file URI in the connector's directory is far shorter than this.
const MEDIA_URI_MAX_LENGTH = 4096;

export const ReadMediaRequest = type({
  "+": "reject",
  ...NativeConnection,
  handle: MediaHandle,
});
export type ReadMediaRequest = typeof ReadMediaRequest.infer;

/**
 * How one media read stands. `ready` with the file's URI and media type,
 * kept until the connector reopens or the cache needs the room; `loading`
 * while the source download runs; `unavailable` with why: `too_large`, `gone`
 * (the source no longer has it), `source_offline`, `timed_out`, `unsupported`
 * (no source download for this handle) or `failed`. A read after
 * `unavailable` tries the source again.
 */
export const ReadMediaResponse = type({
  state: "'ready' | 'loading' | 'unavailable'",
  uri: type("string")
    .matching(/^file:\/\/\//)
    .atMostLength(MEDIA_URI_MAX_LENGTH)
    .or("null"),
  mime: type(/^[a-z]{1,32}\/[a-z0-9][a-z0-9.+-]{0,95}$/).or("null"),
  code: type(/^[a-z_]{1,64}$/).or("null"),
});
export type ReadMediaResponse = typeof ReadMediaResponse.infer;

/** A content-free hint that a media read ended; listeners read the handle again. */
export const MediaChange = type({ ...NativeConnection, handle: MediaHandle });
export type MediaChange = typeof MediaChange.infer;

/**
 * Empties the media read cache (M10): every downloaded avatar and attachment
 * file is removed and the bytes freed are reported. Files a send or an upload
 * still needs (U15) are not in the cache and stay, and so does a download in
 * progress. Kept Messenger and Instagram avatar pictures that no contact or
 * chat uses any more are removed too, and counted in the same totals.
 */
export const ClearMediaCacheRequest = type({
  "+": "reject",
  ...NativeConnection,
});
export type ClearMediaCacheRequest = typeof ClearMediaCacheRequest.infer;

const Count = type("number.integer >= 0").atMost(Number.MAX_SAFE_INTEGER);

export const ClearMediaCacheResponse = type({
  freedBytes: Count,
  files: Count,
});
export type ClearMediaCacheResponse = typeof ClearMediaCacheResponse.infer;

/**
 * How much the media read cache holds now (M13): the downloaded avatar and
 * attachment files that Clear removes, so Settings can show the size before
 * the person clears it. Unused kept avatar pictures, which Clear also sweeps
 * once they are older than their grace, are small and not counted.
 */
export const ReadMediaCacheSizeRequest = type({
  "+": "reject",
  ...NativeConnection,
});
export type ReadMediaCacheSizeRequest = typeof ReadMediaCacheSizeRequest.infer;

export const ReadMediaCacheSizeResponse = type({
  bytes: Count,
  files: Count,
});
export type ReadMediaCacheSizeResponse =
  typeof ReadMediaCacheSizeResponse.infer;
