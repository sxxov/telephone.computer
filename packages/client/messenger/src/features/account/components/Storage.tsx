import { useMemo } from "react";
import { useLinkedAccounts } from "../../connections/api";
import { syncedConnections } from "../../sync/status";
import { useClearMediaCache } from "../api";
import { clearedText } from "../cache";
import { Action, Status } from "./Form";

/**
 * The media cache (messenger.md Settings, U15): photos and files read from the
 * sources are kept on the phone only while they are cached, and this empties
 * the cache. What a send or an upload still needs stays.
 */
export function Storage() {
  const linked = useLinkedAccounts();
  const connections = useMemo(
    () => syncedConnections(linked.accounts),
    [linked.accounts],
  );
  const clear = useClearMediaCache();
  return (
    <>
      <Action
        quiet
        label="Clear cached photos and files"
        disabled={clear.isPending || connections.length === 0}
        onPress={() => clear.mutate(connections)}
      />
      <Status
        text={
          clear.isError
            ? "Could not clear the cache. Try again."
            : clearedText(clear.data)
        }
      />
    </>
  );
}
