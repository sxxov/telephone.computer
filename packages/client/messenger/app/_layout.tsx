import * as Sentry from "@sentry/react-native";
import { QueryClientProvider } from "@tanstack/react-query";
import {
  Stack,
  useRouter,
  type NativeStackNavigationOptions as BarOptions,
} from "expo-router";
import { useEffect } from "react";
import { KeyboardProvider } from "react-native-keyboard-controller";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { apiEvents, appApi } from "../src/api/app";
import type { ApiEvent } from "../src/api/client";
import { ApiContext } from "../src/api/context";
import { queryClient } from "../src/api/query";
import { useLocalStores } from "../src/db/stores";
import { accountKeys, useAccount } from "../src/features/account/api";
import { SIGN_IN_SHEET } from "../src/features/account/components/settings/sign-in-sheet";
import { FirstRunGate } from "../src/features/auth/FirstRunGate";
import { firstRun } from "../src/features/auth/first-run";
import { useChangeFeed } from "../src/features/change-feed/api";
import { useReadModelChanges } from "../src/features/chats/api";
import { useOutboxDelivery } from "../src/features/composer/api";
import { useLinkedAccounts } from "../src/features/connections/api";
import { JoinPendingInvite } from "../src/features/groups/components/JoinPendingInvite";
import { flowPresentation } from "../src/features/groups/steps";
import { MEDIA_VIEWER } from "../src/features/media/routes";
import { SOURCES_SHEET } from "../src/features/memories/sources-sheet";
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
import { DialogHost, PickerHost, SnackbarHost } from "../src/ui";
import { ShellStack, useBar } from "../src/ui/shell/ShellStack";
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

/**
 * The screens that use the platform's own header, by route and title (M14).
 * The lists opened from chat settings keep its look (`grouped`: Google's
 * Settings look on Android, DR-08), and so does Forward To, a list of chats
 * whose grey avatars read on its lighter segments.
 */
const HEADER_SCREENS = [
  {
    name: "chat-gallery/[chatKey]",
    title: "Media, Links and Docs",
    form: true,
  },
  { name: "message-info", title: "Message Info", form: false },
  { name: "forward", title: "Forward To", form: true },
  { name: "chat-starred/[chatKey]", title: "Starred Messages", form: true },
] as const;

