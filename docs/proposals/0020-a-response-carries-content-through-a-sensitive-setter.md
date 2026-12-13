# 0020 · A server response carries content only through a generated setter that takes sensitive.Text

**Status.** Accepted by the chief architect on 2026-12-04, and amended by proposal 0048 on 2026-12-14. Under the
amendment, a response's content is set by go-server's generated converter, from the struct a handler returns. It is no
longer set by a setter that server code calls. The Proposal's first and third bullets are read that way; the rest
stands. **Author.** Server engineer. **Ticket.** V2-16, MemoryService.

## Problem

`api.v1.Memory.content` is a memory's text, marked CONTENT. MemoryService's List and BySources must return it to
the memory's owner (ME-6, ME-7), and V2-19's search to a Space's members. The content analyzer forbids server code
any use of a content field, "a response carries none" (`tools/lint/content/content.go`), so today the
server builds every Memory with its content unset. Nothing sanctioned writes a content field of a response.

## Proposal

- Codegen writes, in each go-server package, one setter per CONTENT field of a response message, such as
  `apiv1server.SetMemoryContent(m *apiv1.Memory, t sensitive.Text)`. It is the only way server code fills one: the
  text stays a `sensitive.Text` from the tenant file's read to the response, and the setter unwraps it where the
  generated handler hands the message to connect's encoder.
- The tenant store's sqlc override types `memories.content` as `sensitive.Text`, so no row hands out a plain string.
- The analyzer still reports any read or write of a content field in the server; the generated setter, being
  generated, is not judged. A content field read in the server stays forbidden.
- Sinks are unchanged: a Memory holding content is still a message with content to the sink rules.

## Cost

About 80 lines of codegen and its test, a sqlc override, and one line per server site (composed in
`server/chats/memories.go` today). No schema change: `Memory.content` already exists.

## Considered

- An allowance in the analyzer for `server/chats`: a hand-written exception, and the next response repeats it.
- Content sent to the phone by another route (the core decrypts): memories are server-made and the server's to
  serve; there is no second copy on the phone.
- Leave content out of the API: the memories panel (ME-6) has nothing to show.
