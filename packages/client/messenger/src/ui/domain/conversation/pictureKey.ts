/**
 * The key the image cache files a picture under: its file plus its version.
 * The version alone named every photo "0", so all the photos in a conversation
 * shared one cache entry and each drew whichever picture was cached first. The
 * version still changes when a failed file is read again, so it loads anew.
 */
export function pictureCacheKey(uri: string, version?: number): string {
  return `${uri}#${version ?? 0}`;
}
