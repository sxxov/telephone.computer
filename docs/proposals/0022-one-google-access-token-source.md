# 0022 · One Google access-token source, in server/google, for billing and the FCM sender

**Status.** Accepted with amendments by the chief architect 2026-11-16. **Author.** Server engineer. **Ticket.**
V2-20, from its conformance review (fcm.go:197) and security review (NIT fcm.go:68).

## Problem
Google's JWT-bearer exchange is written twice: `server/billing/stores.go` (`playAPI.access`, `assertion`) and
`server/push/fcm/fcm.go` (`Sender.token`, `forget`, `parseKey`). The copies differ in renewal margin (1 min, 5 min),
in the lifetime they refuse (`<= 0`, `<= 5 min`), in errors, and in key policy: fcm keeps a parsed RSA key in its
signer for the Sender's life, and its access token as a plain string, which `%+v` prints.

## Proposal
- `server/google.Tokens`, built by `google.New(account config.ServiceAccount, scope string, client *http.Client)`:
  `Token(ctx) (sensitive.Secret, error)` gives the held access token, or exchanges an assertion for a new one
  (callers wait on one mutex, one exchange at a time); `Forget()` drops the held token after a 401.
- One policy, billing's (reviewed): parse the key per assertion, so no parsed key outlives a call (`google.parseKey`
  joins scope.Encoders); claims as billing writes them (`iss`, `scope`, `aud`, `iat`, `exp`), so `playAssertion`
  still matches byte for byte; renew a minute before expiry; refuse an answer with no token or a lifetime under the
  margin; a 10 s timeout and a 64 KiB answer cap. Errors quote nothing; billing wraps them in ErrStoreUnavailable.
- `google.TokenURI` replaces `billing.GoogleTokens` and `fcm.TokenURI`. fcm keeps its `Scope`, and reveals the token
  only in its own `authorize` (scope.Encoders), which closes the security NIT.
- Scope: server/google joins SecretReaders and Boundaries; fcm stays in both, since it still decodes a send's answer
  and sets the bearer. Both analyzer `want` lines and RFC §8.3's FCM row change, and a Google token row joins.

## Cost (measured by function, insertions plus deletions)
| Part | Lines |
| --- | --- |
| server/google/google.go, new | ~115 |
| fcm.go: parseKey, token, forget, fields, imports out; tokens in | ~118 |
| billing stores.go and service.go: access, assertion, fields, consts out | ~72 |
| scope.go lists and comments, analyzer testdata, RFC rows, fcmtest, main.go | ~23 |
| Tests: the exchange cases move from fcm_test and stores_test to google_test | ~150 to 200 |
| Total | ~480 to 530 |

**Commits.** (1) server/google and its tests, billing converted, scope lists: risk high, a promotion to a shared
owner. (2) fcm.Sender on google.Tokens, fcm_test keeping only the send cases, RFC rows.

**Considered.** Leaving both copies, which drift apart; moving fcm onto billing's playAPI, which makes billing own
FCM's credential; golang.org/x/oauth2/jwt, refused: a new dependency that holds the key as plain []byte in a
long-lived Config and the token as a plain string, and whose RetrieveError quotes Google's answer.
