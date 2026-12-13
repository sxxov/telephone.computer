# 0048 · A response carries content only as a reply the generated handler converts

**Status.** Accepted (chief architect, 2026-12-14), on the security engineer's PROPOSE in V2-347's second re-check.
It amends proposal 0020 by replacing its setter. RFC §8.1 changes in the builder's first commit, in the words below.
**Author.** Chief architect, from the security engineer's proposal with the tooling engineer. **Tickets.** V2-347,
slice 6 of `plan/features/memories.md`. Every later response that holds content takes the same path:
`search`'s `MemoryHit.content` and `suggestions`' option text (slice 9).

## Problem

0020 had go-server write one setter per CONTENT field of a response, which hand-written server code calls with a
`sensitive.Text`. V2-347 built it. Its blocking review (`docs/scratch/dispatch/review/V2-347/` in the main checkout)
showed what the setter opens.

- **The route.** Before the branch, no hand-written server code could hold a message with its content set. With the
  setter, any server package can. From there, any Go construct that carries the message to something that encodes it
  reveals the text.
- **Three rounds.** Each round closed the routes it listed, and the next round found another:
  1. `proto.Marshal`, `MarshalOptions.Marshal` and `MarshalAppend`, `anypb.New`, `Any.MarshalFrom` and `ProtoReflect()`.
     The branch closed these with `checkReadBack`.
  2. `protodelim.MarshalTo`, closed by adding it to the list.
  3. A range-over-func iterator, and a func value that returns the message, each handed to an interface. Both are
     still open.
- **Why the list cannot end.** The analyzer has to follow a filled message through every construct Go has: channels,
  generics, closures and reflection. Each Go release can add more. The branch's analyzer grew by about 600 lines
  (`hand_over.go` and `checkReadBack`) and still fails review.

A custody rule that holds only by listing cases is always one finding away from a leak.

## Proposal

Responses work the way requests already do. Requests hold by their type (RFC §8.1).

- **The reply is a struct.** For each method whose response holds a CONTENT field at any depth, go-server writes the
  handler's reply as a plain struct, the same way it writes the request.
  - Every message reachable from the response becomes a struct.
  - Its CONTENT fields are `shared/sensitive` types. Its other fields are typed as the request structs type them.
  - The handler interface returns that struct.
- **The generated handler converts it.** After the handler returns, the generated Connect handler converts the struct
  into the proto message and returns it to Connect's encoder.
  - The converter is the only code that reveals the text.
  - It is unexported and lives in the generated server file, so hand-written code cannot call it or receive what it
    builds.
- **A response with no content does not change.** Its method keeps returning the proto message, since there is
  nothing to convert.
- **The content analyzer's rule stays as on main.** Server code may not read or write a content field. "A response
  carries none" becomes "a response's content is set only by go-server's generated converter".

**What it makes impossible.** Hand-written code never holds a filled response message.

**What remains**, as it does for requests today: Connect's encoder and the interceptors `server/api` installs receive
the message. They all sit in one package and pass the message on unread (`logCalls` reads only the Spec). A rule
fencing them would cover requests and responses together, and it is not this proposal's.

## What stays from 0020 and V2-347's branch

The branch is 177 commits behind main, so its kept work is carried onto a new branch from main.
- **The text stays a `sensitive.Text`** from the tenant row to the converter: the sqlc override that types
  `memories.content`, and `Text.Scan` (`cc52e9ad2`).
- **The generator is in custody.** `lint.yml`'s `custody` lists `tools/cmd/codegen/goserver.go` and the file that
  writes the replies (round 1's second C finding).
- **The flow test** (from `c51bcc06e`): `List` and `BySources` return the memory's text, and no log line holds the
  sentinel.
- **The sensitive analyzer's allowance** moves from `setters.codegen.go` to go-server's generated server files.
  `generate --check` already keeps those from being written by hand. `shared/sensitive`'s docs name them, which
  rewords round 1's two S findings.

## What goes

- The setters, `scope.SettersFile` and `isSetterFile`.
- `checkReadBack`, `hand_over.go`, the list of binary writers and their testdata. No hand-written code holds what they
  guard. The two open C findings close with them.

## RFC §8.1, changed words

After "so no handler ever holds raw content or a credential as a string (§7.4).", add:

"A method whose response holds content returns a plain struct as well, whose content fields are `shared/sensitive`
types. The generated Connect handler converts it into the response after the handler returns, so no hand-written code
holds a response with its content set."

## Cost

- **go-server:** reply structs and converters that mirror its request converters, about 200 lines with the tool test.
- **Handlers:** the three that build memories (`List`, `BySources` and `Remember`, through `buildMemories`) return
  structs instead of messages.
- **No schema change.**
- **The branch's analyzer code goes.** It was never merged.

## Considered

- **Keep the setters and close the two findings** (0020 as written). Each round costs a review and a re-check, and
  every round so far has found another route. Nothing makes the set of routes finite.
- **Keep the setters, and forbid server code from holding a filled message at all.** That means tracking a value
  through every construct again.
- **Convert every response, for one pattern.** It changes every handler and gains no custody. The plugin already uses
  "at any depth" for `NO_SIDE_EFFECTS`, and the same rule fits here.

## Cost to undo

Go back to 0020: generate the setters again and restore the branch's analyzer. Nothing on the wire or in the apps
changes either way.
