# Store products and slots (C134)

What the owner creates in App Store Connect and the Play Console, and the one API setting that maps those products to plans. The console steps themselves (Developer Program, banking and tax, Small Business Program, prices, keys, notifications, testers) are the store runbook of plan064 BP-06 and are added here by that card.

## Plans

Each paid Space is one subscription with one plan:

| Plan | Seats (owner included) | AI-memorised messages a month | Support | Target price |
| --- | --- | --- | --- | --- |
| Personal | 1 | 50,000 | standard | US$20 a month |
| Team | 10 | 1,000,000 | priority | US$200 a month |
| Company | 100 | 5,000,000 | on-call | about US$1,000 a month (US$999.99 where a store caps it) |
| Enterprise | set per grant | set per grant | by contact | none: an operator grants it (`scripts/grant-pilot.ts --plan enterprise`) |

The seats and messages are in `packages/common/contracts/plans.ts`, which the server writes into the Space's entitlement. Prices are the stores': set them in the consoles, and the app shows each store's own localised price.

## Slots

A store account holds one active subscription per subscription group (Apple) or per subscription product (Google), so each paid Space takes a slot, `space1` to `space5` (`STORE_SLOTS_MAX`). A slot offers all three plans, so a plan change stays inside the Space's slot. The app buys in the lowest slot the account does not hold. A fifth Space is the most one store account pays for; larger accounts are Enterprise.

## What to create

For each slot N you want to offer (start with 1 and 2), in each store:

- **App Store:** one subscription group `space<N>` holding three monthly auto-renewable products, ranked Company above Team above Personal so a move up is an upgrade (immediate) and a move down is a downgrade (at renewal):
  - `space<N>.personal`
  - `space<N>.team`
  - `space<N>.company`
- **Google Play:** one subscription `space<N>` with three monthly base plans, with these ids:
  - `personal`
  - `team`
  - `company`

## The API setting

`STORE_PRODUCTS` (Fly secret, optional) is one line of JSON that lists the products the stores sell, each with the plan and slot it gives. Product ids are store settings, not secrets. The API refuses a purchase or a notification for a product that is not listed, and a store with no products is off. For two slots:

```json
{"app_store":{"space1.personal":["personal",1],"space1.team":["team",1],"space1.company":["company",1],"space2.personal":["personal",2],"space2.team":["team",2],"space2.company":["company",2]},"google_play":{"space1":{"personal":["personal",1],"team":["team",1],"company":["company",1]},"space2":{"personal":["personal",2],"team":["team",2],"company":["company",2]}}}
```

The app's build setting `EXPO_PUBLIC_STORE_SLOTS` is how many slots exist (here `2`); the app derives the product ids above and never needs the list.

## How a change of plan reaches a Space

- **Apple:** an upgrade is a new transaction on the same subscription chain with the higher plan's product, effective at once; the server gives the Space that plan and starts a new billing period. A downgrade is only scheduled: the transaction stays on the higher plan until the renewal, whose transaction carries the lower product, and the Space changes then.
- **Google Play:** a change of base plan is a replacement purchase with a new purchase token that names the token it replaces. The server moves the Space to the new token. An upgrade replaces at once; a downgrade (deferred replacement) produces the new token at renewal.

The money source stays separate from the plan: a Space's entitlement is funded by a store subscription or an operator grant (and later a Stripe subscription), and seats, quotas and billing periods read the entitlement only.
