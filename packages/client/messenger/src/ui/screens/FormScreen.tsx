import { useContext, type ReactNode } from "react";
import { ActionArea, type ActionAreaProps } from "../controls/ActionArea";
import { FormProfile } from "./FormProfile";
import { FormProfileSkeleton } from "../patterns/ProfileSkeleton";
import type { ProfileHeaderProps } from "../patterns/ProfileHeader";
import { ActionAreaScope, useActionAreaInset } from "../controls/actionInset";
import { FormPlain } from "./form/FormPlain";
import { FormScreen as NativeForm } from "./form/NativeForm";
import { SurfaceContext } from "../primitives/surfaceContext";
import type { Theme } from "../theme/theme";
import { useTheme } from "../theme/useTheme";
import { HeaderBar } from "./header/HeaderBar";
import { HeaderContent } from "./header/HeaderContent";
import { leadTrack, useHeaderState } from "./header/state";
import type { ScreenHeaderProps } from "./header/types";
import { pageColor } from "./surfaces";

export type FormScreenProps = {
  /** The page's header stack; a form inside a `SheetScreen` takes the sheet's title instead and has none. */
  header?: ScreenHeaderProps;
  /**
   * A person's, chat's or account's header as the form's first block: the
   * photo, name and subtitle, and its actions under them (`ProfileHeader`,
   * §0 R-13), drawn the way a native form holds them.
   */
  profile?: ProfileHeaderProps;
  /**
   * The profile is still being read (OWN-6, T13): its placeholder takes its place, the face and the row of action tiles
   * at their final size, so the profile that replaces it moves nothing. Ignored once `profile` is given.
   */
  profileSkeleton?: { space?: boolean; actions?: number };
  /** Its `FormSection`s. */
  children: ReactNode;
  action?: ActionAreaProps;
};

/** A form with no header of its own: the header hooks still run, with nothing to draw. */
const NO_HEADER: ScreenHeaderProps = { title: "", display: "inline" };

/**
 * Whether the header has anything to draw in the form's content: on Android
 * the large title, the search and the pills; on iOS (whose bar draws the
 * title and the search) the pills.
 */
function hasLead(theme: r<Theme>, header: r<ScreenHeaderProps>): boolean {
  if (header.filters !== undefined) return true;
  if (theme.platform === "ios") return false;
  return header.display !== "inline" || header.search !== undefined;
}

/** The form inside its action area's scope, so its end reads the area's room. */
function FormBody(props: r<FormScreenProps>) {
  const theme = useTheme();
  const area = useActionAreaInset();
  const header = props.header ?? NO_HEADER;
  const state = useHeaderState(header);
  // A form inside a sheet is on the sheet's modal base.
  const scope = useContext(SurfaceContext).scope;
  const page = pageColor(theme, scope === "modal" ? "modal" : "page");
  const form = (
    <>
      <NativeForm
        {...(props.action === undefined ? {} : { bottomInset: area })}
      >
        {props.header !== undefined && hasLead(theme, props.header) ? (
          <FormPlain lead track={leadTrack(state)}>
            <HeaderContent header={props.header} state={state} inForm />
          </FormPlain>
        ) : null}
        {props.profile === undefined ? (
          props.profileSkeleton === undefined ? null : (
            <FormProfileSkeleton {...props.profileSkeleton} />
          )
        ) : (
          <FormProfile {...props.profile} />
        )}
        {props.children}
      </NativeForm>
      {props.action === undefined ? null : <ActionArea {...props.action} />}
    </>
  );
  // The bar's views come after the form, never before it (see `HeaderBar`).
  return props.header === undefined ? (
    form
  ) : (
    <HeaderBar header={props.header} state={state} page={page}>
      {form}
    </HeaderBar>
  );
}

/**
 * A settings or details page of native groups (C132: SwiftUI's `Form` on
 * iOS, Material list groups on Android), under its header stack, with its
 * surface context, insets and bottom action. The groups take the ladder of
 * the context around the form (`SurfaceContext`), so a form in a sheet is on
 * the modal pairs by itself. On Android the large title is the form's first
 * block in `screenTitle`; the native list reports no scroll, so it scrolls
 * away with the groups and the toolbar keeps no title, as first-run forms
 * have it.
 */
export function FormScreen(props: r<FormScreenProps>) {
  return (
    <ActionAreaScope>
      <FormBody {...props} />
    </ActionAreaScope>
  );
}