/** The route of each, as an element, for the stack to list: the lists that scroll under the iOS bar take `form` (`grouped` on Android). */
function headerScreens(form: r<BarOptions>) {
  return HEADER_SCREENS.map((screen) => (
    <Stack.Screen
      key={screen.name}
      name={screen.name}
      options={{
        title: screen.title,
        // The stack's options type is mutable but expo-router only reads it.
        ...(screen.form ? (form as BarOptions) : {}),
      }}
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

// The symbols bars and toolbars draw are drawn once at start (Android), in the
// bar's colour, so the first bar finds its icons drawn.
function WarmBarSymbols() {
  const color = useTheme().tokens.foreground;
  useEffect(() => {
    void warmNativeSymbols(BAR_SYMBOLS, BAR_SYMBOL_SIZE, color);
  }, [color]);
  return null;
}

// The app's screens. Chats, the conversation, the update screen and the Space
// routes use the platform's own bar (C132): the route says what is the same
// every time (its title, a large title, a transparent bar over the list) and
// the screen sets what depends on its data (the conversation's title view, bar
// items), so the header is declared in one place and never hidden by the
// screen. A route that is a stack of its own (the first run, the new Space
// flow) declares its bars in that stack, so this stack's is off.
function Routes() {
  const bar = useBar();
  const platform = useTheme().platform;
  return (
    <ShellStack>
      <Stack.Screen
        name="index"
        options={{ headerShown: false, title: "Chats" }}
      />
      {/* The title also labels the back button of the next screen. */}
      <Stack.Screen
        name="chats/index"
        options={{ title: "Chats", ...bar.largeTitle }}
      />
      <Stack.Screen
        name="chats/[chatKey]"
        options={{ title: "Chat", ...bar.standard }}
      />
      {/* Chat settings are a native form below the platform's bar, in Google's Settings look on Android; its back button returns to the conversation, and the avatar block is the form's first row. */}
      <Stack.Screen
        name="chat-settings/[chatKey]"
        options={{ title: "Chat Settings", ...bar.form }}
      />
      {headerScreens(bar.form)}
      {/* The photo viewer is the whole screen over the conversation, with the platform's bar over the photo. */}
      <Stack.Screen
        name="media/photo"
        options={{ ...MEDIA_VIEWER, ...bar.standard }}
      />
      {/* Search of every chat is the search bar on Chats (this route opens it); a search of one chat is a screen pushed over its conversation, with a search bar of its own, its results in Google's Settings look on Android. */}
      <Stack.Screen
        name="search/index"
        options={{ title: "Search", ...bar.standard, ...bar.grouped }}
      />
      {/* The sources of a memory are the platform's sheet over Search, half height or full. */}
      <Stack.Screen
        name="memories/sources"
        options={{ ...SOURCES_SHEET, ...bar.sheet }}
      />
      <Stack.Screen
        name="memories/group"
        options={{ title: "Shared memories" }}
      />
      {/* The new Space flow is a stack of its own, a full-screen page flow on both platforms; its steps declare their bars. */}
      <Stack.Screen name="groups/new" options={flowPresentation(platform)} />
      {/* The Space screen is a native form below the bar, in Google's Settings look on Android; the Space's name is the bar's title, which the screen sets. */}
      <Stack.Screen
        name="groups/[id]"
        options={{ title: "Space", ...bar.form }}
      />
      {/* A Space's plans, opened by Upgrade: the same plans with the store's prices, and the way to change the plan. */}
      <Stack.Screen name="plans" options={{ title: "Plans", ...bar.form }} />
      {/* A Space invite link opens here, with Close in the bar, and hands on to the Space. */}
      <Stack.Screen name="join/[token]" options={{ title: "Join a Space" }} />
      {/* Settings is a native list below the bar, whose large title names it, in Google's Settings look on Android; signing in from it is a sheet over it. */}
      <Stack.Screen
        name="settings/index"
        options={{ title: "Settings", ...bar.largeTitle, ...bar.grouped }}
      />
      <Stack.Screen
        name="settings/sign-in"
        options={{ ...SIGN_IN_SHEET, ...bar.sheet }}
      />
      {/* The first run and linking a chat app are a stack of their own (`app/onboarding/_layout.tsx`), which declares its bars, so this stack's is off. */}
      <Stack.Screen name="onboarding" options={{ headerShown: false }} />
      {/* The one title is the bar's; the screen draws none. */}
      <Stack.Screen name="update" options={{ title: "Update" }} />
      {/* The UI kit's pages, for developers: an index, and one page per component, which sets its own title and scrolls under the platform's bar. */}
      <Stack.Screen
        name="ui-catalogue/index"
        options={{ title: "UI Catalogue", ...bar.standard }}
      />
      <Stack.Screen
        name="ui-catalogue/[component]"
        options={{ title: "Component", ...bar.standard }}
      />
    </ShellStack>
  );
}

function RootLayout() {
  return (
    <ApiContext value={appApi}>
      <ReadModelContext value={appReadModel}>
        <QueryClientProvider client={queryClient}>
          <SafeAreaProvider>
            <WarmBarSymbols />
            <ApiNavigation />
            <FirstRunGate />
            <ReadModelChanges />
            <OutboxDelivery />
            <DeviceSync />
            <ChangeFeed />
            <JoinPendingInvite />
            {/* The keyboard is keyboard-controller's: the conversation's list and composer follow it frame by frame. */}
            <KeyboardProvider>
              <Routes />
            </KeyboardProvider>
            {/* The dialogs, searchable picks and snackbar any screen asks for, drawn once over every route (`dialogs`, `pickers`, `snackbar`). */}
            <DialogHost />
            <PickerHost />
            <SnackbarHost />
          </SafeAreaProvider>
        </QueryClientProvider>
      </ReadModelContext>
    </ApiContext>
  );
}

export default Sentry.wrap(RootLayout);
