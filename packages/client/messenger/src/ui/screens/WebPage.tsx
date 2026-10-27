import { Stack as Router } from "expo-router";
import { View, useWindowDimensions, type ColorValue } from "react-native";
import { WebView } from "react-native-webview";
import { useBarActions } from "../controls/BarActions";
import { Callout } from "../feedback/Callout";
import { EmptyState } from "../lists/EmptyState";
import { SurfaceContext } from "../primitives/surfaceContext";
import type { Action } from "../primitives/vocabulary";
import { screenMargin } from "../theme/layout";
import { useTheme } from "../theme/useTheme";
import { pageColor, pageSurface } from "./surfaces";

/** An address the page asks to open, as the web view hands it over. */
type LoadRequest = { url: string; isTopFrame?: boolean };
/** Where the page has got to. */
type Navigation = { url: string; loading: boolean };

export type WebPageProps = {
  /** The bar's title: the page's host, so the person sees whose page it is. */
  title: string;
  /** The page, and the browser it is asked as when the site needs one. */
  source: { url: string; userAgent?: string };
  /** Bumped to load the page afresh. */
  reloads: number;
  /** The bar's leading action, which leaves the page: drawn as the close glyph. */
  close: Action;
  /** The bar's one primary action, at its trailing side: "Done". */
  done: Action;
  /** A line over the page, in the error tone for a fault of ours. */
  notice?: { text: string; tone?: "default" | "destructive" };
  /** The page did not load: why, and the way to try again, in its place. */
  failed?: { title: string; body: string; action: Action };
  /** Whether an address may open in the page; nothing else decides. */
  admit: (request: r<LoadRequest>) => boolean;
  onNavigated: (navigation: r<Navigation>) => void;
  /** The page did not load: `true` when the fault is the connection's or the server's. */
  onLoadError: (didNotLoad: boolean) => void;
  testID?: string;
};

/**
 * The bar: the host as an inline title, the close glyph leading, Done
 * trailing; the back button and swipe give way. It is opaque, over a page that
 * is not scrolled under it, so it takes the page's own tone, with no divider
 * (AD0-51): the system's white bar over a grey page read as a stray band.
 */
function WebBar(
  props: r<
    Pick<WebPageProps, "title" | "close" | "done"> & { page: ColorValue }
  >,
) {
  const actions = useBarActions({
    leading: { ...props.close, icon: "close" },
    trailing: [{ ...props.done, emphasis: "primary" }],
  });
  return (
    <>
      <Router.Screen
        options={{
          title: props.title,
          headerTitle: props.title,
          headerLargeTitleEnabled: false,
          headerTransparent: false,
          // The page tone is a theme role; the navigator only reads it.
          headerStyle: { backgroundColor: props.page as string },
          headerShadowVisible: false,
          headerBackVisible: false,
          gestureEnabled: false,
        }}
      />
      {actions}
    </>
  );
}

/**
 * Someone else's page inside the app (a provider's own sign-in, C132): the
 * bar names its host, a close glyph leaves and Done finishes; a notice can
 * sit over the page, and a page that did not load says so with a way to
 * try again. The page is never read or scripted: no script is injected, it
 * keeps the platform's default store (not private browsing, cache on), and
 * every address it asks for is decided by `admit`, so the system never
 * hands one to another app.
 */
export function WebPage(props: r<WebPageProps>) {
  const theme = useTheme();
  const page = pageColor(theme, "page");
  const margin = screenMargin(
    theme.layout.screenMargins,
    useWindowDimensions().width,
  ).list;
  const { source } = props;
  return (
    <SurfaceContext value={pageSurface(theme, "page")}>
      <View style={{ flex: 1, backgroundColor: page }}>
        <WebBar
          title={props.title}
          close={props.close}
          done={props.done}
          page={page}
        />
        {props.notice === undefined ? null : (
          <View
            style={{
              paddingHorizontal: margin,
              paddingVertical: theme.layout.item,
            }}
          >
            <Callout
              tone={
                props.notice.tone === "destructive" ? "destructive" : "default"
              }
              body={props.notice.text}
            />
          </View>
        )}
        {props.failed === undefined ? (
          <WebView
            key={props.reloads}
            {...(props.testID === undefined ? {} : { testID: props.testID })}
            source={{ uri: source.url }}
            {...(source.userAgent === undefined
              ? {}
              : { userAgent: source.userAgent })}
            style={{ flex: 1, backgroundColor: page }}
            originWhitelist={["*"]}
            onShouldStartLoadWithRequest={props.admit}
            onNavigationStateChange={props.onNavigated}
            onError={() => props.onLoadError(true)}
            onHttpError={(event: r<{ nativeEvent: { statusCode: number } }>) =>
              props.onLoadError(event.nativeEvent.statusCode >= 500)
            }
            javaScriptEnabled
            domStorageEnabled
            sharedCookiesEnabled={false}
            setSupportMultipleWindows={false}
            allowsBackForwardNavigationGestures
          />
        ) : (
          <EmptyState
            state="failed"
            icon="offline"
            title={props.failed.title}
            body={props.failed.body}
            action={props.failed.action}
          />
        )}
      </View>
    </SurfaceContext>
  );
}
