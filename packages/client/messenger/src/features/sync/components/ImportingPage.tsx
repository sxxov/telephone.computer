import { Callout, FlowPage, Spinner } from "../../../ui";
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
  if (!imports.ready) return <Spinner label="Checking your chat apps…" />;
  if (imports.apps.length === 0)
    return (
      <Callout
        tone="info"
        title="No chat app is linked yet"
        body="Link one to see its chats here."
      />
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
 * The page of FTUE08, "Importing Chats" (C131): how far each linked app's
 * history has come onto this phone, each with the native progress bar, its
 * counts and phase. It never waits on a Space or the server, and an app that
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
      note={imports.footnote}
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
