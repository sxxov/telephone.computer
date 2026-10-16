import { useState } from "react";
import { useDeleteAccount, type SignedInAccount } from "../api";
import { deletionErrorText, deletionQuestion, deletionText } from "../deletion";
import { ConfirmAction, Field, Status } from "./Form";

/**
 * The account's deletion (messenger.md Settings): the question names what is
 * erased, and the user confirms with their password.
 */
export function DeleteAccount({ account }: r<{ account: SignedInAccount }>) {
  const remove = useDeleteAccount(account);
  const [asking, setAsking] = useState(false);
  const [password, setPassword] = useState("");
  return (
    <>
      {asking && (
        <Field
          label="Password"
          kind="password"
          value={password}
          onChange={setPassword}
        />
      )}
      <ConfirmAction
        label="Delete account"
        question={deletionQuestion()}
        confirmLabel="Delete account and erase my data"
        asking={asking}
        disabled={remove.isPending || (asking && password === "")}
        onAsk={() => setAsking(true)}
        onCancel={() => {
          setAsking(false);
          setPassword("");
        }}
        onConfirm={() => {
          setAsking(false);
          remove.mutate(password);
          setPassword("");
        }}
      />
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
