/** A `#RRGGBB` colour as `rgba(r,g,b,alpha)`, for fades, ripples and glass tints. */
export function withAlpha(hex: string, alpha: number): string {
  const match = /^#([0-9a-f]{6})$/iu.exec(hex);
  if (match?.[1] === undefined) throw new Error(`Not a #RRGGBB colour: ${hex}`);
  const value = Number.parseInt(match[1], 16);
  const channels = [value >> 16, (value >> 8) & 0xff, value & 0xff];
  return `rgba(${channels.join(",")},${String(alpha)})`;
}
