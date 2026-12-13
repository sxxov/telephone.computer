# 0051 · Staging's payment bypass pays for a verified sign-in

**Status.** Accepted by the chief architect on 2026-12-14, with the security engineer's lens. It holds the RFC words
of the ruling under `plan/features/sign-in.md`'s "Staging cannot offer Google today", so builders copy them and do not
reword them. BI-8's and D8's new words wait on the owner's line in `sign-in.md`; the check is built meanwhile.
**Author.** Chief architect, ruling the messenger outcome's parked branches (proposal 0043). **Tickets.** V2-219
(`sign-in` slice 10), then V2-344 and V2-446, which follow it.

## Problem

RFC §7.7 says the staging bypass "checks the account's own id, which `RegisterChats` carries", and BI-8 says it is
"for listed phone numbers". The server can never check that id. It never sees a linked account (C21: sources,
sessions and keys stay on the phone), so `RegisterChatsRequest.account_id` is whatever the app sends. A list of
numbers would pay for anyone who signs in and sends a listed one. Staging may offer Google (`sign-in` slice 11), and
anyone with a Google account can sign in there, so that list would turn the owner's model spend into a gift to them.

The server does verify one thing, the sign-in. A dev sign-in needs staging's key, which agents' dev clients hold and
no build does (`sign-in`'s "The dev provider must not ship in a staging build"). An Apple or Google sign-in passes
T10's token checks, and its `users` row keeps the provider and the subject's digest. So eligibility comes from there,
and the phone number decides nothing.

## The RFC words

In V2-219's commits.

The schema commit, first: `RegisterChatsRequest.account_id` (`schema/api/v1/chat.proto`) is deleted, with its number
and name reserved. Nothing sends or reads it today.

§7.7, Billing, the bypass item becomes:

> The staging-only payment bypass (BI-8) is a configuration flag absent from production config. It pays only for a
> dev sign-in, or for an Apple or Google sign-in on the server's list, which names each by the provider and the digest
> of its subject that the users table keeps. A phone number would be the app's claim, which the server cannot check,
> so `RegisterChats` carries none.

After the owner's line, if they choose (a), `docs/product.md`'s BI-8 becomes:

> On staging only, never production, a Space is upgraded without paying for a dev sign-in or a listed Apple or Google
> sign-in: the sign-in that links the test number, "the one we made an exception for payments on the db" (owner, D8).

And D8, in `docs/decisions.md` and RFC §16's table, starts "One test number, linked under a sign-in staging's
payment bypass pays for" in place of its words naming the number as the bypass's.

In V2-219's commits, `docs/product.md`, T10:

- In its mitigations, "and any server refuses the bypass beside Apple or Google (RFC §7.7)" becomes "and the bypass
  pays only a dev sign-in or a sign-in on the server's list (RFC §7.7)".
- In its residuals, "it checks no account's own id, as RFC §7.7's will, so the server refuses it beside Apple or
  Google until it does" becomes "it pays every Space a listed sign-in makes, and whoever holds staging's dev key may
  sign in as a dev account and be paid".

## What it makes impossible

An Apple or Google user the owner did not list gets no free Space, whatever their app sends. No new table, mark or
migration exists, so no erasure has to remember one. The server stops receiving a phone number at all.

## Cost to undo

Restoring the number check would restore the hole. Widening or narrowing the list is a change to staging's secrets,
which is the owner's.
