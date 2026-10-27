import { Callout, FlowPage, FormBlock, Spinner } from "../../../ui";
import type { PhoneImports } from "../phone-import";
import { ImportGroup } from "./ImportGroup";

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
      <FormBlock>
        <Spinner label="Checking your chat apps…" />
      </FormBlock>
    );
  if (imports.apps.length === 0)
    return (
      <FormBlock>
        <Callout
          tone="info"
          title="No chat app is linked yet"
          body="Link one to see its chats here."
        />
      </FormBlock>
    );
  // The footnote is about the apps' group, so it is the group's footer (AD0-76).
  return <ImportGroup apps={imports.apps} footer={imports.footnote} />;
}

/**
 * The page of FTUE08, "Importing Chats" (C131), a native form like Link
 * Your Chat Apps: how far each linked app's history has come onto this
 * phone, one row per app with its phase and counts and the native bar while
 * it runs (AD0-77). It never waits on a Space or the server, and an app that
 * is stuck past its budget shows the reason and the fix. The person can go
 * on at once: the import keeps running behind the app.
 */
export function ImportingPage(props: r<ImportingPageProps>) {
  const { imports } = props;
  const none = imports.ready && imports.apps.length === 0;
  return (
    <FlowPage
      title={imports.title}
      subtitle={imports.subtitle}
      form
      {...(none ? { note: imports.footnote } : {})}
      action={{
        primary: { label: imports.primaryLabel, onPress: props.onContinue },
        ...(none
          ? {
              secondary: { label: "Link a chat app", onPress: props.onLinkApp },
            }
          : {}),
      }}
    >
      <Body imports={imports} />
    </FlowPage>
  );
}
