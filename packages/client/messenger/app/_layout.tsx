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
import { useChangeFeed } from "../src/features/change-feed/api";
import { useReadModelChanges } from "../src/features/chats/api";
import { useOutboxDelivery } from "../src/features/composer/api";
import { useLinkedAccounts } from "../src/features/connections/api";
import { usePushRegistration } from "../src/features/push/api";
import { useDeviceSync, useSyncStatusChanges } from "../src/features/sync/api";
import { appReadModel } from "../src/native/app";
import { ReadModelContext } from "../src/native/context";
import { sentryOptions } from "../src/sentry";

// Errors only, scrubbed (C111); without a DSN there is no init.
const sentry = sentryOptions(
  process.env.EXPO_PUBLIC_SENTRY_DSN_MESSENGER,
  __DEV__ ? "development" : "production",
);
if (sentry !== undefined) Sentry.init(sentry);

// A session the API ended (401) opens sign-in; an app below the API's
// minimum version (426) opens the update screen.
function ApiNavigation() {
  const router = useRouter();
  useEffect(
    () =>
      apiEvents.subscribe((event: r<ApiEvent>) => {
        if (event.kind === "session_ended") {
          void queryClient.invalidateQueries({ queryKey: accountKeys.all });
          router.navigate("/sign-in");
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

// The Go sync service runs for every linked connection while signed in;
// its status hints refresh the status the screens show. On Android the phone
// also registers for background notifications.
function DeviceSync() {
  const linked = useLinkedAccounts();
  const account = useAccount();
  const signedIn =
    account.data?.kind === "signed_in" ? account.data.userId : null;
  useDeviceSync(linked.accounts, signedIn);
  useSyncStatusChanges();
  usePushRegistration(linked.accounts, signedIn);
  return null;
}

// The account's change feed is read at start and on return to the foreground
// (C120): changes made on other devices or by other members reach this phone.
function ChangeFeed() {
  useChangeFeed();
  return null;
}

function RootLayout() {
  return (
    <ApiContext value={appApi}>
      <ReadModelContext value={appReadModel}>
        <QueryClientProvider client={queryClient}>
          <SafeAreaProvider>
            <StatusBar barStyle="dark-content" />
            <ApiNavigation />
            <ReadModelChanges />
            <OutboxDelivery />
            <DeviceSync />
            <ChangeFeed />
            <Stack
              screenOptions={{ contentStyle: { backgroundColor: "#ffffff" } }}
            >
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
              <Stack.Screen name="search/index" options={{ title: "Search" }} />
              <Stack.Screen
                name="memories/index"
                options={{ title: "Memories" }}
              />
              <Stack.Screen
                name="memories/group"
                options={{ title: "Shared memories" }}
              />
              <Stack.Screen
                name="connections/index"
                options={{ title: "Connections" }}
              />
              <Stack.Screen
                name="connections/[network]"
                options={{ title: "Link account" }}
              />
              <Stack.Screen name="groups/[id]" options={{ title: "Group" }} />
              <Stack.Screen
                name="settings/index"
                options={{ title: "Account" }}
              />
              <Stack.Screen
                name="(auth)/sign-in"
                options={{ title: "Sign in" }}
              />
              <Stack.Screen
                name="(auth)/sign-up"
                options={{ title: "Create account" }}
              />
              <Stack.Screen
                name="(auth)/verify"
                options={{ title: "Verify" }}
              />
              <Stack.Screen
                name="(auth)/reset-password"
                options={{ title: "Reset password" }}
              />
              <Stack.Screen name="update" options={{ title: "Update" }} />
            </Stack>
          </SafeAreaProvider>
        </QueryClientProvider>
      </ReadModelContext>
    </ApiContext>
  );
}

export default Sentry.wrap(RootLayout);
