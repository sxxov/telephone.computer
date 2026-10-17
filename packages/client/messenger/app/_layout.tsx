import * as Sentry from "@sentry/react-native";
import { QueryClientProvider } from "@tanstack/react-query";
import { Stack, useRouter } from "expo-router";
import { useEffect } from "react";
import { StatusBar } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { apiEvents, appApi } from "../src/api/app";
import type { ApiEvent } from "../src/api/client";
import { ApiContext } from "../src/api/context";
import { queryClient } from "../src/api/query";
import { useLocalStores } from "../src/db/stores";
import { accountKeys, useAccount } from "../src/features/account/api";
import { FirstRunGate } from "../src/features/auth/FirstRunGate";
import { firstRun } from "../src/features/auth/first-run";
import { useChangeFeed } from "../src/features/change-feed/api";
import { useReadModelChanges } from "../src/features/chats/api";
import { useOutboxDelivery } from "../src/features/composer/api";
import { useLinkedAccounts } from "../src/features/connections/api";
import { JoinPendingInvite } from "../src/features/groups/components/JoinPendingInvite";
import { GROUP_SCREENS } from "../src/features/groups/steps";
import { usePushRegistration } from "../src/features/push/api";
import { useDeviceSync, useSyncStatusChanges } from "../src/features/sync/api";
import {
  useReportSetupStuck,
  useReportSpaceFact,
  useSetupStatus,
} from "../src/features/sync/setup";
import { findFact } from "../src/features/sync/setup-status";
import { appReadModel } from "../src/native/app";
import { ReadModelContext } from "../src/native/context";
import { sentryOptions } from "../src/sentry";
import { ShellStack } from "../src/ui/shell/ShellStack";
import { holdSplashUntil } from "../src/ui/splash";
import {
  BAR_SYMBOLS,
  BAR_SYMBOL_SIZE,
  loadSymbolFont,
  warmNativeSymbols,
} from "../src/ui/symbols";
import { useTheme } from "../src/ui/theme/useTheme";

// Errors only, scrubbed (C111); without a DSN there is no init.
const sentry = sentryOptions(
  process.env.EXPO_PUBLIC_SENTRY_DSN_MESSENGER,
  __DEV__ ? "development" : "production",
);
if (sentry !== undefined) Sentry.init(sentry);

// The splash stays up until the Material Symbols font is loaded, so Android icons
// are drawn from the first frame instead of popping in as their rows mount. This
// runs when the module loads, before expo-router asks the splash to stay up. A
// failure is reported, and the splash hides anyway.
void holdSplashUntil(loadSymbolFont(), (error: unknown) =>
  Sentry.captureException(error),
);

/** A route drawn as a sheet: it brings its own dim, so the screen below shows through. */
const SHEET = {
  headerShown: false,
  presentation: "transparentModal",
  animation: "slide_from_bottom",
  contentStyle: { backgroundColor: "transparent" },
} as const;

/** The screens that use the platform's own header, by route and title (M14). */
const HEADER_SCREENS = [
  { name: "chat-gallery/[chatKey]", title: "Media, Links and Docs" },
  { name: "message-info", title: "Message Info" },
  { name: "forward", title: "Forward To" },
  { name: "chat-starred/[chatKey]", title: "Starred Messages" },
] as const;

/** The route of each, as an element, for the stack to list. */
function headerScreens() {
  return HEADER_SCREENS.map((screen) => (
    <Stack.Screen
      key={screen.name}
      name={screen.name}
      options={{ title: screen.title }}
    />
  ));
}

// A session the API ended (401) opens the first run's welcome screen, where
// the person signs in again; an app below the API's minimum version (426)
// opens the update screen.
function ApiNavigation() {
  const router = useRouter();
  useEffect(
    () =>
      apiEvents.subscribe((event: r<ApiEvent>) => {
        if (event.kind === "session_ended") {
          void queryClient.invalidateQueries({ queryKey: accountKeys.all });
          firstRun.begin();
          router.navigate("/onboarding");
          return;
        }
        router.navigate({
          pathname: "/update",
          params: { minVersion: event.minVersion },
        });
      }),
    [router],
  );
  return null;
}

// Native change events invalidate the chat list and timelines they name.
function ReadModelChanges() {
  useReadModelChanges();
  return null;
}

