import { STORE_SLOTS_MAX } from "@common/contracts/limits";
import { StorePlanId } from "@common/contracts/plans";
import { type } from "arktype";

/** What a store product gives: the plan, and the store slot it sits in (C134). */
export type PlanSlot = { plan: StorePlanId; slot: number };

/**
 * The products the stores sell, from the one `STORE_PRODUCTS` setting (BP-01, C134). Apple has a product id for
 * each plan of a slot. Google has one subscription product for each slot with a base plan for each plan.
 */
export type StoreProducts = {
  appStore: ReadonlyMap<string, PlanSlot>;
  /** Product id, then base plan id. */
  googlePlay: ReadonlyMap<string, ReadonlyMap<string, PlanSlot>>;
};

const Entry = type(["'personal' | 'team' | 'company'", "number.integer"]);
// The shape the owner writes: a product id (and for Google a base plan id) to `[plan, slot]`.
const Setting = type({
  "+": "reject",
  "app_store?": { "[string]": Entry },
  "google_play?": { "[string]": { "[string]": Entry } },
});
// A product id: letters, digits, dots, hyphens and underscores. A base plan id has no dots. The stores' own, stricter
// rules are theirs to apply; these only keep stray text out of the map.
const PRODUCT_ID = /^[A-Za-z0-9._-]{1,128}$/;
const BASE_PLAN_ID = /^[A-Za-z0-9-]{1,63}$/;

function planSlotOf(entry: r<typeof Entry.infer>): PlanSlot | null {
  const [plan, slot] = entry;
  return slot >= 1 && slot <= STORE_SLOTS_MAX ? { plan, slot } : null;
}

/** Reads `entries` into `into`, false when an id or a slot is out of range, or a plan and slot is listed twice. */
function collect(
  entries: r<Record<string, typeof Entry.infer>>,
  idKind: "product" | "basePlan",
  into: wr<Map<string, PlanSlot>>,
  seen: wr<Set<string>>,
): boolean {
  for (const [id, entry] of Object.entries(entries)) {
    const found = planSlotOf(entry);
    if (
      found === null ||
      !(idKind === "product" ? PRODUCT_ID : BASE_PLAN_ID).test(id)
    )
      return false;
    const key = `${found.plan}/${found.slot}`;
    if (seen.has(key)) return false;
    seen.add(key);
    into.set(id, found);
  }
  return true;
}

/**
 * The product map from the setting's JSON, or null when it is not one: not JSON, not that shape, a slot outside 1 to
 * `STORE_SLOTS_MAX`, an id out of form, or one plan and slot given two products in a store. An empty setting is an
 * empty map: both stores are off.
 */
export function parseStoreProducts(text: string): StoreProducts | null {
  const none = { appStore: new Map(), googlePlay: new Map() };
  if (text === "") return none;
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch (error) {
    // Text that is not JSON is the one expected failure; anything else is not ours to hide.
    if (error instanceof SyntaxError) return null;
    throw error;
  }
  // An all-optional shape would let a list through.
  const setting = Array.isArray(json) ? null : Setting(json);
  if (setting === null || setting instanceof type.errors) return null;
  const appStore = new Map<string, PlanSlot>();
  if (!collect(setting.app_store ?? {}, "product", appStore, new Set()))
    return null;
  const googlePlay = new Map<string, ReadonlyMap<string, PlanSlot>>();
  const seen = new Set<string>();
  for (const [product, plans] of Object.entries(setting.google_play ?? {})) {
    const bases = new Map<string, PlanSlot>();
    if (!PRODUCT_ID.test(product) || !collect(plans, "basePlan", bases, seen))
      return null;
    googlePlay.set(product, bases);
  }
  return { appStore, googlePlay };
}
