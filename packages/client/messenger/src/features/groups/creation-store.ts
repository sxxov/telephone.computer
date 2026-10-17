import * as Crypto from "expo-crypto";
import { localDatabase } from "../../db/local";
import { PendingGroupCreation } from "./creation";

/** The Space being created, kept in this phone's local database. */
export async function creationStore(): Promise<PendingGroupCreation> {
  return new PendingGroupCreation(await localDatabase(), Crypto.randomUUID);
}
