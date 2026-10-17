import { type } from "arktype";
import {
  IMPORT_GIFT_PER_SEAT,
  PLAN_COMPANY_MONTHLY_MESSAGES,
  PLAN_COMPANY_SEATS,
  PLAN_PERSONAL_MONTHLY_MESSAGES,
  PLAN_PERSONAL_SEATS,
  PLAN_TEAM_MONTHLY_MESSAGES,
  PLAN_TEAM_SEATS,
} from "./limits";

/** The plans a store sells, smallest first (C134). Enterprise is not sold in a store. */
export const STORE_PLAN_IDS = ["personal", "team", "company"] as const;
export const StorePlanId = type("'personal' | 'team' | 'company'");
export type StorePlanId = typeof StorePlanId.infer;

/** Every plan an entitlement can carry: the store plans, and enterprise, which an operator provisions. */
export const PlanId = type("'personal' | 'team' | 'company' | 'enterprise'");
export type PlanId = typeof PlanId.infer;

/** Where an entitlement's money comes from: a store subscription or an operator grant (a Stripe subscription joins later). */
export const FundingSource = type("'store' | 'operator'");
export type FundingSource = typeof FundingSource.infer;

export type SupportLevel = "standard" | "priority" | "on_call";

/** What a store plan gives a Space. */
export type PlanSpec = {
  /** Members of the Space, the owner included. */
  seats: number;
  /** AI-memorised messages a store billing period. */
  monthlyMessages: number;
  /** The one-time import gift of a new paid Space, per seat. */
  giftPerSeat: number;
  support: SupportLevel;
};

/**
 * The catalogue (C134). The server writes these numbers into an entitlement when a store event gives it a plan;
 * the app shows them as copy and never decides a limit. Prices are the stores' own and are not here.
 */
export const STORE_PLANS: Readonly<Record<StorePlanId, PlanSpec>> = {
  personal: {
    seats: PLAN_PERSONAL_SEATS,
    monthlyMessages: PLAN_PERSONAL_MONTHLY_MESSAGES,
    giftPerSeat: IMPORT_GIFT_PER_SEAT,
    support: "standard",
  },
  team: {
    seats: PLAN_TEAM_SEATS,
    monthlyMessages: PLAN_TEAM_MONTHLY_MESSAGES,
    giftPerSeat: IMPORT_GIFT_PER_SEAT,
    support: "priority",
  },
  company: {
    seats: PLAN_COMPANY_SEATS,
    monthlyMessages: PLAN_COMPANY_MONTHLY_MESSAGES,
    giftPerSeat: IMPORT_GIFT_PER_SEAT,
    support: "on_call",
  },
};

/**
 * The store products of one slot and plan (C134). Apple has one subscription group per slot (`space1`) and one
 * product per plan in it (`space1.personal`). Google has one subscription per slot (`space1`) and one base plan per
 * plan (`personal`). The server accepts the products its `STORE_PRODUCTS` setting maps; the app buys these.
 */
export function storeProductIds(slot: number, plan: StorePlanId) {
  return {
    appStore: `space${slot}.${plan}`,
    googlePlay: { product: `space${slot}`, basePlan: plan },
  };
}

/**
 * The same day and time one month earlier in UTC, or the month's last day when it has no such day. A store's
 * monthly period starts a month before it ends, which Google does not say and Apple's purchase date gives only
 * for the current transaction.
 */
export function monthBefore(ms: number): number {
  const at = new Date(ms);
  const year = at.getUTCFullYear();
  const month = at.getUTCMonth() - 1;
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return Date.UTC(
    year,
    month,
    Math.min(at.getUTCDate(), lastDay),
    at.getUTCHours(),
    at.getUTCMinutes(),
    at.getUTCSeconds(),
    at.getUTCMilliseconds(),
  );
}
