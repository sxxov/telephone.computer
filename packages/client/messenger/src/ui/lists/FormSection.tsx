import { useContext, type ReactNode } from "react";
import { SurfaceContext, resolveSurface } from "../primitives/surfaceContext";
import { useTheme } from "../theme/useTheme";
import { FormSection as NativeSection } from "./native/SectionNative";

export type FormSectionProps = {
  title?: string;
  /** A note under the group. */
  footer?: string;
  /**
   * The group holds text fields (`TextField`), not rows: Android draws
   * Material's outlined fields on the page itself, so the group draws no card
   * around them; iOS's are the form's own rows either way.
   */
  fields?: boolean;
  /**
   * What leads its rows: `avatar` (a person's or a Space's picture) or `glyph` (a symbol, a tile or a logo). Declared by a
   * group whose rows are not `FormRow`s the group can read (a paged list's slots, item components), so an action row in it
   * ("Invite people") takes the column's disc size; left out, it is read from the rows' own `leading`.
   */
  leadingColumn?: "avatar" | "glyph";
  /** Its `FormRow`s, or its `TextField`s with `fields`. */
  children: ReactNode;
};

/**
 * A native group of rows, the look `ListSection` shares. A callout about the
 * group is a `FormBlock` of its own, in the cards' margins, after the group
 * (§0 R-10): a form's rows are native views, so a callout is never one. What its rows hold (an avatar's plate) is drawn on
 * the group's raised step of the surface around it, as a `Row`'s contents are.
 */
export function FormSection(props: r<FormSectionProps>) {
  const theme = useTheme();
  const group = resolveSurface(
    theme,
    useContext(SurfaceContext),
    "raised",
    undefined,
  );
  return (
    <SurfaceContext value={group}>
      <NativeSection {...props} />
    </SurfaceContext>
  );
}
