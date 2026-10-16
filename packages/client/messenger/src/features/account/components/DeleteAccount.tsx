import { useState } from "react";
import { useDeleteAccount, type SignedInAccount } from "../api";
import { deletionErrorText, deletionQuestion, deletionText } from "../deletion";
import { Action, Status } from "./Form";
import { ProviderActions } from "./ProviderActions";

/**
 * The account's deletion (messenger.md Settings): the question names what is
 * erased, and the user confirms by signing in again with Apple or Google (C126).
 * A cancelled prompt changes nothing.
 */
export function DeleteAccount({ account }: r<{ account: SignedInAccount }>) {
  const remove = useDeleteAccount(account);
  const [asking, setAsking] = useState(false);
  return (
    <>
      {asking ? (
        <>
          <Status text={deletionQuestion()} />
          <Status text="Confirm with the provider you signed in with, and your account and data are deleted." />
          <ProviderActions
            verb="Confirm"
            disabled={remove.isPending}
            onPress={(provider) => {
              setAsking(false);
              remove.mutate(provider);
            }}
          />
          <Action quiet label="Cancel" onPress={() => setAsking(false)} />
        </>
      ) : (
        <Action
          quiet
          label="Delete account"
          disabled={remove.isPending}
          onPress={() => setAsking(true)}
        />
      )}
      <Status
        text={
          remove.isError
            ? deletionErrorText(remove.error)
            : deletionText(remove.data)
        }
      />
    </>
  );
}
