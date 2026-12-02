# Sealed changes in a case

A phone's edit (`secretEncryptedMessage`), an encrypted reaction and a comment carry their content sealed under the
message secret of the message they change. The scrubber remembers, in memory only, each real secret it scrubs (a
message's, a sent message's, a history message's). It opens a later change with it, scrubs the content as any message,
and seals it again under a synthetic secret: the keyed bytes the original's `messageSecret` became, with the mapped
nonce, ids and JIDs in whatsmeow's key derivation. A client that receives the scrubbed original opens the scrubbed
change as whatsmeow does, and so does the review.

So a case that records a change records its original first, in the same run. A change whose original came before the
recording stays keyed bytes, which nothing opens.

What stays keyed bytes whatever the case holds:
- a poll vote: its content is hashes of the poll's options, which no longer match once the options are filler, so
  record no poll-vote case;
- an event's or a poll's edit, until a case needs one and the scrubber opens it;
- media files, encrypted under a media key the scrubber maps: they are not recorded.

The first two are tests in `core/replay/sealed_test.go`. No test holds the third: the tap's one download is a history
chunk (`core/networks/whatsapp/recorder_tap.go`), and review keeps it so.
