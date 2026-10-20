const KILOBYTE = 1024;
const MEGABYTE = 1024 * KILOBYTE;

/** One decimal place, and none when it would be ".0": "12", "12.3". */
function oneDecimal(value: number): string {
  return String(Math.round(value * 10) / 10);
}

/** A size a person reads: bytes up to a kilobyte, then kilobytes, then megabytes ("512 B", "12.3 KB", "3.4 MB", "25 MB"). */
export function bytesText(bytes: number): string {
  if (bytes < KILOBYTE) return `${String(bytes)} B`;
  if (bytes < MEGABYTE) return `${oneDecimal(bytes / KILOBYTE)} KB`;
  return `${oneDecimal(bytes / MEGABYTE)} MB`;
}
