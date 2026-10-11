import type { LocalConnection } from "@telephone/contracts/connector";
import { useEffect, useRef, useState } from "react";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import {
  Pressable,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
} from "react-native";

import {
  cancelWhatsAppPhoneLogin,
  listLinkedAccounts,
  nextWhatsAppPhoneLoginStep,
  openConnector,
  startWhatsAppPhoneLogin,
  submitWhatsAppPhoneNumber,
  type LinkedLocalAccount,
} from "./src/connectors/runtime";
import {
  authClient,
  controlOrigin,
  type ConfiguredAuthClient,
} from "./src/auth/client";
import { LocalGroups } from "./src/data/groups";
import { DraftStore } from "./src/data/drafts";
import { SQLiteDraftPersistence } from "./src/data/draft-persistence";
import { AccountPanel } from "./src/features/account/AccountPanel";
import {
  MessengerHome,
  type MessengerHomeProps,
} from "./src/features/chats/MessengerHome";
import { MetaLoginForm } from "./src/features/connections/MetaLoginForm";

function AuthenticatedChats({
  client,
  origin,
  ...home
}: r<
  Omit<MessengerHomeProps, "paid"> & {
    client: ConfiguredAuthClient;
    origin: string;
  }
>) {
  const { data: session, isPending } = client.useSession();
  return (
    <MessengerHome
      {...home}
      paid={
        isPending || session === null
          ? null
          : {
              client,
              origin,
              userId: session.user.id,
              sessionId: session.session.id,
            }
      }
    />
  );
}

