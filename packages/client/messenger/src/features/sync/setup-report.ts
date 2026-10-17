import type { LocalConnection } from "@common/contracts/connector";
import type {
  ReportSetupFactRequest,
  SetupCount,
} from "@common/contracts/native/setup";
import type { NativeBridge } from "../../native/read-model";

/** One fact the app owns, as the app reports it (target §10, "Setup checklist"). */
export type FactReport = {
  readonly fact: ReportSetupFactRequest["fact"];
  readonly state: ReportSetupFactRequest["state"];
  /** A reason code (`working`, `needs_user` and `failing` carry one); null while `done`. */
  readonly code: string | null;
  readonly counts: readonly r<SetupCount>[];
};

/** A suggestion for a replyable message was read as ready: the first one is the whole fact. */
export const FIRST_SUGGESTION_READY: FactReport = {
  fact: "first_suggestion_ready",
  state: "done",
  code: null,
  counts: [],
};

type Reporter = Pick<NativeBridge, "reportSetupFact">;

function request(
  connection: r<LocalConnection>,
  report: r<FactReport>,
): ReportSetupFactRequest {
  return {
    network: connection.network,
    connectionId: connection.connectionId,
    generation: connection.generation,
    fact: report.fact,
    state: report.state,
    ...(report.code === null ? {} : { code: report.code }),
    counts: report.counts.map((count: r<SetupCount>) => ({ ...count })),
  };
}

/**
 * Reports the facts the app owns (push registered, Space active, first
 * suggestion ready) to the sync service of every open connector. The
 * checklist is kept per connection and the app reads the union of them, so
 * each fact goes to all of them.
 *
 * The latest report of each fact is remembered and sent again to a connector
 * opened later, so a fact known before its connector opened is not lost. A
 * report the connector already has costs no call: the service keeps the first
 * time and code of a repeated state anyway. This memory is a cache: the
 * checklist in the service's database is the authority.
 */
export class SetupReports {
  #bridge: Reporter | null = null;
  #connections: readonly r<LocalConnection>[] = [];
  #onError: (error: unknown) => void = () => undefined;
  readonly #latest = new Map<FactReport["fact"], r<FactReport>>();
  readonly #sent = new Map<string, string>();

  /** Reports go to these connections from now on, and the facts known so far go to them at once. */
  attach(
    bridge: Reporter,
    connections: readonly r<LocalConnection>[],
    onError: (error: unknown) => void,
  ): () => void {
    this.#bridge = bridge;
    this.#connections = connections;
    this.#onError = onError;
    void this.#flush();
    return () => {
      if (this.#connections === connections) this.#connections = [];
    };
  }

  /** Reports a fact to every open connection. Failures are reported, never thrown. */
  report(report: r<FactReport>): Promise<void> {
    this.#latest.set(report.fact, report);
    return this.#send([report]);
  }

  /** Forgets every report: the account signed out, so its facts are not the next one's. */
  clear(): void {
    this.#latest.clear();
    this.#sent.clear();
  }

  #flush(): Promise<void> {
    return this.#send([...this.#latest.values()]);
  }

  async #send(reports: readonly r<FactReport>[]): Promise<void> {
    const bridge = this.#bridge;
    if (bridge === null) return;
    const onError = this.#onError;
    await Promise.all(
      this.#connections.flatMap((connection: r<LocalConnection>) =>
        reports.map(async (report: r<FactReport>) => {
          const key = `${connection.network}/${connection.connectionId}/${connection.generation}/${report.fact}`;
          const signature = JSON.stringify([
            report.state,
            report.code,
            report.counts,
          ]);
          if (this.#sent.get(key) === signature) return;
          // Marked before the call, so two identical reports in flight send one.
          this.#sent.set(key, signature);
          try {
            await bridge.reportSetupFact(request(connection, report));
          } catch (error) {
            this.#sent.delete(key);
            onError(error);
          }
        }),
      ),
    );
  }
}
