import { QueryClientProvider } from "@tanstack/react-query";
import {
  Stack,
  useRouter,
  type NativeStackNavigationOptions as BarOptions,
} from "expo-router";
import { useEffect } from "react";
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
import { PLATFORM } from "../src/lib/platform/platform";
import {
  monitored,
  reportError,
  startMonitoring,
} from "../src/lib/platform/monitoring";
import { appReadModel } from "../src/native/app";
import { ReadModelContext } from "../src/native/context";
import { AppRoot, ShellStack, holdSplashForIcons, useBar } from "../src/ui";

// Errors only, scrubbed (C111); without a DSN there is no init.
startMonitoring();

// The splash stays up until the Material Symbols font is loaded, so Android icons
// are drawn from the first frame instead of popping in as their rows mount. This
// runs when the module loads, before expo-router asks the splash to stay up. A
// failure is reported, and the splash hides anyway.
holdSplashForIcons(reportError);

/**
 * The back label of a page opened over a conversation (iOS): "Chat", as the conversation's route is titled, never the
 * chat's name the conversation sets as its own title: a long name beside the chevron pushed the page's centred title
 * off the screen's centre (73 pt behind "Space icon picker"; UL-66).
 */
const BEHIND_CHAT = { headerBackTitle: "Chat" } as const;

/** A page two steps from a conversation, or one whose previous page's title can be any length: the chevron alone. */
const CHEVRON = { headerBackButtonDisplayMode: "minimal" } as const;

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
    look: "form",
    back: CHEVRON,
  },
  {
    name: "message-info",
    title: "Message Info",
    look: "plain",
    back: BEHIND_CHAT,
  },
  { name: "forward", title: "Forward To", look: "form", back: BEHIND_CHAT },
  {
    name: "chat-starred/[chatKey]",
    title: "Starred Messages",
    look: "form",
    back: CHEVRON,
  },
  // A search of one chat is a screen pushed over its conversation (Search of every chat is the bar on Chats), its results in Google's Settings look on Android.
  { name: "search/index", title: "Search", look: "search", back: BEHIND_CHAT },
] as const;

/**
 * The first run's route in this stack: no bar of its own, and never its route name as a title or a back title if one
 * is drawn at all while a link opens a page over another screen (UL-61).
 */
const ONBOARDING_ROUTE = {
  headerShown: false,
  title: "",
  headerBackButtonDisplayMode: "minimal",
} as const;

/** The bar options of each look a header screen takes, as `useBar` gives them. */
type HeaderLooks = {
  form: BarOptions;
  standard: BarOptions;
  grouped: BarOptions;
};

/** The route of each, as an element, for the stack to list: the lists that scroll under the iOS bar take `form` (`grouped` on Android). */
function headerScreens(bar: r<HeaderLooks>) {
  // The stack's options type is mutable but expo-router only reads it.
  const looks = {
    form: bar.form as BarOptions,
    plain: {},
    search: { ...(bar.standard as BarOptions), ...(bar.grouped as BarOptions) },
  };
  return HEADER_SCREENS.map((screen) => (
    <Stack.Screen
      key={screen.name}
      name={screen.name}
      options={{ title: screen.title, ...looks[screen.look], ...screen.back }}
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

// The app's screens. Chats, the conversation, the update screen and the Space
// routes use the platform's own bar (C132): the route says what is the same
// every time (its title, a large title, a transparent bar over the list) and
// the screen sets what depends on its data (the conversation's title view, bar
// items), so the header is declared in one place and never hidden by the
// screen. A route that is a stack of its own (the first run, the new Space
// flow) declares its bars in that stack, so this stack's is off.
function Routes() {
  const bar = useBar();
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
        options={{ title: "Chat Settings", ...bar.form, ...BEHIND_CHAT }}
      />
      {headerScreens(bar)}
      {/* The photo viewer is the whole screen over the conversation, with the platform's bar over the photo. */}
      <Stack.Screen
        name="media/photo"
        options={{ ...MEDIA_VIEWER, ...bar.standard }}
      />
      {/* The sources of a memory are the platform's sheet over Search, half height or full. */}
      <Stack.Screen
        name="memories/sources"
        options={{ ...SOURCES_SHEET, ...bar.sheet }}
      />
      <Stack.Screen
        name="memories/group"
        options={{ title: "Shared Memories" }}
      />
      {/* The new Space flow is a stack of its own, a full-screen page flow on both platforms; its steps declare their bars. */}
      <Stack.Screen name="groups/new" options={flowPresentation(PLATFORM)} />
      {/* The Space screen is a native form under its large title (set by the screen), in Google's Settings look on Android. */}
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
        options={{ ...SIGN_IN_SHEET, ...bar.sheetFit }}
      />
      {/* The first run and linking a chat app are a stack of their own (`app/onboarding/_layout.tsx`), which declares its bars, so this stack's is off. */}
      <Stack.Screen name="onboarding" options={ONBOARDING_ROUTE} />
      {/* The one title is the bar's; the screen draws none. */}
      <Stack.Screen name="update" options={{ title: "Update" }} />
      {/* The UI kit's pages, for developers: an index, and one page per component, which sets its own title and scrolls under the platform's bar. */}
      <Stack.Screen
        name="ui-catalogue/index"
        options={{ title: "UI Catalogue", ...bar.standard }}
      />
      <Stack.Screen
        name="ui-catalogue/[component]"
        options={{ title: "Component", ...bar.standard, ...CHEVRON }}
      />
    </ShellStack>
  );
}

function RootLayout() {
  return (
    <ApiContext value={appApi}>
      <ReadModelContext value={appReadModel}>
        <QueryClientProvider client={queryClient}>
          <ApiNavigation />
          <FirstRunGate />
          <ReadModelChanges />
          <OutboxDelivery />
          <DeviceSync />
          <ChangeFeed />
          <JoinPendingInvite />
          {/* Safe areas, the keyboard, the bar symbols and the hosts of the dialogs, searchable picks and snackbar any screen asks for, drawn once over every route. */}
          <AppRoot>
            <Routes />
          </AppRoot>
        </QueryClientProvider>
      </ReadModelContext>
    </ApiContext>
  );
}

export default monitored(RootLayout);
