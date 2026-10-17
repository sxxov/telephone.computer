import type { Generated } from "kysely";

/** The message usage tables (BP-03, C134), joined to `ControlSchema`. */
export interface SpaceUsageTables {
  /**
   * A Space's message usage in one billing period (BP-03, C134). Rows are made at the Space's first use in the period;
   * `quota` follows its entitlement. What running jobs have reserved is `usage_reservations`, not a column.
   */
  space_usage: {
    group_id: string;
    period_start: number;
    period_end: number;
    quota: number;
    live_messages: Generated<number>;
    history_messages: Generated<number>;
    /** History messages the import gift paid for, a part of `history_messages`. */
    gift_used: Generated<number>;
    /**
     * The usage state the members' feeds were last told, live work 2 plus history work 1: 3 all open, 2 only live
     * (history paused itself), 1 only history (the gift), 0 closed.
     */
    notified_state: Generated<0 | 1 | 2 | 3>;
    /** The Space chose to let history use the rest of this period (BP-04). */
    history_continued: Generated<0 | 1>;
    updated_at: number;
  };
  /** A Space's one-time import gift (C134), credited with its first entitlement. */
  space_gifts: {
    group_id: string;
    total: number;
    used: Generated<number>;
    credited_at: number;
  };
  /** What a job, or a whole history run, has reserved and not yet settled against a period's gift and quota. */
  usage_reservations: {
    owner_id: string;
    kind: "job" | "run";
    group_id: string;
    period_start: number;
    gift_messages: Generated<number>;
    quota_messages: Generated<number>;
    created_at: number;
  };
  /** One committed window's messages, so a replayed commit counts once. */
  usage_commits: {
    job_id: string;
    window_key: string;
    group_id: string;
    period_start: number;
    history: 0 | 1;
    messages: number;
    created_at: number;
  };
}
