/**
 * Where an app below the API's minimum version goes to update: this build's
 * store listing, from the build's own settings (`EXPO_PUBLIC_STORE_URL_IOS`
 * and `EXPO_PUBLIC_STORE_URL_ANDROID`, owner inputs at publication, C129). An
 * unset, malformed or non-HTTPS value is no listing: the update screen then
 * hides its Update button and says why, rather than failing to open a link.
 */
export function storeListingUrl(configured: string | undefined): string | null {
  const text = configured?.trim() ?? "";
  if (text === "") return null;
  try {
    const url = new URL(text);
    return url.protocol === "https:" &&
      url.username === "" &&
      url.password === ""
      ? url.href
      : null;
  } catch (error) {
    if (error instanceof TypeError) return null;
    throw error;
  }
}
