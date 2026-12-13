# Give every setup import a reason on the wire

The original contract asked Go to send the zero enum value for normal progress. Proto3 omits it. Both generated
decoders reject that omission, but accept a stuck row with `PHONE_QUIET`. That rules out an import-screen workaround:
the decoder fails before the view sees the row. Making enums optional would change the generator contract for all
services. Pretending every phone is quiet changes the meaning of the data.

Use a nonzero `NONE`, as for `MemoryMark`. Keep field 7, the reserved zero and the existing quiet-phone number.
The core sends `NONE` whenever `stuck` is false, even after recovery or completion. Ship the generated clients and
embedded core together: an older client will reject the new value. There is no existing setup producer to migrate.

The shared Go fixture must round-trip through both apps with the phases, counts, stuck bits and reasons intact.
It proves the representation, not that the future service emits it. Check that separately through `ObserveSetup`.
Contracts and architecture review precede integration.
