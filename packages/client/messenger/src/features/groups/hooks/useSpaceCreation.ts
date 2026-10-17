import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { useEffect } from "react";
import { deadline } from "../../../api/deadline";
import { SPACE_CREATION_BUDGET_MS } from "../../../limits";
import {
  forgetInstallationId,
  getInstallationId,
} from "../../../data/installation";
import { selectionHints } from "../../sync/resume";
import type { PaidAccount, ReadyAccount } from "../api";
import { creationStore } from "../creation-store";
import type { CreatedProgress } from "../draft";
import { groupKeys } from "../queries";
import {
  liveCreationSteps,
  resumeSpaceCreation,
  startSpaceCreation,
  type CreationRun,
  type SpaceRequest,
} from "../space-creation";
import { setIssuedInvitations, setIssuedLink } from "./useGroupDraft";

async function creationRun(account: ReadyAccount): Promise<CreationRun> {
  return {
    store: await creationStore(),
    scope: { origin: account.api.origin, ownerId: account.userId },
    steps: liveCreationSteps({
      client: account.api.client,
      installation: { read: getInstallationId, forget: forgetInstallationId },
      settled: selectionHints.emit,
    }),
  };
}

/** One try at creating a Space, and where the draft learns how far it got. */
export type CreateSpaceInput = {
  readonly request: SpaceRequest;
  readonly onProgress: (progress: r<CreatedProgress>) => void;
};

/**
 * Creates a Space: the Space with its chats in one request, then its icon, invitations and link, each
 * confirmed in the local database, so a killed app carries on (C131). A try stops at its budget with a
 * `CreationTimeout`, and the next one carries on from where it stopped. Without a signed-in account the try
 * fails at once.
 */
export function useCreateSpace(paid: PaidAccount) {
  const queryClient = useQueryClient();
  const account = paid.kind === "ready" ? paid.account : null;
  return useMutation({
    mutationFn: async (input: r<CreateSpaceInput>) => {
      if (account === null)
        throw new Error("Creating a Space needs a signed-in account");
      const budget = deadline(SPACE_CREATION_BUDGET_MS);
      try {
        return await startSpaceCreation(
          await creationRun(account),
          input.request,
          input.onProgress,
          budget.signal,
        );
      } finally {
        budget.clear();
      }
    },
    onSettled: () =>
      account === null
        ? undefined
        : queryClient.invalidateQueries({
            queryKey: groupKeys.account(account.userId),
          }),
  });
}

/**
 * Carries on with a Space creation a killed app left, once per start and account: the Space already exists
 * or the same operation is sent again, and only what was not confirmed is done. Invitation codes or a link it
 * issues are shown on the Space, as the flow shows them, because their tokens are shown once.
 */
export function useResumeSpaceCreation(paid: PaidAccount): void {
  const router = useRouter();
  const queryClient = useQueryClient();
  const account = paid.kind === "ready" ? paid.account : null;
  const resume = useMutation({
    mutationFn: async (ready: ReadyAccount) => {
      const budget = deadline(SPACE_CREATION_BUDGET_MS);
      try {
        return await resumeSpaceCreation(
          await creationRun(ready),
          () => undefined,
          budget.signal,
        );
      } finally {
        budget.clear();
      }
    },
    onSuccess: (result) => {
      if (result?.kind !== "created") return;
      if (result.invitations.length === 0 && result.link === null) return;
      setIssuedInvitations(result.invitations);
      setIssuedLink(result.link);
      router.push({ pathname: "/groups/[id]", params: { id: result.groupId } });
    },
    onSettled: () =>
      account === null
        ? undefined
        : queryClient.invalidateQueries({
            queryKey: groupKeys.account(account.userId),
          }),
  });
  const userId = account?.userId ?? null;
  useEffect(() => {
    if (account !== null) resume.mutate(account);
  }, [userId]);
}
