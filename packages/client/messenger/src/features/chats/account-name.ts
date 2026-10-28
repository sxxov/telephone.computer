import { useAccount } from "../account/api";
import { nameOfEmail } from "./identity";

/** The signed-in person's name for their own avatar: the account's name, else the one their email gives; null signed out. */
export function useAccountName(): string | null {
  const account = useAccount();
  return account.data?.kind === "signed_in"
    ? (account.data.name ?? nameOfEmail(account.data.email))
    : null;
}
