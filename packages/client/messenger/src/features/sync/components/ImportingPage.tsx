import { IconTile } from "../../../ui/components/IconTile";
import { FirstRunPage } from "../../../ui/shell/FirstRunPage";
import { FormRow } from "../../../ui/form/FormRow";
import { FormSection } from "../../../ui/form/FormSection";
import { FirstRunFormIntro } from "../../auth/components/FirstRunIntro";
import type { PhoneImports } from "../phone-import";
import { ImportAppView } from "./ImportAppView";

type ImportingPageProps = {
  imports: r<PhoneImports>;
  /** Continue, or Done once everything is imported. */
  onContinue: () => void;
  /** With no app linked: back to link one. */
  onLinkApp: () => void;
};

/** The apps' imports, or what stands in their place: the first read, or no linked app. */
function Body(props: r<Pick<ImportingPageProps, "imports">>) {
  const { imports } = props;
  if (!imports.ready)
    return (
      <FormSection>
        <FormRow busy title="Checking your chat apps…" />
      </FormSection>
    );
  if (imports.apps.length === 0)
    return (
      <FormSection>
        <FormRow
          leading={<IconTile round icon="info" />}
          title="No chat app is linked yet"
          subtitle="Link one to see its chats here."
        />
      </FormSection>
    );
  return (
    <>
      {imports.apps.map((app) => (
        <ImportAppView key={app.network} app={app} />
      ))}
    </>
  );
}

/**
 * The page of FTUE08, "Importing Chats" (C131), a native form: how far each
 * linked app's history has come onto this phone, each in the system's progress
 * view with its counts and phase. It never waits on a Space or the server, and
 * an app that is stuck past its budget shows the reason and the fix. The
 * person can go on at once: the import keeps running behind the app. Its words
 * and note take the size and place of the earlier pages' (DR-03): the intro
 * under the bar, and the note as a form footer.
 */
export function ImportingPage(props: r<ImportingPageProps>) {
  const { imports } = props;
  const none = imports.ready && imports.apps.length === 0;
  return (
    <FirstRunPage
      title={imports.title}
      actions={{
        primary: { label: imports.primaryLabel, onPress: props.onContinue },
        ...(none
          ? {
              secondary: { label: "Link a chat app", onPress: props.onLinkApp },
            }
          : {}),
      }}
      form={
        <>
          <FirstRunFormIntro subtitle={imports.subtitle} />
          <Body imports={imports} />
          {/* A section of no rows: the note sits where the other pages' footers do. */}
          <FormSection footer={imports.footnote}>{null}</FormSection>
        </>
      }
    />
  );
}
