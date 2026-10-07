import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  GlassView,
  isGlassEffectAPIAvailable,
  isLiquidGlassAvailable,
} from "expo-glass-effect";
import {
  AccessibilityInfo,
  AppState,
  type AppStateStatus,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native";
import type {
  ChatSelectionPage,
  PaidGroupPage,
} from "@telephone/contracts/control";

import {
  readRecentConnectorEvents,
  preparePaidChatWindow,
  subscribeConnectorChanges,
  type LinkedLocalAccount,
} from "../../connectors/runtime";
import { type LocalChatFilter, type LocalGroups } from "../../data/groups";
import {
  readChatSelectionPage,
  readControlMe,
  readPaidGroups,
  type CookieClient,
} from "../../data/control";
import {
  advanceRecentChatSamples,
  recentChatRows,
  roundRobinAccounts,
  type RecentChatRow,
} from "../../data/recent-chats";
import { RecentConversation } from "../conversation/RecentConversation";
import {
  preparePaidChat,
  uploadPaidChat,
  recoverPaidChatTerminals,
  type PaidChatUploadRecovery,
} from "../../data/ingest";
import type { LocalPaidPreparationResult } from "@telephone/contracts/connector";
import type { DraftStore } from "../../data/drafts";
import type { SourceMessageRef } from "@telephone/contracts/source";

const LOCAL_PROFILE_ID = "device-local-profile-v1";
const ACCOUNTS_PER_WINDOW = 6;
const EVENTS_PER_ACCOUNT = 40;
const CHATS_PER_PAGE = 60;

export interface MessengerHomeProps {
  drafts: DraftStore;
  linkedAccounts: readonly LinkedLocalAccount[];
  inventoryStatus: string;
  inventoryHasMore: boolean;
  groups: LocalGroups | null;
  groupsUnavailable: boolean;
  paid: {
    client: CookieClient;
    origin: string;
    userId: string;
    sessionId: string;
  } | null;
  onConnections(): void;
}

type RecentSample = Parameters<typeof recentChatRows>[0][number];
type PaidGroupRow = PaidGroupPage["items"][number] & {
  after: string | null;
};

export function MessengerHome(props: r<MessengerHomeProps>) {
  const { height } = useWindowDimensions();
  const [filters, setFilters] = useState<LocalChatFilter[]>([]);
  const [selectedFilterId, setSelectedFilterId] = useState("all-chats");
  const [paidChoice, setPaidChoice] = useState<{
    identity: string;
    id: string;
  } | null>(null);
  const [paidRequestedFor, setPaidRequestedFor] = useState<string | null>(null);
  const [paidRefresh, setPaidRefresh] = useState(0);
  const [paidForeground, setPaidForeground] = useState(
    AppState.currentState === "active",
  );
  const [paidGroups, setPaidGroups] = useState<{
    scope: string;
    items: PaidGroupRow[];
    next: string | null;
    earlierHidden: boolean;
  } | null>(null);
  const [paidAssignments, setPaidAssignments] = useState<{
    scope: string;
    page: ChatSelectionPage;
    earlierHidden: boolean;
    version: number;
  } | null>(null);
  const [paidGroupStatus, setPaidGroupStatus] = useState("");
  const [paidStatus, setPaidStatus] = useState("");
  const [paidGroupBusy, setPaidGroupBusy] = useState(false);
  const [paidBusy, setPaidBusy] = useState(false);
  const [openingPaid, setOpeningPaid] = useState(false);
  const [newFilterName, setNewFilterName] = useState("");
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [glassAllowed, setGlassAllowed] = useState(false);
  const [filterStatus, setFilterStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const [editingFilter, setEditingFilter] = useState(false);
  const [updatingChat, setUpdatingChat] = useState<string | null>(null);
  const [windowIndex, setWindowIndex] = useState(0);
  const [chatPageIndex, setChatPageIndex] = useState(0);
  const [refresh, setRefresh] = useState(0);
  const [membershipRevision, setMembershipRevision] = useState(0);
  const [olderLoading, setOlderLoading] = useState(false);
  const [olderReadError, setOlderReadError] = useState(false);
  const [sampleState, setSampleState] = useState<{
    scope: string;
    samples: RecentSample[];
    initialFailures: string[];
    olderFailures: string[];
    depths: number[];
    revision: number;
    changesAvailable: boolean;
  } | null>(null);
  const [membershipState, setMembershipState] = useState<{
    scope: string;
    included: Set<string>;
  } | null>(null);
  const [selected, setSelected] = useState<{
    scope: string;
    key: string;
  } | null>(null);
  const filterRun = useRef(0);
  const localSelection = useRef(selected !== null);
  localSelection.current = selected !== null;
  const refreshLocal = useRef<wr<() => void> | null>(null);
  const readRun = useRef(0);
  const olderRun = useRef(0);
  const olderInFlight = useRef<number | null>(null);
  const olderPendingCommit = useRef(false);
  const membershipRun = useRef(0);
  const operationInFlight = useRef(false);
  const filterWritePending = useRef(false);
  const groupRun = useRef(0);
  const paidRun = useRef(0);
  const groupRequest = useRef<AbortController | null>(null);
  const paidRequest = useRef<AbortController | null>(null);
  const groupInFlight = useRef<number | null>(null);
  const paidInFlight = useRef<number | null>(null);
  const openRun = useRef(0);
  const openRequest = useRef<AbortController | null>(null);
  const openInFlight = useRef<number | null>(null);
  const preparationRun = useRef(0);
  const preparationRequest = useRef<AbortController | null>(null);
  const preparationInFlight = useRef<number | null>(null);
  const uploadRecovery = useRef<PaidChatUploadRecovery | null>(null);
  const [preparing, setPreparing] = useState(false);
  const [preparation, setPreparation] = useState<{
    scope: string;
    status: string;
    cursor: string;
    canAdvance: boolean;
    result: Exclude<LocalPaidPreparationResult, { kind: "empty" }> | null;
    subsetAfter: string | null;
    suggestionBinding?: {
      batchId: string;
      bodySha256: string;
      subsetAfter: string;
      subsetThrough: string;
      target: SourceMessageRef | null;
    };
  } | null>(null);

  const [suggestionRead, setSuggestionRead] = useState<{
    scope: string;
    value: LocalPaidPreparationResult["scope"];
  } | null>(null);

  const suggestionClosing = useRef<Promise<void> | null>(null);
  const readSuggestionClosing = useCallback(
    () => suggestionClosing.current,
    [],
  );
  const recordSuggestionClosing = useCallback(
    (task: r<Promise<void>>): void => {
      suggestionClosing.current = task;
    },
    [],
  );

  const paidIdentity =
    props.paid === null
      ? ""
      : JSON.stringify([
          props.paid.origin,
          props.paid.userId,
          props.paid.sessionId,
        ]);
  const groupScope = JSON.stringify([
    paidIdentity,
    paidRefresh,
    paidForeground,
  ]);
  const groupScopeRef = useRef(groupScope);
  groupScopeRef.current = groupScope;
  const currentPaidGroups =
    paidGroups?.scope === groupScope ? paidGroups : null;
  const paidView = paidChoice !== null;
  const selectedPaidGroup =
    paidChoice?.identity === paidIdentity
      ? currentPaidGroups?.items.find(
          (group: r<PaidGroupRow>) =>
            group.id === paidChoice?.id &&
            (group.status === "active" || group.status === "provisioning"),
        )
      : undefined;
  const assignmentScope = JSON.stringify([
    groupScope,
    paidChoice?.id ?? null,
    selectedPaidGroup?.access_revision ?? null,
    selectedPaidGroup?.status ?? null,
  ]);
  const assignmentScopeRef = useRef(assignmentScope);
  assignmentScopeRef.current = assignmentScope;
  const currentAssignments =
    paidAssignments?.scope === assignmentScope ? paidAssignments : null;

  const accountOrder = useMemo(
    () => roundRobinAccounts(props.linkedAccounts),
    [props.linkedAccounts],
  );
  const rosterKey = JSON.stringify(
    accountOrder.map((account: r<LinkedLocalAccount>) => [
      account.connection.network,
      account.connection.connectionId,
      account.connection.generation,
      account.accountId,
    ]),
  );
  const windowCount = Math.max(
    1,
    Math.ceil(accountOrder.length / ACCOUNTS_PER_WINDOW),
  );
  const currentWindow = Math.min(windowIndex, windowCount - 1);
  const readScope = JSON.stringify([rosterKey, currentWindow, refresh]);
  const sampleRevision =
    sampleState?.scope === readScope ? sampleState.revision : -1;
  const scope = JSON.stringify([
    rosterKey,
    currentWindow,
    selectedFilterId,
    refresh,
    sampleRevision,
    paidView
      ? [
          assignmentScope,
          currentAssignments?.version ?? -1,
          currentAssignments?.page.mode ?? null,
          currentAssignments?.page.revision ?? null,
          currentAssignments?.page.access_revision ?? null,
        ]
      : null,
  ]);
  const olderScope = useRef(scope);
  const selectedFilter = filters.find(
    (filter: r<LocalChatFilter>) => filter.id === selectedFilterId,
  ) ??
    filters[0] ?? { id: "all-chats", name: "All Chats", kind: "all" as const };
  const membershipScope = JSON.stringify([
    readScope,
    selectedFilter.id,
    selectedFilter.kind,
    membershipRevision,
    sampleRevision,
  ]);
  const samples = sampleState?.scope === readScope ? sampleState.samples : null;
  const localIncluded =
    membershipState?.scope === membershipScope
      ? membershipState.included
      : null;
  const included = paidView
    ? currentAssignments === null || selectedPaidGroup === undefined
      ? null
      : new Set(
          currentAssignments.page.items
            .filter(
              (item: r<ChatSelectionPage["items"][number]>) =>
                item.active === 1,
            )
            .map(
              (item: r<ChatSelectionPage["items"][number]>) => item.chat_key,
            ),
        )
    : localIncluded;
  const viewName = paidView
    ? (selectedPaidGroup?.name ?? "Paid group unavailable")
    : selectedFilter.name;
  const conversationScope = useRef(scope);
  conversationScope.current = scope;
  const preparationScope = JSON.stringify([
    scope,
    selected?.scope,
    selected?.key,
    paidForeground,
  ]);
  const preparationScopeRef = useRef(preparationScope);
  preparationScopeRef.current = preparationScope;

  useLayoutEffect(() => {
    preparationRun.current++;
    preparationRequest.current?.abort();
    preparationInFlight.current = null;
    setPreparing(false);
    setPreparation(null);
    setSuggestionRead(null);
    uploadRecovery.current = null;
    return () => {
      preparationRun.current++;
      preparationRequest.current?.abort();
    };
  }, [preparationScope]);

  useLayoutEffect(() => {
    if (openInFlight.current !== null) setPaidStatus("");
    openRun.current++;
    openRequest.current?.abort();
    openInFlight.current = null;
    setOpeningPaid(false);
    return () => {
      openRun.current++;
      openRequest.current?.abort();
    };
  }, [scope]);

  useEffect(() => {
    const subscription = AppState.addEventListener(
      "change",
      (state: AppStateStatus) => {
        groupRun.current++;
        paidRun.current++;
        groupRequest.current?.abort();
        paidRequest.current?.abort();
        openRun.current++;
        openRequest.current?.abort();
        preparationRun.current++;
        preparationRequest.current?.abort();
        setPaidForeground(state === "active");
        setPaidRefresh((value: number) => value + 1);
      },
    );
    return () => subscription.remove();
  }, []);

  useEffect(() => {
    groupRun.current++;
    groupRequest.current?.abort();
    groupInFlight.current = null;
    setPaidGroups(null);
    setPaidGroupBusy(false);
    setPaidGroupStatus("");
    if (
      paidForeground &&
      paidIdentity !== "" &&
      paidRequestedFor === paidIdentity
    )
      void loadPaidGroups(null, false);
    return () => {
      groupRun.current++;
      groupRequest.current?.abort();
    };
  }, [groupScope, paidRequestedFor, props.paid?.client]);

  useEffect(() => {
    paidRun.current++;
    paidRequest.current?.abort();
    paidInFlight.current = null;
    setPaidAssignments(null);
    setPaidBusy(false);
    setPaidStatus("");
    setSelected(null);
    setChatPageIndex(0);
    if (selectedPaidGroup !== undefined && paidForeground)
      void loadPaidSelection(null, false);
    return () => {
      paidRun.current++;
      paidRequest.current?.abort();
    };
  }, [assignmentScope, selectedPaidGroup?.status, props.paid?.client]);

  async function loadPaidGroups(after: string | null, append: boolean) {
    const identity = props.paid;
    if (identity === null || groupInFlight.current !== null) return;
    const run = groupRun.current;
    const expectedScope = groupScope;
    const controller = new AbortController();
    groupRequest.current = controller;
    groupInFlight.current = run;
    setPaidGroupBusy(true);
    setPaidGroupStatus("Loading paid groups");
    const isCurrent = () =>
      groupRun.current === run &&
      groupScopeRef.current === expectedScope &&
      !controller.signal.aborted;
    try {
      const cookie = await identity.client.getCookie();
      if (!isCurrent()) return;
      const client: CookieClient = {
        getCookie: async (): Promise<string> => cookie,
      };
      const me = await readControlMe(
        client,
        identity.origin,
        controller.signal,
        isCurrent,
      );
      if (!isCurrent()) return;
      if (me?.id !== identity.userId) {
        setPaidGroups(null);
        setPaidGroupStatus("Account session expired; sign in again");
        return;
      }
      const page = await readPaidGroups(
        client,
        identity.origin,
        after,
        controller.signal,
      );
      if (!isCurrent()) return;
      if (page === null) {
        setPaidGroups(null);
        setPaidGroupStatus("Account session expired; sign in again");
        return;
      }
      const combined = [
        ...(append ? (currentPaidGroups?.items ?? []) : []),
        ...page.items.map((group: r<PaidGroupPage["items"][number]>) => ({
          ...group,
          after,
        })),
      ];
      setPaidGroups({
        scope: expectedScope,
        items: combined.slice(-200),
        next: page.next,
        earlierHidden:
          append &&
          ((currentPaidGroups?.earlierHidden ?? false) ||
            combined.length > 200),
      });
      setPaidGroupStatus(combined.length === 0 ? "No paid groups yet" : "");
    } catch {
      if (isCurrent()) {
        setPaidGroups(null);
        setPaidGroupStatus("Could not load paid groups; refresh to retry");
      }
    } finally {
      if (groupInFlight.current === run) groupInFlight.current = null;
      if (isCurrent()) setPaidGroupBusy(false);
    }
  }

  async function loadPaidSelection(after: string | null, append: boolean) {
    const identity = props.paid;
    const group = selectedPaidGroup;
    const prior = currentAssignments;
    if (
      identity === null ||
      group === undefined ||
      paidInFlight.current !== null ||
      openInFlight.current !== null ||
      (append && prior === null)
    )
      return;
    const run = paidRun.current;
    const expectedScope = assignmentScope;
    const controller = new AbortController();
    paidRequest.current = controller;
    paidInFlight.current = run;
    setPaidBusy(true);
    setSelected(null);
    setPaidStatus("Loading assigned chats");
    const isCurrent = () =>
      paidRun.current === run &&
      assignmentScopeRef.current === expectedScope &&
      !controller.signal.aborted;
    try {
      const cookie = await identity.client.getCookie();
      if (!isCurrent()) return;
      const client: CookieClient = {
        getCookie: async (): Promise<string> => cookie,
      };
      const me = await readControlMe(
        client,
        identity.origin,
        controller.signal,
        isCurrent,
      );
      if (!isCurrent()) return;
      if (me?.id !== identity.userId) {
        setPaidAssignments(null);
        setPaidStatus("Account session expired; sign in again");
        return;
      }
      const result = await readChatSelectionPage(
        client,
        identity.origin,
        group.id,
        after,
        controller.signal,
        isCurrent,
      );
      if (!isCurrent()) return;
      if (result.kind !== "page") {
        setPaidAssignments(null);
        setPaidStatus(
          result.kind === "unauthorized"
            ? "Account session expired"
            : "Group access changed; refresh paid groups",
        );
        return;
      }
      const page = result.page;
      if (
        page.access_revision !== group.access_revision ||
        (append &&
          prior !== null &&
          (page.mode !== prior.page.mode ||
            page.revision !== prior.page.revision ||
            page.access_revision !== prior.page.access_revision))
      ) {
        setPaidAssignments(null);
        setPaidStatus("Group assignments changed; refresh paid groups");
        return;
      }
      const combined = [
        ...(append ? (prior?.page.items ?? []) : []),
        ...page.items,
      ];
      setPaidAssignments({
        scope: expectedScope,
        page: { ...page, items: combined.slice(-200) },
        earlierHidden:
          append && ((prior?.earlierHidden ?? false) || combined.length > 200),
        version: (prior?.version ?? 0) + 1,
      });
      setPaidStatus("");
      setChatPageIndex(0);
    } catch {
      if (isCurrent()) {
        setPaidAssignments(null);
        setPaidStatus("Could not verify assigned chats; refresh paid groups");
      }
    } finally {
      if (paidInFlight.current === run) paidInFlight.current = null;
      if (isCurrent()) setPaidBusy(false);
    }
  }

  function canPrepareConversation(row: r<RecentChatRow>): boolean {
    const identity = props.paid;
    const group = selectedPaidGroup;
    const assignment = currentAssignments;
    return (
      !(
        identity === null ||
        group?.status !== "active" ||
        assignment === null ||
        !paidForeground ||
        row.chat.network !== "whatsapp" ||
        row.chat.realmId !== undefined ||
        row.account.connection.network !== "whatsapp" ||
        row.chat.accountId !== row.account.accountId ||
        included?.has(row.key) !== true ||
        selected?.key !== row.key ||
        selected.scope !== scope ||
        !assignment.page.items.some(
          (item: r<ChatSelectionPage["items"][number]>) =>
            item.active === 1 &&
            item.chat_key === row.key &&
            item.network === row.chat.network &&
            item.account_id === row.chat.accountId &&
            item.realm_id === null &&
            item.conversation_id === row.chat.conversationId,
        )
      ) &&
      conversationScope.current === scope &&
      preparationScopeRef.current === preparationScope
    );
  }

  async function prepareConversation(row: r<RecentChatRow>): Promise<void> {
    const identity = props.paid;
    const group = selectedPaidGroup;
    const assignment = currentAssignments;
    if (
      !canPrepareConversation(row) ||
      identity === null ||
      group === undefined ||
      assignment === null ||
      preparationInFlight.current !== null
    )
      return;
    if (
      preparation?.scope === preparationScope &&
      preparation.result !== null &&
      !preparation.canAdvance
    )
      return;
    const run = ++preparationRun.current;
    const expectedScope = preparationScope;
    const expectedAfterSequence =
      preparation?.scope === expectedScope ? preparation.cursor : "0";
    const controller = new AbortController();
    preparationRequest.current = controller;
    preparationInFlight.current = run;
    setPreparing(true);
    setPreparation({
      ...(preparation?.scope === expectedScope ? preparation : {}),
      scope: expectedScope,
      status: "Preparing local observations…",
      cursor: expectedAfterSequence,
      canAdvance:
        preparation?.scope === expectedScope ? preparation.canAdvance : false,
      result: preparation?.scope === expectedScope ? preparation.result : null,
      subsetAfter:
        preparation?.scope === expectedScope ? preparation.subsetAfter : null,
    });
    const isCurrent = (): boolean =>
      preparationRun.current === run &&
      preparationScopeRef.current === expectedScope &&
      !controller.signal.aborted;
    try {
      if (preparation?.scope === expectedScope && preparation.result !== null) {
        const refreshed = await preparePaidChatWindow(
          row.account.connection,
          preparation.result.scope,
          preparation.result.window.afterSequence,
        );
        if (!isCurrent()) return;
        if (refreshed.kind === "empty")
          throw new Error("Saved preparation window unavailable");
        const tail =
          refreshed.continuation.kind === "ready" &&
          preparation.result.continuation.kind === "ready" &&
          refreshed.continuation.subsetAfter === preparation.subsetAfter &&
          preparation.canAdvance;
        if (refreshed.continuation.kind !== "complete" && !tail) {
          setPreparation({
            ...preparation,
            result: refreshed,
            cursor: refreshed.window.throughSequence,
            canAdvance: false,
            subsetAfter:
              refreshed.continuation.kind === "ready" ||
              (refreshed.continuation.kind === "blocked" &&
                refreshed.continuation.reason === "pending_receipt")
                ? refreshed.continuation.subsetAfter
                : null,
            status:
              "This window has pending or changed source coverage. Complete or recover it before advancing.",
          });
          return;
        }
      }
      const result = await preparePaidChat(
        identity.client,
        {
          origin: identity.origin,
          actorId: identity.userId,
          sessionId: identity.sessionId,
          account: row.account,
          chat: row.chat,
          groupId: group.id,
          expectedAccessRevision: group.access_revision,
          expectedRuleRevision: assignment.page.revision,
          selectionMode: assignment.page.mode,
          expectedAfterSequence,
        },
        controller.signal,
        isCurrent,
      );
      if (!isCurrent()) return;
      setSuggestionRead({ scope: expectedScope, value: result.scope });
      const counts =
        result.kind === "empty"
          ? "No new local observations."
          : `${result.window.selected} preparation candidates · ${result.window.deferred} preparation deferrals. ${result.continuation.kind === "blocked" ? (result.continuation.reason === "source_changed" ? "Saved coverage changed; new upload is blocked." : "Continue the saved upload before advancing.") : result.continuation.kind === "complete" ? "This window traversal is complete; local history coverage remains partial." : "The next subset is ready."}${result.continuation.unresolvedReceipts ? " Unresolved saved receipts remain." : ""}`;
      setPreparation({
        scope: expectedScope,
        status: `Saved preparation on this device. ${result.kind !== "empty" && result.continuation.kind === "blocked" && result.continuation.reason === "pending_receipt" ? "Continue the saved upload to finish AI processing." : "Upload the prepared subset to request AI processing."} ${counts}`,
        cursor:
          result.kind === "empty"
            ? result.cursorSequence
            : result.window.throughSequence,
        canAdvance:
          result.kind !== "empty" && result.continuation.kind === "complete",
        result: result.kind === "empty" ? null : result,
        subsetAfter:
          result.kind !== "empty" &&
          (result.continuation.kind === "ready" ||
            (result.continuation.kind === "blocked" &&
              result.continuation.reason === "pending_receipt"))
            ? result.continuation.subsetAfter
            : null,
      });
    } catch {
      if (!isCurrent()) return;
      let refreshed =
        preparation?.scope === expectedScope ? preparation.result : null;
      let coverageChecked = false;
      if (refreshed !== null) {
        try {
          const current = await preparePaidChatWindow(
            row.account.connection,
            refreshed.scope,
            refreshed.window.afterSequence,
          );
          if (!isCurrent()) return;
          if (current.kind !== "empty") {
            refreshed = current;
            coverageChecked = true;
          }
        } catch {
          // Keep the saved window while its current coverage is unavailable.
        }
      }
      if (isCurrent())
        setPreparation({
          ...(preparation?.scope === expectedScope ? preparation : {}),
          scope: expectedScope,
          status:
            "Could not advance. Review current source coverage and group access before retrying.",
          cursor: refreshed?.window.throughSequence ?? expectedAfterSequence,
          canAdvance:
            coverageChecked && refreshed?.continuation.kind === "complete",
          result: refreshed,
          subsetAfter:
            coverageChecked &&
            (refreshed?.continuation.kind === "ready" ||
              (refreshed?.continuation.kind === "blocked" &&
                refreshed.continuation.reason === "pending_receipt"))
              ? refreshed.continuation.subsetAfter
              : null,
        });
    } finally {
      if (preparationInFlight.current === run)
        preparationInFlight.current = null;
      if (isCurrent()) setPreparing(false);
    }
  }

  function cancelPreparation(): void {
    preparationRun.current++;
    preparationRequest.current?.abort("cancel");
    preparationInFlight.current = null;
    setPreparing(false);
    setPreparation((previous: r<NonNullable<typeof preparation>> | null) =>
      previous === null
        ? null
        : {
            ...previous,
            status: "Action cancelled; local preparation is saved",
          },
    );
  }

  async function recoverConversation(row: r<RecentChatRow>): Promise<void> {
    const identity = props.paid;
    if (
      identity === null ||
      !paidForeground ||
      row.account.connection.network !== "whatsapp" ||
      selected?.key !== row.key ||
      selected.scope !== scope ||
      preparationInFlight.current !== null
    )
      return;
    const run = ++preparationRun.current;
    const expectedScope = preparationScope;
    const controller = new AbortController();
    preparationRequest.current = controller;
    preparationInFlight.current = run;
    setPreparing(true);
    const prior =
      preparation?.scope === expectedScope
        ? preparation
        : {
            scope: expectedScope,
            status: "",
            cursor: "0",
            canAdvance: false,
            result: null,
            subsetAfter: null,
          };
    setPreparation({ ...prior, status: "Checking saved completion receipts…" });
    const isCurrent = (): boolean =>
      preparationRun.current === run &&
      preparationScopeRef.current === expectedScope &&
      !controller.signal.aborted;
    try {
      const result = await recoverPaidChatTerminals(
        identity.client,
        identity.origin,
        identity.userId,
        row.account,
        controller.signal,
        isCurrent,
      );
      if (!isCurrent()) return;
      const refreshed =
        prior.result === null
          ? null
          : await preparePaidChatWindow(
              row.account.connection,
              prior.result.scope,
              prior.result.window.afterSequence,
            );
      if (!isCurrent()) return;
      if (refreshed?.kind === "empty")
        throw new Error("Saved preparation window unavailable");
      setPreparation({
        ...prior,
        result: refreshed,
        cursor:
          refreshed === null ? prior.cursor : refreshed.window.throughSequence,
        canAdvance: refreshed?.continuation.kind === "complete",
        subsetAfter:
          refreshed?.continuation.kind === "ready" ||
          (refreshed?.continuation.kind === "blocked" &&
            refreshed.continuation.reason === "pending_receipt")
            ? refreshed.continuation.subsetAfter
            : null,
        status: `Recorded ${result.recorded} completion receipts. ${result.pending} checked uploads remain pending.${refreshed?.continuation.kind === "blocked" ? (refreshed.continuation.reason === "source_changed" ? " Saved coverage blocks further upload." : " Continue saved upload to finish processing.") : ""}`,
      });
    } catch {
      if (isCurrent())
        setPreparation({
          ...prior,
          status:
            "Could not finish receipt recovery; saved uploads remain available for another check.",
        });
    } finally {
      if (preparationInFlight.current === run)
        preparationInFlight.current = null;
      if (isCurrent()) setPreparing(false);
    }
  }

  async function uploadConversation(row: r<RecentChatRow>): Promise<void> {
    const identity = props.paid;
    const prepared = preparation;
    if (
      !canPrepareConversation(row) ||
      identity === null ||
      prepared?.scope !== preparationScope ||
      prepared.result === null ||
      prepared.subsetAfter === null ||
      preparationInFlight.current !== null
    )
      return;
    const run = ++preparationRun.current;
    const expectedScope = preparationScope;
    const controller = new AbortController();
    preparationRequest.current = controller;
    preparationInFlight.current = run;
    setPreparing(true);
    setPreparation({ ...prepared, status: "Requesting upload capacity…" });
    const isCurrent = (): boolean =>
      preparationRun.current === run &&
      preparationScopeRef.current === expectedScope &&
      !controller.signal.aborted;
    try {
      const result = await uploadPaidChat(
        identity.client,
        {
          sessionId: identity.sessionId,
          preparation: prepared.result,
          subsetAfter: prepared.subsetAfter,
        },
        uploadRecovery,
        controller.signal,
        isCurrent,
      );
      if (!isCurrent()) return;
      let refreshed = prepared.result;
      if (
        result.kind === "committed" ||
        result.kind === "saved_upload_committed" ||
        result.kind === "empty" ||
        result.kind === "unreplayable" ||
        result.kind === "saved_upload_unresolved"
      ) {
        const current = await preparePaidChatWindow(
          row.account.connection,
          prepared.result.scope,
          prepared.result.window.afterSequence,
        );
        if (!isCurrent()) return;
        if (current.kind === "empty")
          throw new Error("Saved preparation window unavailable");
        refreshed = current;
      }
      let status: string;
      if (result.kind === "committed")
        status = `AI processing complete for this subset. ${result.pending} pending · ${result.deferred} deferred.`;
      else if (result.kind === "saved_upload_committed")
        status =
          "Saved upload AI processing complete. Source coverage refreshed.";
      else if (result.kind === "received")
        status =
          "Upload received; AI processing is pending. Saved upload still needs its completion receipt.";
      else if (result.kind === "empty")
        status = `No eligible upload subset. ${result.pending} pending · ${result.deferred} deferred.`;
      else if (result.kind === "saved_upload_unresolved")
        status =
          result.reason === "source_changed"
            ? "Saved source coverage changed; further upload is blocked."
            : "A saved upload needs its completion receipt before further upload.";
      else if (result.kind === "unreplayable")
        status = `Saved upload cannot be replayed after a source change. ${result.pending} pending · ${result.deferred} deferred.`;
      else if (result.kind === "ingest_pool_exhausted")
        status = "Upload capacity unavailable; local preparation is saved.";
      else if (result.kind === "attempts_exhausted")
        status = "Upload attempt limit reached; local preparation is saved.";
      else if (result.kind === "chat_upload_locked")
        status = "This chat is uploading from another device; try later.";
      else
        status =
          "Upload unavailable; check account and group access, then retry.";
      setPreparation({
        ...prepared,
        result: refreshed,
        cursor: refreshed.window.throughSequence,
        canAdvance:
          refreshed.continuation.kind === "complete" ||
          (result.kind === "empty" &&
            refreshed.continuation.kind === "ready" &&
            refreshed.continuation.subsetAfter === prepared.subsetAfter),
        status: `${status}${refreshed.continuation.kind === "blocked" ? (refreshed.continuation.reason === "source_changed" ? " Saved coverage blocks further upload." : " Continue saved upload to finish processing.") : ""}${refreshed.continuation.unresolvedReceipts ? " Unresolved saved receipts remain." : ""}`,
        ...(result.kind === "received" ||
        result.kind === "committed" ||
        result.kind === "saved_upload_committed"
          ? {
              suggestionBinding: {
                batchId: result.batchId,
                bodySha256: result.bodySha256,
                subsetAfter: prepared.subsetAfter,
                subsetThrough: result.subsetThrough,
                target: result.selectedTarget,
              },
            }
          : {}),
        subsetAfter:
          refreshed.continuation.kind === "ready" ||
          (refreshed.continuation.kind === "blocked" &&
            refreshed.continuation.reason === "pending_receipt")
            ? refreshed.continuation.subsetAfter
            : null,
      });
    } catch {
      if (isCurrent())
        setPreparation({
          ...prepared,
          status:
            "Upload interrupted; local preparation is saved. Retry reuses its live upload identity.",
        });
    } finally {
      if (preparationInFlight.current === run)
        preparationInFlight.current = null;
      if (isCurrent()) setPreparing(false);
    }
  }

  async function openConversation(row: r<RecentChatRow>) {
    if (conversationScope.current !== scope || included?.has(row.key) !== true)
      return;
    if (!paidView) {
      setSelected({ scope, key: row.key });
      return;
    }
    const identity = props.paid;
    const group = selectedPaidGroup;
    const snapshot = currentAssignments;
    if (
      identity === null ||
      group === undefined ||
      snapshot === null ||
      paidInFlight.current !== null ||
      openInFlight.current !== null
    )
      return;
    const run = openRun.current;
    const expectedScope = scope;
    const controller = new AbortController();
    openRequest.current = controller;
    openInFlight.current = run;
    setOpeningPaid(true);
    setSelected(null);
    setPaidStatus("Checking group access");
    const isCurrent = () =>
      openRun.current === run &&
      conversationScope.current === expectedScope &&
      !controller.signal.aborted;
    try {
      const cookie = await identity.client.getCookie();
      if (!isCurrent()) return;
      const client: CookieClient = {
        getCookie: async (): Promise<string> => cookie,
      };
      const me = await readControlMe(
        client,
        identity.origin,
        controller.signal,
        isCurrent,
      );
      if (!isCurrent()) return;
      if (me?.id !== identity.userId) {
        setPaidAssignments(null);
        setPaidStatus("Account session expired; sign in again");
        return;
      }
      const page = await readPaidGroups(
        client,
        identity.origin,
        group.after,
        controller.signal,
      );
      if (!isCurrent()) return;
      const current = page?.items.find(
        (candidate: r<PaidGroupPage["items"][number]>) =>
          candidate.id === group.id,
      );
      if (
        current === undefined ||
        (current.status !== "active" && current.status !== "provisioning") ||
        current.access_revision !== group.access_revision ||
        current.status !== group.status
      ) {
        setPaidAssignments(null);
        setPaidStatus("Group access changed; refresh paid groups");
        return;
      }
      const result = await readChatSelectionPage(
        client,
        identity.origin,
        group.id,
        null,
        controller.signal,
        isCurrent,
      );
      if (!isCurrent()) return;
      if (
        result.kind !== "page" ||
        result.page.mode !== snapshot.page.mode ||
        result.page.revision !== snapshot.page.revision ||
        result.page.access_revision !== snapshot.page.access_revision
      ) {
        setPaidAssignments(null);
        setPaidStatus("Group assignments changed; refresh paid groups");
        return;
      }
      setPaidStatus("");
      setSelected({ scope: expectedScope, key: row.key });
    } catch {
      if (isCurrent()) {
        setPaidAssignments(null);
        setPaidStatus("Could not verify group access; refresh paid groups");
      }
    } finally {
      if (openInFlight.current === run) {
        openInFlight.current = null;
        refreshLocal.current?.();
      }
      if (isCurrent()) setOpeningPaid(false);
    }
  }

  useLayoutEffect(() => {
    olderScope.current = scope;
    if (olderPendingCommit.current) {
      olderPendingCommit.current = false;
      setOlderLoading(false);
    }
    setOlderReadError(false);
    return () => {
      olderRun.current++;
    };
  }, [scope]);

  useEffect(() => {
    if (
      Platform.OS !== "ios" ||
      !isGlassEffectAPIAvailable() ||
      !isLiquidGlassAvailable()
    ) {
      return;
    }
    let active = true;
    let changed = false;
    const subscription = AccessibilityInfo.addEventListener(
      "reduceTransparencyChanged",
      (reduced: boolean) => {
        changed = true;
        if (active) setGlassAllowed(!reduced);
      },
    );
    void AccessibilityInfo.isReduceTransparencyEnabled()
      .then((reduced: boolean) => {
        if (active && !changed) setGlassAllowed(!reduced);
      })
      .catch(() => {
        if (active && !changed) setGlassAllowed(false);
      });
    return () => {
      active = false;
      subscription.remove();
    };
  }, []);

  useEffect(() => {
    const run = ++filterRun.current;
    const opened = props.groups;
    setFilters([]);
    if (opened === null) {
      setFilterStatus(
        props.groupsUnavailable
          ? "Local filters are unavailable"
          : "Loading local filters",
      );
      return () => {
        filterRun.current++;
      };
    }
    setFilterStatus("Loading local filters");
    void opened
      .list(LOCAL_PROFILE_ID)
      .then((next: r<LocalChatFilter[]>) => {
        if (filterRun.current !== run) return;
        setFilters([...next]);
        setSelectedFilterId((id: string) =>
          next.some((filter: r<LocalChatFilter>) => filter.id === id)
            ? id
            : "all-chats",
        );
        setFilterStatus("");
      })
      .catch(() => {
        if (filterRun.current === run)
          setFilterStatus("Local filters are unavailable");
      });
    return () => {
      filterRun.current++;
    };
  }, [props.groups, props.groupsUnavailable]);

  useEffect(() => {
    setWindowIndex(0);
    setChatPageIndex(0);
    setSelected(null);
  }, [rosterKey]);

  useEffect(() => {
    const run = ++readRun.current;
    const accounts = accountOrder.slice(
      currentWindow * ACCOUNTS_PER_WINDOW,
      (currentWindow + 1) * ACCOUNTS_PER_WINDOW,
    );
    setSampleState(null);
    setMembershipState(null);
    setSelected(null);
    setChatPageIndex(0);
    let dirty = true;
    let reading = false;
    let initialized = false;
    let active = AppState.currentState === "active";
    const drain = async (): Promise<void> => {
      if (reading) return;
      reading = true;
      try {
        while (
          dirty &&
          active &&
          readRun.current === run &&
          openInFlight.current === null &&
          (!initialized || !localSelection.current)
        ) {
          dirty = false;
          const next: RecentSample[] = [];
          const failures: string[] = [];
          for (const account of accounts) {
            if (readRun.current !== run) return;
            try {
              const page = await readRecentConnectorEvents(
                account.connection,
                account.accountId,
                null,
                EVENTS_PER_ACCOUNT,
              );
              if (readRun.current !== run) return;
              next.push({ account, page });
            } catch {
              if (readRun.current !== run) return;
              failures.push(
                `${account.connection.network} · ${account.accountId}`,
              );
            }
          }
          if (readRun.current !== run) return;
          if (
            !active ||
            openInFlight.current !== null ||
            (initialized && localSelection.current)
          ) {
            dirty = true;
            return;
          }
          if (!initialized) {
            initialized = true;
            setSampleState({
              scope: readScope,
              samples: next,
              initialFailures: failures,
              olderFailures: [],
              depths: next.map(() => 0),
              revision: 0,
              changesAvailable: false,
            });
          } else {
            setSampleState(
              (current: re<NonNullable<typeof sampleState>> | null) => {
                if (
                  current?.scope !== readScope ||
                  localSelection.current ||
                  openInFlight.current !== null
                ) {
                  return current;
                }
                const updated: RecentSample[] = [];
                const depths: number[] = [];
                for (const account of accounts) {
                  const index = current.samples.findIndex(
                    (item: r<RecentSample>) => item.account === account,
                  );
                  const previous = current.samples[index];
                  const depth = current.depths[index] ?? 0;
                  const sample =
                    depth > 0
                      ? previous
                      : (next.find(
                          (item: r<RecentSample>) => item.account === account,
                        ) ?? previous);
                  if (sample !== undefined) {
                    updated.push(sample);
                    depths.push(depth);
                  }
                }
                return {
                  ...current,
                  initialFailures: failures,
                  samples: updated,
                  depths,
                  changesAvailable:
                    current.changesAvailable ||
                    depths.some((depth: number) => depth > 0),
                  revision: current.revision + 1,
                };
              },
            );
          }
        }
      } finally {
        reading = false;
      }
    };
    const changed = (): void => {
      dirty = true;
      void drain();
    };
    refreshLocal.current = changed;
    const subscriptions = accounts.map((account: r<LinkedLocalAccount>) =>
      subscribeConnectorChanges(account.connection, changed),
    );
    const foreground = AppState.addEventListener(
      "change",
      (state: r<AppStateStatus>) => {
        active = state === "active";
        if (active) changed();
      },
    );
    void drain();
    return () => {
      readRun.current++;
      if (refreshLocal.current === changed) refreshLocal.current = null;
      subscriptions.forEach((subscription: r<{ remove(): void }>) =>
        subscription.remove(),
      );
      foreground.remove();
    };
  }, [readScope]);

  useEffect(() => {
    if (selected === null) refreshLocal.current?.();
  }, [selected]);

  const rows = useMemo(() => recentChatRows(samples ?? []), [samples]);

  useEffect(() => {
    const run = ++membershipRun.current;
    setMembershipState(null);
    setChatPageIndex(0);
    setSelected(null);
    if (paidView) return;
    if (samples === null) return;
    if (selectedFilter.kind === "all") {
      setMembershipState({
        scope: membershipScope,
        included: new Set(rows.map((row: r<RecentChatRow>) => row.key)),
      });
      return;
    }
    const opened = props.groups;
    if (opened === null) {
      setFilterStatus("Local filters are unavailable");
      return;
    }
    void (async () => {
      const matches = new Set<string>();
      try {
        for (const row of rows) {
          if (membershipRun.current !== run) return;
          if (
            await opened.includes(LOCAL_PROFILE_ID, selectedFilter.id, row.chat)
          ) {
            matches.add(row.key);
          }
        }
        if (membershipRun.current === run)
          setMembershipState({ scope: membershipScope, included: matches });
      } catch {
        if (membershipRun.current === run)
          setFilterStatus("Could not read this local filter");
      }
    })();
    return () => {
      membershipRun.current++;
    };
  }, [
    rows,
    samples,
    membershipScope,
    selectedFilter.id,
    selectedFilter.kind,
    props.groups,
    paidView,
  ]);

  async function reloadFilters(opened: r<LocalGroups>, run: number) {
    const next = await opened.list(LOCAL_PROFILE_ID);
    if (filterRun.current !== run || props.groups !== opened) return;
    setFilters(next);
    setSelectedFilterId((id: string) =>
      next.some((filter: r<LocalChatFilter>) => filter.id === id)
        ? id
        : "all-chats",
    );
  }

  async function createFilter() {
    const opened = props.groups;
    const run = filterRun.current;
    const name = newFilterName.trim();
    if (opened === null || operationInFlight.current) return;
    if (name.length === 0 || name.length > 120) {
      setFilterStatus("Filter name must be between 1 and 120 characters");
      return;
    }
    operationInFlight.current = true;
    setBusy(true);
    setFilterStatus("Creating local filter");
    try {
      const id = await opened.create(LOCAL_PROFILE_ID, name);
      await reloadFilters(opened, run);
      if (filterRun.current === run && props.groups === opened) {
        invalidateOlder();
        setSelectedFilterId(id);
        setPaidChoice(null);
        setNewFilterName("");
        setEditingFilter(false);
        setFilterStatus("");
      }
    } catch {
      if (filterRun.current === run)
        setFilterStatus("Could not create local filter");
    } finally {
      operationInFlight.current = false;
      if (filterRun.current === run) setBusy(false);
    }
  }

  async function deleteFilter(id: string) {
    const opened = props.groups;
    const run = filterRun.current;
    if (opened === null || operationInFlight.current || id === "all-chats")
      return;
    invalidateOlder();
    operationInFlight.current = true;
    setBusy(true);
    setFilterStatus("Deleting local filter");
    try {
      const result = await opened.delete(LOCAL_PROFILE_ID, id);
      await reloadFilters(opened, run);
      if (filterRun.current === run && props.groups === opened)
        setFilterStatus(result === "deleted" ? "Local filter deleted" : "");
    } catch {
      if (filterRun.current === run)
        setFilterStatus("Could not delete local filter");
    } finally {
      operationInFlight.current = false;
      if (filterRun.current === run) setBusy(false);
    }
  }

  async function toggleIncluded(row: r<RecentChatRow>) {
    const opened = props.groups;
    const run = membershipRun.current;
    if (
      opened === null ||
      selectedFilter.kind !== "filter" ||
      included === null ||
      filterWritePending.current
    )
      return;
    const next = !included.has(row.key);
    filterWritePending.current = true;
    setUpdatingChat(row.key);
    setFilterStatus("");
    try {
      const result = await opened.setIncluded(
        LOCAL_PROFILE_ID,
        selectedFilter.id,
        row.chat,
        next,
      );
      if (membershipRun.current !== run) {
        if (result === "changed")
          setMembershipRevision((value: number) => value + 1);
        return;
      }
      if (result !== "changed") {
        setFilterStatus("This local filter is no longer available");
        return;
      }
      const updated = new Set(included);
      if (next) updated.add(row.key);
      else updated.delete(row.key);
      setMembershipState({ scope: membershipScope, included: updated });
    } catch {
      if (membershipRun.current === run)
        setFilterStatus("Could not update this local filter");
    } finally {
      filterWritePending.current = false;
      setUpdatingChat(null);
    }
  }

  function invalidateOlder() {
    olderRun.current++;
    if (olderInFlight.current === null && !olderPendingCommit.current)
      setOlderLoading(false);
  }

  function refreshSample(): void {
    invalidateOlder();
    setSelected(null);
    setRefresh((value: number) => value + 1);
    if (paidView) setPaidRefresh((value: number) => value + 1);
  }

  async function loadOlderSamples() {
    const current = sampleState;
    if (
      current === null ||
      current.scope !== readScope ||
      olderInFlight.current !== null ||
      olderPendingCommit.current ||
      !current.samples.some(
        (sample: r<RecentSample>) => sample.page.nextOlderThan !== undefined,
      )
    ) {
      return;
    }
    const run = ++olderRun.current;
    const expectedScope = scope;
    olderInFlight.current = run;
    setOlderLoading(true);
    setOlderReadError(false);
    const isCurrent = () =>
      olderRun.current === run && olderScope.current === expectedScope;
    try {
      const advanced = await advanceRecentChatSamples(
        current.samples,
        (account: r<LinkedLocalAccount>, before: string) =>
          readRecentConnectorEvents(
            account.connection,
            account.accountId,
            before,
            EVENTS_PER_ACCOUNT,
          ),
        isCurrent,
      );
      if (advanced === null || !isCurrent()) return;
      const depths = current.depths.map((depth: number, index: number) =>
        advanced.advancedIndexes.includes(index) ? depth + 1 : depth,
      );
      const olderFailures = advanced.failedIndexes.flatMap((index: number) => {
        const failed = current.samples[index];
        return failed === undefined
          ? []
          : [
              `${failed.account.connection.network} · ${failed.account.accountId}`,
            ];
      });
      olderPendingCommit.current = true;
      setSampleState({
        ...current,
        samples: advanced.samples,
        olderFailures,
        depths,
        revision: current.revision + 1,
      });
    } catch {
      if (isCurrent()) setOlderReadError(true);
    } finally {
      if (olderInFlight.current === run) {
        olderInFlight.current = null;
        if (!olderPendingCommit.current) setOlderLoading(false);
      }
    }
  }

  const filteredRows = rows.filter(
    (row: r<RecentChatRow>) => included?.has(row.key) === true,
  );
  const displayedRows = editingFilter && !paidView ? rows : filteredRows;
  const chatPageCount = Math.max(
    1,
    Math.ceil(displayedRows.length / CHATS_PER_PAGE),
  );
  const currentChatPage = Math.min(chatPageIndex, chatPageCount - 1);
  const visibleRows = displayedRows.slice(
    currentChatPage * CHATS_PER_PAGE,
    (currentChatPage + 1) * CHATS_PER_PAGE,
  );
  const selectedRow =
    selected?.scope === scope
      ? (rows.find((row: r<RecentChatRow>) => row.key === selected.key) ?? null)
      : null;
  const deeperAccounts =
    accountOrder.length -
    Math.min(accountOrder.length, (currentWindow + 1) * ACCOUNTS_PER_WINDOW);
  const deeperPages =
    samples?.filter(
      (sample: r<RecentSample>) => sample.page.nextOlderThan !== undefined,
    ).length ?? 0;
  const currentDepths =
    sampleState?.scope === readScope ? sampleState.depths : [];
  const minimumDepth =
    currentDepths.length > 0 ? Math.min(...currentDepths) : 0;
  const maximumDepth =
    currentDepths.length > 0 ? Math.max(...currentDepths) : 0;
  const initialFailures =
    sampleState?.scope === readScope ? sampleState.initialFailures : [];
  const olderFailures =
    sampleState?.scope === readScope ? sampleState.olderFailures : [];

  return (
    <View style={styles.screen}>
      <Text accessibilityRole="header" style={styles.title}>
        Chats
      </Text>
      <View style={styles.drawerSurface}>
        {glassAllowed && (
          <GlassView
            accessible={false}
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
            pointerEvents="none"
            glassEffectStyle="regular"
            style={styles.drawerGlass}
          />
        )}
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: drawerOpen }}
          onPress={() => {
            if (!drawerOpen && props.paid !== null)
              setPaidRequestedFor(paidIdentity);
            setDrawerOpen((open: boolean) => !open);
          }}
          style={[
            styles.drawerToggle,
            glassAllowed && styles.drawerToggleGlass,
          ]}
        >
          <Text style={styles.drawerToggleText}>
            {drawerOpen ? "Close groups" : `Groups · ${viewName}`}
          </Text>
        </Pressable>
      </View>
      {drawerOpen && (
        <View accessibilityLabel="Chat groups" style={styles.drawer}>
          <ScrollView
            nestedScrollEnabled
            style={[
              styles.filterList,
              { maxHeight: Math.max(96, height * 0.3) },
            ]}
          >
            <Text style={styles.sectionTitle}>Paid groups</Text>
            {props.paid === null ? (
              <Text style={styles.detail}>
                Sign in in Connections to view paid groups.
              </Text>
            ) : (
              <>
                {paidGroupStatus !== "" && (
                  <Text accessibilityLiveRegion="polite" style={styles.detail}>
                    {paidGroupStatus}
                  </Text>
                )}
                {currentPaidGroups?.items.map((group: r<PaidGroupRow>) => (
                  <Pressable
                    key={`paid:${group.id}`}
                    accessibilityRole="button"
                    accessibilityState={{
                      selected:
                        paidChoice?.identity === paidIdentity &&
                        paidChoice.id === group.id,
                    }}
                    disabled={
                      paidGroupBusy ||
                      (group.status !== "active" &&
                        group.status !== "provisioning")
                    }
                    onPress={() => {
                      invalidateOlder();
                      setPaidChoice({ identity: paidIdentity, id: group.id });
                      setEditingFilter(false);
                      setSelected(null);
                      setDrawerOpen(false);
                    }}
                    style={styles.filterButton}
                  >
                    <Text style={styles.filterText}>
                      {group.name} · {group.status}
                    </Text>
                  </Pressable>
                ))}
              </>
            )}
            <Text style={styles.sectionTitle}>Local filters</Text>
            <Text style={styles.detail}>
              Filters stay on this device when you sign in or out.
            </Text>
            {filters.map((filter: r<LocalChatFilter>) => (
              <View key={filter.id} style={styles.filterRow}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{
                    selected: !paidView && filter.id === selectedFilterId,
                  }}
                  disabled={busy}
                  onPress={() => {
                    invalidateOlder();
                    setSelectedFilterId(filter.id);
                    setPaidChoice(null);
                    setEditingFilter(false);
                    setDrawerOpen(false);
                  }}
                  style={styles.filterButton}
                >
                  <Text style={styles.filterText}>{filter.name}</Text>
                </Pressable>
                {filter.kind === "filter" && (
                  <Pressable
                    accessibilityLabel={`Delete ${filter.name}`}
                    accessibilityRole="button"
                    disabled={busy}
                    onPress={() => void deleteFilter(filter.id)}
                    style={styles.deleteButton}
                  >
                    <Text style={styles.deleteText}>Delete</Text>
                  </Pressable>
                )}
              </View>
            ))}
          </ScrollView>
          {props.paid !== null && (
            <>
              {currentPaidGroups?.earlierHidden && (
                <Text style={styles.detail}>
                  Earlier paid groups are hidden in this window. Refresh returns
                  to the first page.
                </Text>
              )}
              {currentPaidGroups?.next !== null &&
                currentPaidGroups !== null && (
                  <Pressable
                    accessibilityRole="button"
                    disabled={paidGroupBusy}
                    onPress={() =>
                      void loadPaidGroups(currentPaidGroups.next, true)
                    }
                    style={styles.action}
                  >
                    <Text style={styles.actionText}>More paid groups</Text>
                  </Pressable>
                )}
              <Pressable
                accessibilityRole="button"
                onPress={() => setPaidRefresh((value: number) => value + 1)}
                style={styles.action}
              >
                <Text style={styles.actionText}>Refresh paid groups</Text>
              </Pressable>
            </>
          )}
          <View style={styles.createRow}>
            <TextInput
              accessibilityLabel="New local filter name"
              editable={props.groups !== null && !busy}
              maxLength={120}
              onChangeText={setNewFilterName}
              onSubmitEditing={() => void createFilter()}
              placeholder="New filter"
              returnKeyType="done"
              style={styles.input}
              value={newFilterName}
            />
            <Pressable
              accessibilityRole="button"
              disabled={
                props.groups === null || busy || newFilterName.trim() === ""
              }
              onPress={() => void createFilter()}
              style={styles.createButton}
            >
              <Text style={styles.createText}>Create</Text>
            </Pressable>
          </View>
        </View>
      )}
      <ScrollView
        style={styles.content}
        contentContainerStyle={styles.contentBody}
      >
        {sampleState?.changesAvailable && selected === null && (
          <Pressable
            accessibilityRole="button"
            onPress={refreshSample}
            style={styles.createButton}
          >
            <Text style={styles.createText}>
              New local changes · Return to latest chats
            </Text>
          </Pressable>
        )}
        {filterStatus !== "" && (
          <Text accessibilityLiveRegion="polite" style={styles.detail}>
            {filterStatus}
          </Text>
        )}
        {paidView && (
          <>
            <Text style={styles.sectionTitle}>{viewName}</Text>
            {selectedPaidGroup?.status === "provisioning" && (
              <Text style={styles.detail}>
                Group provisioning · AI is not ready.
              </Text>
            )}
            <Text accessibilityLiveRegion="polite" style={styles.detail}>
              {selectedPaidGroup === undefined
                ? "Choose a local filter or refresh paid groups to select an available group."
                : paidStatus}
            </Text>
            {currentAssignments !== null && (
              <>
                <Text style={styles.detail}>
                  {currentAssignments.page.items.length} assignment rows in this
                  window ·{" "}
                  {currentAssignments.page.mode === "all"
                    ? "Select All includes future discovered chats"
                    : "Explicit chat selection"}{" "}
                  · Sampled local coverage only
                </Text>
                {currentAssignments.earlierHidden && (
                  <Text style={styles.detail}>
                    Earlier assigned chats are hidden. Refresh returns to the
                    first page.
                  </Text>
                )}
                {currentAssignments.page.next !== null && (
                  <Pressable
                    accessibilityRole="button"
                    disabled={paidBusy || openingPaid}
                    onPress={() =>
                      void loadPaidSelection(currentAssignments.page.next, true)
                    }
                    style={styles.action}
                  >
                    <Text style={styles.actionText}>More assigned chats</Text>
                  </Pressable>
                )}
              </>
            )}
            <Pressable
              accessibilityRole="button"
              onPress={() => setPaidRefresh((value: number) => value + 1)}
              style={styles.action}
            >
              <Text style={styles.actionText}>Refresh paid view</Text>
            </Pressable>
          </>
        )}
        {selectedRow !== null ? (
          <RecentConversation
            key={JSON.stringify([scope, selectedRow.key])}
            account={selectedRow.account}
            chat={selectedRow.chat}
            page={selectedRow.page}
            drafts={props.drafts}
            suggestionClosing={readSuggestionClosing}
            onSuggestionClosing={recordSuggestionClosing}
            {...(props.paid !== null &&
            selectedPaidGroup?.status === "active" &&
            suggestionRead?.scope === preparationScope
              ? {
                  suggestion: {
                    client: props.paid.client,
                    origin: props.paid.origin,
                    actorId: props.paid.userId,
                    sessionId: props.paid.sessionId,
                    groupId: selectedPaidGroup.id,
                    accessRevision: selectedPaidGroup.access_revision,
                    ruleRevision: suggestionRead.value.ruleRevision,
                    assignmentId: suggestionRead.value.assignmentId,
                    assignmentEpoch: suggestionRead.value.assignmentEpoch,
                    ownerConnectionId: suggestionRead.value.ownerConnectionId,
                    uploadSeed:
                      preparation?.scope === preparationScope &&
                      preparation.suggestionBinding?.target != null
                        ? {
                            id: JSON.stringify([
                              preparation.suggestionBinding.batchId,
                              preparation.suggestionBinding.bodySha256,
                            ]),
                            source: preparation.suggestionBinding.target,
                          }
                        : null,
                  },
                }
              : {})}
            activeGroupId={paidView ? (selectedPaidGroup?.id ?? null) : null}
            {...(props.paid !== null &&
            selectedRow.account.connection.network === "whatsapp"
              ? {
                  terminalRecovery: {
                    busy: preparing,
                    status:
                      preparation?.scope === preparationScope
                        ? preparation.status
                        : "",
                    onRecover: () => void recoverConversation(selectedRow),
                  },
                }
              : {})}
            onClose={() => setSelected(null)}
            onRefresh={refreshSample}
            {...(canPrepareConversation(selectedRow)
              ? {
                  preparation: {
                    busy: preparing,
                    status:
                      preparation?.scope === preparationScope
                        ? preparation.status
                        : "",
                    next:
                      preparation?.scope === preparationScope &&
                      preparation.result !== null,
                    canPrepare:
                      preparation?.scope !== preparationScope ||
                      preparation.result === null ||
                      preparation.canAdvance,
                    onPrepare: () => void prepareConversation(selectedRow),
                    upload:
                      preparation?.scope === preparationScope &&
                      preparation.result !== null &&
                      preparation.subsetAfter !== null,
                    uploadLabel:
                      preparation?.scope === preparationScope &&
                      preparation.result?.continuation.kind === "blocked" &&
                      preparation.result.continuation.reason ===
                        "pending_receipt"
                        ? "Continue saved upload"
                        : "Upload prepared subset",
                    onUpload: () => void uploadConversation(selectedRow),
                    onCancel: cancelPreparation,
                  },
                }
              : {})}
          />
        ) : (
          <>
            <Text style={styles.sectionTitle}>
              {paidView ? "Assigned on this device" : "Recent on this device"}
            </Text>
            <Text style={styles.detail}>
              {props.inventoryStatus} · {accountOrder.length} loaded account
              {accountOrder.length === 1 ? "" : "s"}
              {props.inventoryHasMore ? " · More accounts in Connections" : ""}
            </Text>
            <Text style={styles.detail}>
              Account window {currentWindow + 1}/{windowCount} · Up to{" "}
              {ACCOUNTS_PER_WINDOW} accounts and {EVENTS_PER_ACCOUNT} events
              each
            </Text>
            <Text style={styles.detail}>
              {samples === null
                ? "Reading local recent events…"
                : included === null
                  ? paidView && !paidBusy && !openingPaid
                    ? `${rows.length} sampled chats · Assigned coverage unavailable`
                    : `${rows.length} sampled chats · Checking ${viewName}…`
                  : `${rows.length} sampled chats · ${filteredRows.length} in ${viewName} · ${visibleRows.length} on this page`}
            </Text>
            {samples !== null && (
              <>
                <Text style={styles.detail}>
                  {samples.length === 0
                    ? "No account pages loaded"
                    : `Account page depth ${minimumDepth + 1}${maximumDepth === minimumDepth ? "" : `–${maximumDepth + 1}`} · Older samples replace each account's current page`}
                </Text>
                <Text style={styles.detail}>
                  {deeperPages} sampled account
                  {deeperPages === 1 ? "" : "s"} have older local pages ·{" "}
                  {deeperAccounts} loaded account
                  {deeperAccounts === 1 ? "" : "s"} in later windows
                </Text>
              </>
            )}
            {initialFailures.length > 0 && (
              <Text style={styles.error}>
                Newest local page unavailable: {initialFailures.join(", ")}.
                Refresh sample to retry.
              </Text>
            )}
            {olderFailures.length > 0 && (
              <Text style={styles.error}>
                Older local page unavailable: {olderFailures.join(", ")}. Retry
                the older pages action.
              </Text>
            )}
            {olderReadError && (
              <Text style={styles.error}>
                Could not read older local pages.
              </Text>
            )}
            <View style={styles.actions}>
              <Pressable
                accessibilityRole="button"
                onPress={refreshSample}
                style={styles.action}
              >
                <Text style={styles.actionText}>Refresh sample</Text>
              </Pressable>
              {deeperPages > 0 && (
                <Pressable
                  accessibilityRole="button"
                  disabled={olderLoading}
                  onPress={() => void loadOlderSamples()}
                  style={styles.action}
                >
                  <Text style={styles.actionText}>
                    {olderLoading
                      ? "Reading older local pages…"
                      : "Older sampled account pages"}
                  </Text>
                </Pressable>
              )}
              <Pressable
                accessibilityRole="button"
                onPress={props.onConnections}
                style={styles.action}
              >
                <Text style={styles.actionText}>Connections</Text>
              </Pressable>
            </View>
            {currentWindow > 0 && (
              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  invalidateOlder();
                  setWindowIndex(currentWindow - 1);
                }}
                style={styles.action}
              >
                <Text style={styles.actionText}>Previous accounts</Text>
              </Pressable>
            )}
            {currentWindow + 1 < windowCount && (
              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  invalidateOlder();
                  setWindowIndex(currentWindow + 1);
                }}
                style={styles.action}
              >
                <Text style={styles.actionText}>Next accounts</Text>
              </Pressable>
            )}
            {!paidView &&
              selectedFilter.kind === "filter" &&
              samples !== null &&
              included !== null && (
                <Pressable
                  accessibilityRole="button"
                  disabled={updatingChat !== null}
                  onPress={() => {
                    setSelected(null);
                    setChatPageIndex(0);
                    setEditingFilter((value: boolean) => !value);
                  }}
                  style={styles.action}
                >
                  <Text style={styles.actionText}>
                    {editingFilter ? "Done editing filter" : "Edit this filter"}
                  </Text>
                </Pressable>
              )}
            {!paidView &&
              samples !== null &&
              included === null &&
              filterStatus === "" && (
                <Text style={styles.detail}>Loading local filter…</Text>
              )}
            {samples !== null && rows.length === 0 && (
              <Text style={styles.detail}>
                No message chats in this recent sample. Source history may still
                be available elsewhere.
              </Text>
            )}
            {samples !== null &&
              included !== null &&
              !editingFilter &&
              filteredRows.length === 0 &&
              rows.length > 0 && (
                <Text style={styles.detail}>
                  {paidView
                    ? "No sampled chats match this assignment window. Other assigned chats or source history may be outside these pages."
                    : "No sampled chats are in this filter. Edit it to include a sampled chat."}
                </Text>
              )}
            {included !== null &&
              visibleRows.map((row: r<RecentChatRow>) => (
                <View key={row.key} style={styles.chat}>
                  <Pressable
                    accessibilityRole="button"
                    disabled={
                      editingFilter || (paidView && (paidBusy || openingPaid))
                    }
                    onPress={() => void openConversation(row)}
                  >
                    <Text style={styles.chatTitle}>
                      {row.chat.conversationId}
                    </Text>
                    <Text style={styles.detail}>
                      {row.chat.network} · {row.chat.accountId}
                    </Text>
                    <Text numberOfLines={2} style={styles.preview}>
                      {row.latest.kind === "message"
                        ? row.latest.text
                        : row.latest.change === "delete"
                          ? "Deletion observed"
                          : `Edit observed${row.latest.text === undefined ? "" : `: ${row.latest.text}`}`}
                    </Text>
                    <Text style={styles.detail}>
                      {row.latest.observedAt ?? "Observation time unavailable"}{" "}
                      · Local sequence {row.latest.sequence}
                    </Text>
                  </Pressable>
                  {!paidView && editingFilter && (
                    <Pressable
                      accessibilityRole="button"
                      disabled={updatingChat !== null}
                      onPress={() => void toggleIncluded(row)}
                      style={styles.action}
                    >
                      <Text style={styles.actionText}>
                        {included.has(row.key)
                          ? "Remove from filter"
                          : "Include in filter"}
                      </Text>
                    </Pressable>
                  )}
                </View>
              ))}
            {included !== null && chatPageCount > 1 && (
              <Text style={styles.detail}>
                Sampled chat page {currentChatPage + 1}/{chatPageCount}
              </Text>
            )}
            {included !== null && currentChatPage > 0 && (
              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  setSelected(null);
                  setChatPageIndex(currentChatPage - 1);
                }}
                style={styles.action}
              >
                <Text style={styles.actionText}>Previous sampled chats</Text>
              </Pressable>
            )}
            {included !== null && currentChatPage + 1 < chatPageCount && (
              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  setSelected(null);
                  setChatPageIndex(currentChatPage + 1);
                }}
                style={styles.action}
              >
                <Text style={styles.actionText}>Next sampled chats</Text>
              </Pressable>
            )}
          </>
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { width: "100%", flex: 1, paddingHorizontal: 20, paddingTop: 20 },
  title: { fontSize: 24, fontWeight: "600", color: "#101820" },
  drawerSurface: { marginTop: 12, borderRadius: 12, overflow: "hidden" },
  drawerGlass: { ...StyleSheet.absoluteFill, borderRadius: 12 },
  drawerToggle: {
    minHeight: 48,
    justifyContent: "center",
    paddingHorizontal: 12,
    borderRadius: 12,
    backgroundColor: "#f1f4f6",
  },
  drawerToggleGlass: { backgroundColor: "transparent" },
  drawerToggleText: { fontSize: 16, color: "#101820" },
  drawer: {
    marginTop: 8,
    padding: 12,
    borderRadius: 14,
    backgroundColor: "#f1f4f6",
  },
  sectionTitle: {
    marginTop: 16,
    fontSize: 17,
    fontWeight: "600",
    color: "#101820",
  },
  filterRow: { flexDirection: "row", alignItems: "center", marginTop: 6 },
  filterList: { marginTop: 8 },
  filterButton: {
    flex: 1,
    minHeight: 44,
    justifyContent: "center",
    paddingHorizontal: 10,
  },
  filterText: { fontSize: 16, color: "#101820" },
  deleteButton: {
    minHeight: 44,
    justifyContent: "center",
    paddingHorizontal: 10,
  },
  deleteText: { color: "#9a2020", fontSize: 14 },
  createRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginTop: 8,
  },
  input: {
    flex: 1,
    minHeight: 44,
    borderWidth: 1,
    borderColor: "#70818b",
    borderRadius: 8,
    paddingHorizontal: 10,
    fontSize: 16,
  },
  createButton: {
    minHeight: 44,
    justifyContent: "center",
    paddingHorizontal: 12,
    borderRadius: 8,
    backgroundColor: "#101820",
  },
  createText: { color: "#ffffff", fontSize: 15 },
  detail: { marginTop: 8, color: "#35454f", fontSize: 15 },
  error: { marginTop: 8, color: "#9a2020", fontSize: 15 },
  content: { flex: 1, marginTop: 8 },
  contentBody: { paddingBottom: 24 },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  action: {
    alignSelf: "flex-start",
    minHeight: 44,
    justifyContent: "center",
    marginTop: 8,
    paddingHorizontal: 12,
    borderRadius: 8,
    backgroundColor: "#f1f4f6",
  },
  actionText: { color: "#204d75", fontSize: 15, fontWeight: "600" },
  chat: {
    marginTop: 12,
    padding: 12,
    borderWidth: 1,
    borderColor: "#70818b",
    borderRadius: 10,
  },
  chatTitle: { fontSize: 17, fontWeight: "600", color: "#101820" },
  preview: { marginTop: 8, color: "#101820", fontSize: 15 },
});