// Sends waiting for a connection go out whichever screen is open.
function OutboxDelivery() {
  const stores = useLocalStores();
  const linked = useLinkedAccounts();
  useOutboxDelivery(stores.data?.drafts, linked.accounts);
  return null;
}

// The Go sync service runs for every open connection, linked or not, while
// signed in; it keeps the setup checklist, and its status hints refresh the
// status the screens show. The app reports the facts it owns (push, Space,
// first suggestion) to it. On Android the phone also registers for background
// notifications, again whenever the device registered fact turns done.
function DeviceSync() {
  const linked = useLinkedAccounts();
  const account = useAccount();
  const signedIn =
    account.data?.kind === "signed_in" ? account.data.userId : null;
  useDeviceSync(linked.connections, linked.accounts, signedIn);
  useSyncStatusChanges();
  const setup = useSetupStatus();
  useReportSetupStuck(setup.facts);
  useReportSpaceFact();
  usePushRegistration(
    linked.connections,
    linked.accounts,
    signedIn,
    findFact(setup.facts, "device_registered")?.state === "done",
  );
  return null;
}

// The account's change feed is read at start and on return to the foreground
// (C120): changes made on other devices or by other members reach this phone.
function ChangeFeed() {
  useChangeFeed();
  return null;
}

// The bar's icons follow the system appearance: dark on the light page, light on
// the dark one.
function AppStatusBar() {
  const theme = useTheme();
  return (
    <StatusBar
      barStyle={theme.scheme === "dark" ? "light-content" : "dark-content"}
    />
  );
}

// The symbols bars and toolbars draw are drawn once at start (Android), in the
// bar's colour, so the first bar finds its icons drawn.
function WarmBarSymbols() {
  const color = useTheme().colors.label;
  useEffect(() => {
    void warmNativeSymbols(BAR_SYMBOLS, BAR_SYMBOL_SIZE, color);
  }, [color]);
  return null;
}

function RootLayout() {
  return (
    <ApiContext value={appApi}>
      <ReadModelContext value={appReadModel}>
        <QueryClientProvider client={queryClient}>
          <SafeAreaProvider>
            <AppStatusBar />
            <WarmBarSymbols />
            <ApiNavigation />
            <FirstRunGate />
            <ReadModelChanges />
            <OutboxDelivery />
            <DeviceSync />
            <ChangeFeed />
            <JoinPendingInvite />
            <ShellStack>
              <Stack.Screen
                name="index"
                options={{ headerShown: false, title: "Chats" }}
              />
              {/* The title also labels the back button of the next screen. */}
              <Stack.Screen
                name="chats/index"
                options={{ headerShown: false, title: "Chats" }}
              />
              <Stack.Screen
                name="chats/[chatKey]"
                options={{ title: "Chat" }}
              />
              {/* Chat settings draw their own header. */}
              <Stack.Screen
                name="chat-settings/[chatKey]"
                options={{ headerShown: false, title: "Chat Settings" }}
              />
              {headerScreens()}
              {/* Search and Sources are sheets over the screen behind them. */}
              <Stack.Screen name="search/index" options={SHEET} />
              <Stack.Screen name="memories/sources" options={SHEET} />
              <Stack.Screen
                name="memories/group"
                options={{ title: "Shared memories" }}
              />
              {/* The new Space flow and the Space screen bring their own headers. */}
              {GROUP_SCREENS.map((name: string) => (
                <Stack.Screen
                  key={name}
                  name={name}
                  options={{ headerShown: false }}
                />
              ))}
              {/* A Space invite link opens here, draws its own header and hands on to the Space. */}
              <Stack.Screen
                name="join/[token]"
                options={{ headerShown: false, title: "Join a Space" }}
              />
              <Stack.Screen
                name="settings/index"
                options={{ headerShown: false, title: "Settings" }}
              />
              {/* The first run and linking a chat app: each page draws its own header. */}
              <Stack.Screen
                name="onboarding"
                options={{ headerShown: false }}
              />
              <Stack.Screen name="update" options={{ title: "Update" }} />
              {/* The UI primitives, for developers; it brings its own header. */}
              <Stack.Screen
                name="ui-catalogue"
                options={{ headerShown: false, title: "UI Catalogue" }}
              />
            </ShellStack>
          </SafeAreaProvider>
        </QueryClientProvider>
      </ReadModelContext>
    </ApiContext>
  );
}

export default Sentry.wrap(RootLayout);