export default function App() {
  const [drafts, setDrafts] = useState<DraftStore | null>(null);
  const [draftsUnavailable, setDraftsUnavailable] = useState(false);
  const [screen, setScreen] = useState<"chats" | "connections">("chats");
  const [localGroups, setLocalGroups] = useState<LocalGroups | null>(null);
  const [localGroupsUnavailable, setLocalGroupsUnavailable] = useState(false);
  const [connectorStatus, setConnectorStatus] = useState("");
  const [inventoryStatus, setInventoryStatus] = useState("Opening connections");
  const [whatsAppInventory, setWhatsAppInventory] = useState<
    "loading" | "ready" | "unavailable"
  >("loading");
  const [loginBusy, setLoginBusy] = useState(false);
  const [loginActive, setLoginActive] = useState(false);
  const [phoneRequired, setPhoneRequired] = useState(false);
  const [phoneNumber, setPhoneNumber] = useState("");
  const [pairingCode, setPairingCode] = useState("");
  const [metaNetwork, setMetaNetwork] = useState<
    "instagram" | "facebook_messenger" | null
  >(null);
  const [inventoryRevision, setInventoryRevision] = useState(0);
  const [accounts, setAccounts] = useState<LinkedLocalAccount[]>([]);
  const [accountCursors, setAccountCursors] = useState<
    { connection: LocalConnection; after: string }[]
  >([]);
  const [loadingAccounts, setLoadingAccounts] = useState<string | null>(null);
  const activeAttempt = useRef<{
    connection: LocalConnection;
    attemptId: string;
  } | null>(null);
  const inventoryRun = useRef(0);
  const loadMorePending = useRef<number | null>(null);

  useEffect(() => {
    let active = true;
    let store: DraftStore | null = null;
    let persistence: SQLiteDraftPersistence | null = null;
    const onPersistError = (_error: unknown) => {
      if (active) setDraftsUnavailable(true);
    };
    async function openDrafts() {
      const opened = await SQLiteDraftPersistence.open();
      let hydrated: DraftStore;
      try {
        hydrated = await DraftStore.open(opened, onPersistError);
      } catch (error) {
        await opened.close();
        throw error;
      }
      if (!active) {
        await hydrated.drain();
        await opened.close();
        return;
      }
      persistence = opened;
      store = hydrated;
      setDrafts(hydrated);
    }
    void openDrafts().catch(onPersistError);
    return () => {
      active = false;
      if (store !== null && persistence !== null) {
        const opened = persistence;
        void store
          .drain()
          .then(() => opened.close())
          .catch(onPersistError);
      }
    };
  }, []);

  useEffect(() => {
    let active = true;
    void LocalGroups.open()
      .then(async (opened: wr<LocalGroups>) => {
        if (active) setLocalGroups(opened);
        else await opened.close();
      })
      .catch(() => {
        if (active) setLocalGroupsUnavailable(true);
      });
    return () => {
      active = false;
    };
  }, []);

  async function observeWhatsAppLogin(
    connection: r<LocalConnection>,
    attemptId: string,
  ) {
    try {
      const step = await nextWhatsAppPhoneLoginStep(connection, attemptId);
      if (activeAttempt.current?.attemptId !== attemptId) return;
      switch (step.status) {
        case "starting":
          break;
        case "phone_number_required":
          setPhoneRequired(true);
          setConnectorStatus(
            "Enter your WhatsApp phone number in international format",
          );
          break;
        case "pairing_code_ready":
          setPairingCode(step.pairingCode);
          setConnectorStatus("Enter this code in WhatsApp linked devices");
          void observeWhatsAppLogin(connection, attemptId);
          break;
        case "linked":
          activeAttempt.current = null;
          setLoginActive(false);
          setPairingCode("");
          setConnectorStatus("WhatsApp account linked");
          setInventoryRevision((revision: number) => revision + 1);
          break;
        case "failed":
          activeAttempt.current = null;
          setLoginActive(false);
          setPairingCode("");
          setConnectorStatus(`WhatsApp pairing failed: ${step.code}`);
          break;
      }
    } catch (error) {
      if (activeAttempt.current?.attemptId !== attemptId) return;
      activeAttempt.current = null;
      setLoginActive(false);
      setPairingCode("");
      setConnectorStatus("WhatsApp pairing failed");
    }
  }

  async function startWhatsAppLogin() {
    setLoginBusy(true);
    try {
      const connection = await openConnector("whatsapp");
      const attempt = await startWhatsAppPhoneLogin(connection);
      activeAttempt.current = { connection, attemptId: attempt.attemptId };
      setLoginActive(true);
      setConnectorStatus("Preparing WhatsApp phone pairing");
      await observeWhatsAppLogin(connection, attempt.attemptId);
    } catch {
      setConnectorStatus("WhatsApp pairing could not start");
    } finally {
      setLoginBusy(false);
    }
  }

  async function requestWhatsAppCode() {
    const attempt = activeAttempt.current;
    if (!attempt) return;
    setLoginBusy(true);
    try {
      await submitWhatsAppPhoneNumber(
        attempt.connection,
        attempt.attemptId,
        phoneNumber.trim(),
      );
      setPhoneRequired(false);
      setConnectorStatus("Requesting WhatsApp pairing code");
      await observeWhatsAppLogin(attempt.connection, attempt.attemptId);
    } catch {
      setConnectorStatus("Enter a valid international phone number");
    } finally {
      setLoginBusy(false);
    }
  }

  async function cancelWhatsAppLogin() {
    const attempt = activeAttempt.current;
    if (!attempt) return;
    activeAttempt.current = null;
    setLoginActive(false);
    setPhoneRequired(false);
    setPairingCode("");
    setConnectorStatus("WhatsApp pairing cancelled");
    try {
      await cancelWhatsAppPhoneLogin(attempt.connection, attempt.attemptId);
    } catch {
      setConnectorStatus("WhatsApp pairing ended");
    }
  }

  useEffect(() => {
    const run = ++inventoryRun.current;
    loadMorePending.current = null;
    setAccounts([]);
    setAccountCursors([]);
    setLoadingAccounts(null);
    setInventoryStatus("Opening connections");
    setWhatsAppInventory("loading");
    void (async () => {
      const unavailable: string[] = [];
      for (const network of [
        "whatsapp",
        "facebook_messenger",
        "instagram",
      ] as const) {
        try {
          const connection = await openConnector(network);
          const page = await listLinkedAccounts(connection, null, 100);
          if (inventoryRun.current !== run) return;
          setAccounts((current: r<typeof accounts>) => [
            ...current,
            ...page.accounts.map(
              (account: r<(typeof page.accounts)[number]>) => ({
                connection,
                accountId: account.accountId,
              }),
            ),
          ]);
          if (network === "whatsapp") setWhatsAppInventory("ready");
          if (page.nextAfterAccountId !== undefined) {
            setAccountCursors((current: r<typeof accountCursors>) => [
              ...current,
              { connection, after: page.nextAfterAccountId ?? "" },
            ]);
          }
        } catch {
          if (network === "whatsapp" && inventoryRun.current === run)
            setWhatsAppInventory("unavailable");
          unavailable.push(network);
        }
      }
      if (inventoryRun.current === run)
        setInventoryStatus(
          unavailable.length === 0
            ? "Connections ready"
            : `${unavailable.join(", ")} unavailable`,
        );
    })();
    return () => {
      inventoryRun.current++;
    };
  }, [inventoryRevision]);

  async function loadMoreAccounts(cursor: r<(typeof accountCursors)[number]>) {
    const run = inventoryRun.current;
    if (loadMorePending.current !== null) return;
    loadMorePending.current = run;
    setLoadingAccounts(cursor.connection.network);
    try {
      const page = await listLinkedAccounts(
        cursor.connection,
        cursor.after,
        100,
      );
      if (inventoryRun.current !== run) return;
      setAccounts((current: r<typeof accounts>) => [
        ...current,
        ...page.accounts.map((account: r<(typeof page.accounts)[number]>) => ({
          connection: cursor.connection,
          accountId: account.accountId,
        })),
      ]);
      setAccountCursors((current: r<typeof accountCursors>) => [
        ...current.filter(
          (item: r<(typeof accountCursors)[number]>) =>
            item.connection.network !== cursor.connection.network,
        ),
        ...(page.nextAfterAccountId === undefined
          ? []
          : [
              {
                connection: cursor.connection,
                after: page.nextAfterAccountId,
              },
            ]),
      ]);
    } catch {
      if (inventoryRun.current === run)
        setInventoryStatus(
          `Could not load more ${cursor.connection.network} accounts`,
        );
    } finally {
      if (loadMorePending.current === run) {
        loadMorePending.current = null;
        if (inventoryRun.current === run) setLoadingAccounts(null);
      }
    }
  }

  const hasSavedWhatsAppAccount = accounts.some(
    (account: r<LinkedLocalAccount>) =>
      account.connection.network === "whatsapp",
  );

  const homeProps =
    drafts === null
      ? null
      : ({
          drafts,
          groups: localGroups,
          groupsUnavailable: localGroupsUnavailable,
          linkedAccounts: accounts,
          inventoryStatus,
          inventoryHasMore: accountCursors.length > 0,
          onConnections: () => setScreen("connections"),
        } satisfies Omit<MessengerHomeProps, "paid">);

  return (
    <SafeAreaProvider>
      <SafeAreaView style={styles.root}>
        <StatusBar barStyle="dark-content" />
        {draftsUnavailable && (
          <Text accessibilityRole="alert">
            Drafts could not be saved on this device.
          </Text>
        )}
        {screen === "chats" ? (
          homeProps === null ? (
            <ScrollView contentContainerStyle={styles.screen}>
              {!draftsUnavailable && <Text>Opening drafts</Text>}
              <Pressable
                accessibilityRole="button"
                onPress={() => setScreen("connections")}
              >
                <Text>Connections</Text>
              </Pressable>
            </ScrollView>
          ) : authClient !== null && controlOrigin !== null ? (
            <AuthenticatedChats
              {...homeProps}
              client={authClient}
              origin={controlOrigin}
            />
          ) : (
            <MessengerHome {...homeProps} paid={null} />
          )
        ) : (
          <ScrollView contentContainerStyle={styles.screen}>
            <Pressable
              accessibilityRole="button"
              disabled={loginBusy || loginActive || metaNetwork !== null}
              onPress={() => setScreen("chats")}
              style={styles.back}
            >
              <Text>Back to chats</Text>
            </Pressable>
            <Text style={styles.title}>telephone.computer</Text>
            {authClient !== null && controlOrigin !== null && (
              <AccountPanel
                client={authClient}
                linkedAccounts={accounts}
                origin={controlOrigin}
              />
            )}
            <Text style={styles.status}>{inventoryStatus}</Text>
            {connectorStatus !== "" && (
              <Text style={styles.status}>{connectorStatus}</Text>
            )}
            {whatsAppInventory === "loading" && (
              <Text style={styles.status}>Checking saved WhatsApp account</Text>
            )}
            {whatsAppInventory === "unavailable" && (
              <Text style={styles.status}>
                Could not check saved WhatsApp account
              </Text>
            )}
            {whatsAppInventory === "ready" && hasSavedWhatsAppAccount && (
              <Text style={styles.status}>
                WhatsApp account saved on this device
              </Text>
            )}
            {metaNetwork === null &&
              !loginActive &&
              whatsAppInventory === "ready" &&
              !hasSavedWhatsAppAccount && (
                <Pressable
                  disabled={loginBusy}
                  onPress={() => void startWhatsAppLogin()}
                  style={styles.action}
                >
                  <Text style={styles.actionText}>
                    Link WhatsApp with a phone code
                  </Text>
                </Pressable>
              )}
            {phoneRequired && (
              <>
                <TextInput
                  accessibilityLabel="WhatsApp phone number"
                  keyboardType="phone-pad"
                  maxLength={16}
                  onChangeText={setPhoneNumber}
                  placeholder="+60123456789"
                  style={styles.phoneInput}
                  value={phoneNumber}
                />
                <Pressable
                  disabled={loginBusy}
                  onPress={() => void requestWhatsAppCode()}
                  style={styles.action}
                >
                  <Text style={styles.actionText}>Get pairing code</Text>
                </Pressable>
              </>
            )}
            {pairingCode !== "" && (
              <Text selectable style={styles.code}>
                {pairingCode}
              </Text>
            )}
            {loginActive && (
              <Pressable
                onPress={() => void cancelWhatsAppLogin()}
                style={styles.action}
              >
                <Text style={styles.actionText}>Cancel WhatsApp pairing</Text>
              </Pressable>
            )}
            {metaNetwork === null && !loginActive && (
              <>
                <Pressable
                  disabled={loginBusy}
                  onPress={() => setMetaNetwork("instagram")}
                  style={styles.action}
                >
                  <Text style={styles.actionText}>Link Instagram</Text>
                </Pressable>
                <Text style={styles.status}>
                  Messenger linking temporarily unavailable
                </Text>
              </>
            )}
            {metaNetwork !== null && (
              <MetaLoginForm
                network={metaNetwork}
                onClose={() => {
                  setMetaNetwork(null);
                  setInventoryRevision((revision: number) => revision + 1);
                }}
              />
            )}
            <Text style={styles.status}>
              {accounts.length} linked accounts observed; open them from Chats
            </Text>
            {metaNetwork === null &&
              accountCursors.map(
                (cursor: r<(typeof accountCursors)[number]>) => (
                  <Pressable
                    disabled={loadingAccounts !== null}
                    key={cursor.connection.network}
                    onPress={() => void loadMoreAccounts(cursor)}
                    style={styles.action}
                  >
                    <Text style={styles.actionText}>
                      Load more {cursor.connection.network} accounts
                    </Text>
                  </Pressable>
                ),
              )}
          </ScrollView>
        )}
      </SafeAreaView>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: "#ffffff" },
  screen: {
    flexGrow: 1,
    alignItems: "center",
    backgroundColor: "#ffffff",
    paddingTop: 20,
    paddingBottom: 32,
  },
  title: { fontSize: 24, fontWeight: "600", color: "#101820" },
  status: { marginTop: 12, fontSize: 16, color: "#35454f" },
  action: { marginTop: 24, padding: 12, backgroundColor: "#101820" },
  actionText: { color: "#ffffff", fontSize: 16 },
  phoneInput: {
    marginTop: 24,
    padding: 12,
    width: 220,
    borderWidth: 1,
    fontSize: 16,
  },
  code: { marginTop: 24, fontSize: 28, fontWeight: "600", letterSpacing: 3 },
  back: { alignSelf: "flex-start", marginHorizontal: 20, padding: 10 },
});
