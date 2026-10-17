import { View } from "react-native";
import { ActivityLabel } from "../../../ui/components/ActivityLabel";
import { IconTile } from "../../../ui/components/IconTile";
import { ListGroup } from "../../../ui/components/ListGroup";
import { ListRow } from "../../../ui/components/ListRow";
import { Text } from "../../../ui/components/Text";
import { FirstRunPage } from "../../../ui/shell/FirstRunPage";
import { useTheme } from "../../../ui/theme/useTheme";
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
  if (!imports.ready) return <ActivityLabel label="Checking your chat apps…" />;
  if (imports.apps.length === 0)
    return (
      <ListGroup inset="icon">
        <ListRow
          leading={<IconTile round icon="info" />}
          title="No chat app is linked yet"
          subtitle="Link one to see its chats here."
        />
      </ListGroup>
    );
  return (
    <ListGroup inset="app">
      {imports.apps.map((app) => (
        <ImportAppView key={app.network} app={app} />
      ))}
    </ListGroup>
  );
}

/**
 * The page of FTUE08, "Importing Chats" (C131): how far each linked app's
 * history has come onto this phone, each in a native progress view with its
 * counts and phase. It never waits on a Space or the server, and an app that
 * is stuck past its budget shows the reason and the fix. The person can go on
 * at once: the import keeps running behind the app.
 */
export function ImportingPage(props: r<ImportingPageProps>) {
  const theme = useTheme();
  const { imports } = props;
  const none = imports.ready && imports.apps.length === 0;
  return (
    <FirstRunPage
      title={imports.title}
      subtitle={imports.subtitle}
      actions={{
        primary: { label: imports.primaryLabel, onPress: props.onContinue },
        ...(none
          ? {
              secondary: { label: "Link a chat app", onPress: props.onLinkApp },
            }
          : {}),
      }}
    >
      <Body imports={imports} />
      <View
        style={{ marginTop: theme.space.sm, paddingHorizontal: theme.space.xs }}
      >
        <Text role="caption" color="mutedForeground">
          {imports.footnote}
        </Text>
      </View>
    </FirstRunPage>
  );
}
