/**
 * In-process wake-ups: a control job of a kind finished for a tenant on this replica. A hint, never an
 * authority (AP-01): a request that waits on one re-reads the database after it wakes, so a job finished
 * by another replica, or before the wait began, costs the wait's budget and nothing else.
 */
export class JobSettlements {
  readonly #events = new EventTarget();

  /** The job's complete batch committed on this replica. */
  completed(kind: string, tenantId: string | null): void {
    if (tenantId !== null)
      this.#events.dispatchEvent(new Event(`${kind}:${tenantId}`));
  }

  /**
   * Resolves true when a `kind` job of the tenant completes on this replica, or false when `signal`
   * aborts first. It listens from the call on, so a caller subscribes before it reads the state it
   * waits to change.
   */
  completion(
    kind: string,
    tenantId: string,
    signal: AbortSignal,
  ): Promise<boolean> {
    if (signal.aborted) return Promise.resolve(false);
    const result = Promise.withResolvers<boolean>();
    const done = () => {
      signal.removeEventListener("abort", aborted);
      result.resolve(true);
    };
    const aborted = () => {
      this.#events.removeEventListener(`${kind}:${tenantId}`, done);
      result.resolve(false);
    };
    this.#events.addEventListener(`${kind}:${tenantId}`, done, { once: true });
    signal.addEventListener("abort", aborted, { once: true });
    return result.promise;
  }
}
