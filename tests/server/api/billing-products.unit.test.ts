import { STORE_PLAN_IDS, storeProductIds } from "@common/contracts/plans";
import { parseStoreProducts } from "@server/api/billing/products";
import { expect, test } from "bun:test";
import { storeProductsSetting } from "../../support/store-products";

// The one STORE_PRODUCTS map from (store, product, base plan) to (plan, slot) (BP-01, C134).
test("the canonical products map every plan of every slot in both stores", () => {
  const products = parseStoreProducts(storeProductsSetting(5));
  if (products === null) throw new Error("The canonical setting must parse");
  for (let slot = 1; slot <= 5; slot += 1)
    for (const plan of STORE_PLAN_IDS) {
      const ids = storeProductIds(slot, plan);
      expect(products.appStore.get(ids.appStore)).toEqual({ plan, slot });
      expect(
        products.googlePlay
          .get(ids.googlePlay.product)
          ?.get(ids.googlePlay.basePlan),
      ).toEqual({ plan, slot });
    }
  expect(products.appStore.size).toBe(15);
  expect(products.googlePlay.size).toBe(5);
  expect(products.appStore.get("space1")).toBeUndefined();
});

test("the owner's own ids are kept, a store may be left out, and an empty setting is both stores off", () => {
  const products = parseStoreProducts(
    '{"app_store":{"com.example.team-one":["team",1]},"google_play":{"sub_two":{"company-plan":["company",2]}}}',
  );
  expect(products?.appStore.get("com.example.team-one")).toEqual({
    plan: "team",
    slot: 1,
  });
  expect(products?.googlePlay.get("sub_two")?.get("company-plan")).toEqual({
    plan: "company",
    slot: 2,
  });
  const appleOnly = parseStoreProducts('{"app_store":{"a":["personal",1]}}');
  expect(appleOnly?.googlePlay.size).toBe(0);
  const none = parseStoreProducts("");
  expect([none?.appStore.size, none?.googlePlay.size]).toEqual([0, 0]);
  expect(parseStoreProducts("{}")?.appStore.size).toBe(0);
});

test.each([
  ["text that is not JSON", "nope"],
  ["a list", "[]"],
  ["an unknown store", '{"stripe":{}}'],
  ["an unknown plan", '{"app_store":{"a":["huge",1]}}'],
  ["enterprise, which no store sells", '{"app_store":{"a":["enterprise",1]}}'],
  ["a slot of zero", '{"app_store":{"a":["personal",0]}}'],
  [
    "a slot past the most a store account holds",
    '{"app_store":{"a":["personal",6]}}',
  ],
  ["a fractional slot", '{"app_store":{"a":["personal",1.5]}}'],
  ["an entry with a third value", '{"app_store":{"a":["personal",1,2]}}'],
  ["an id with a space", '{"app_store":{"a b":["personal",1]}}'],
  ["an empty id", '{"app_store":{"":["personal",1]}}'],
  [
    "a Google product with a flat entry",
    '{"google_play":{"a":["personal",1]}}',
  ],
  ["a base plan with a dot", '{"google_play":{"a":{"b.c":["personal",1]}}}'],
  [
    "one plan and slot given two Apple products",
    '{"app_store":{"a":["team",2],"b":["team",2]}}',
  ],
  [
    "one plan and slot given two Play base plans",
    '{"google_play":{"a":{"x":["team",2]},"b":{"y":["team",2]}}}',
  ],
  ["an unexpected key", '{"app_store":{},"extra":1}'],
])("refuses %s", (_name, text) => {
  expect(parseStoreProducts(text)).toBeNull();
});
