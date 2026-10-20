import { Stack } from "expo-router";
import { View } from "react-native";
import { WebView } from "react-native-webview";
import { ActionStack } from "../../../ui/components/BottomAction";
import { BottomDock } from "../../../ui/components/BottomDock";
import { IconTile } from "../../../ui/components/IconTile";
import { Text } from "../../../ui/components/Text";
import { useBarButton, useBarTextButton } from "../../../ui/shell/BarButton";
import { useTheme } from "../../../ui/theme/useTheme";
import { FormRow } from "../../../ui/form/FormRow";
import { FormScreen } from "../../../ui/form/FormScreen";
import { FormSection } from "../../../ui/form/FormSection";
import type { MetaCopy } from "../meta-copy";
import type { WebStep } from "../meta-stage";
import { blockedNotice, type Scheduler } from "../meta-web";
import { useSignInWindow } from "../meta-window";
import { TRY_AGAIN } from "../../../lib/copy";

const NOT_SIGNED_IN =
  "You're not signed in yet. Finish signing in on the page, then tap Done.";

/** The bar's items: the page's host as the title, Cancel on the leading side, Done on the trailing side. */
function WindowBar(
  props: r<{
    host: string;
    busy: boolean;
    onFinish: () => void;
    onCancel: () => void;
  }>,
) {
  const cancel = useBarButton({
    label: "Cancel sign-in",
    icon: "close",
    onPress: props.onCancel,
  });
  const done = useBarTextButton({
    label: "Done",
    disabled: props.busy,
    onPress: props.onFinish,
  });
  return (
    <>
      <Stack.Screen
        options={{
          title: props.host,
          // The first run's bar draws no title on Android (its pages draw
          // theirs large); the sign-in window is not such a page: its bar
          // names the provider's host.
          headerTitle: props.host,
          headerLargeTitleEnabled: false,
          headerTransparent: false,
          headerBackVisible: false,
          gestureEnabled: false,
        }}
      />
      <Stack.Toolbar placement="left">{cancel}</Stack.Toolbar>
      <Stack.Toolbar placement="right">{done}</Stack.Toolbar>
    </>
  );
}

/** A page that did not load: why, in a native form, and Try again under it. */
function LoadFailed(props: r<{ onRetry: () => void }>) {
  return (
    <View style={{ flex: 1 }}>
      <FormScreen>
        <FormSection>
          <FormRow
            leading={<IconTile round icon="offline" />}
            title="The page did not load"
            subtitle="Check your connection, then try again."
          />
        </FormSection>
      </FormScreen>
      <BottomDock>
        <ActionStack primary={{ label: TRY_AGAIN, onPress: props.onRetry }} />
      </BottomDock>
    </View>
  );
}

/**
 * FTUE06 and FTUE07's sign-in (C132): the provider's own login page in a web
 * view inside the app. The person signs in on it, with whatever the provider
 * asks for. This only frames it: the title is the page's host, so the person
 * sees whose page it is; Cancel leaves, and Done finishes when the page does
 * not say so itself.
 *
 * The page is never read or scripted: no script is injected, and nothing typed
 * on it passes through the app. The connector reads the window's cookies on
 * this phone, from the platform's own store, and nothing here sees them. The
 * window keeps its data in the platform's default store, which is where the
 * connector reads it, so it is not private browsing and the cache stays on
 * (react-native-webview switches iOS to a private store for either).
 *
 * Only the sign-in's own pages open: https, on the page's registered domains.
 */
export function MetaSignInWindow(
  props: r<{
    copy: MetaCopy;
    step: WebStep;
    busy: boolean;
    error: string;
    onFinish: () => void;
    onCancel: () => void;
    scheduler?: Scheduler;
  }>,
) {
  const theme = useTheme();
  const page = props.step.web;
  const frame = useSignInWindow(props.step, props.onFinish, props.scheduler);
  const message =
    props.error !== ""
      ? props.error
      : props.step.notice === "not_signed_in"
        ? NOT_SIGNED_IN
        : frame.blocked
          ? blockedNotice(props.copy.name)
          : "";
  return (
    <View style={{ flex: 1, backgroundColor: theme.tokens.background }}>
      <WindowBar
        host={frame.host}
        busy={props.busy}
        onFinish={props.onFinish}
        onCancel={props.onCancel}
      />
      {message !== "" && (
        <View
          accessibilityLiveRegion="polite"
          style={{
            paddingHorizontal: theme.space.xl,
            paddingVertical: theme.space.md,
          }}
        >
          <Text
            role="callout"
            color={props.error === "" ? "mutedForeground" : "failure"}
          >
            {message}
          </Text>
        </View>
      )}
      {frame.failed ? (
        <LoadFailed onRetry={frame.retry} />
      ) : (
        <WebView
          key={frame.reloads}
          testID="meta-sign-in-window"
          source={{ uri: page.url }}
          {...(page.userAgent === undefined
            ? {}
            : { userAgent: page.userAgent })}
          style={{ flex: 1, backgroundColor: theme.tokens.background }}
          // Every address is decided by `admit`, so the OS never hands one to another app.
          originWhitelist={["*"]}
          onShouldStartLoadWithRequest={frame.admit}
          onNavigationStateChange={frame.navigated}
          onError={() => frame.fail(true)}
          onHttpError={(event: r<{ nativeEvent: { statusCode: number } }>) =>
            frame.fail(event.nativeEvent.statusCode >= 500)
          }
          javaScriptEnabled
          domStorageEnabled
          sharedCookiesEnabled={false}
          setSupportMultipleWindows={false}
          allowsBackForwardNavigationGestures
        />
      )}
    </View>
  );
}
