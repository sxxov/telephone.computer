---
id: media-and-chat-info
kind: feature
owner: chat-ux-engineer
status: building
---
## Outcome

"A photo, video, sticker, GIF, voice note, file, location, contact or poll someone sends me shows in the chat as it
does in WhatsApp, at its final size from the first frame, downloads as WhatsApp's settings say, and opens when I tap
it. I vote on a poll by tapping an option. I send photos, videos, files and voice notes from the composer. I can clear
the media my phone keeps without losing anything I am still sending. I open a chat's info and see its picture,
description, media, links and docs, members and disappearing timer, and I mute, leave, rename or change what the source
lets me. I forward a message to one chat and see who read mine." (CH-7's Forward and Message info, CH-9, CH-10; PU-4's
display of polls, stickers, locations and contacts; C150.) Star is out of v1, and chat info shows only what the
connector handles (the owner's rulings of 2026-12-07, under What is wrong).

**Proof.** On the owner's iPhone build (V1-23) and an Android device, each linked to the test number (D8), with
WhatsApp on the Android emulator beside them, screen recordings of:
1. The test number's phone sends one of each kind above. Each shows in both apps as WhatsApp draws it, and nothing
   moves when its picture arrives.
2. Tapping each: a photo and a video open full screen, a voice note plays with its waveform, a document opens, a
   location opens in the platform's maps, a contact card shows its numbers, a poll shows its votes, and tapping one of
   its options votes, seen counted on WhatsApp.
3. A photo, a video, a file and a voice note sent from each app. WhatsApp shows each with its thumbnail, duration and
   waveform (`sending` owns the send, this feature the picker and recorder).
4. Airplane mode on, a photo sent (it waits), Clear media in Settings, airplane mode off: the waiting photo is sent,
   and an older photo downloads again when opened.
5. Chat info of a direct chat and of a group where the test number is admin: description, the media grid, members with
   admins marked, the group's picture and the timer changed here and seen changing on WhatsApp, mute, leave.
6. A photo forwarded to another chat, and Message info on a group message showing who read it and when.
7. On cellular with WhatsApp's default settings: a new photo and voice note arriving are fetched at once, a new video
   waits with its size until tapped or Wi-Fi; opening a 1,000-photo history chat fetches only the photos scrolled past
   (the core's data counter shows it). Videos set to "Wi-Fi and cellular" in Settings then fetch on arrival.

The art director passes the recordings, and the links go in the chat parity checklist's CH-7, CH-9 and CH-10 rows.

## Design

How it works today, layer by layer (main at 44ca8fcab).

**Core: what a media message becomes.**
- mautrix-whatsapp converts every WhatsApp message. Its media path has two modes (`msgconv/wa-media.go:88-125`):
  direct media, where it mints a content URI through `GenerateContentURI` and keeps the keys to download later, and
  reupload, where it downloads the whole file at once and hands it to the Matrix side's `UploadMedia`.
- Direct media is off. Only a Matrix connector turns it on, by calling `SetUseDirectMedia()` before the network starts
  (`bridgev2/matrix/directmedia.go:64`, `networkinterface.go:276-285`). `core/bridge` implements `GenerateContentURI` and
  `ParseContentURI` (`bridge.go:231-243`) but never calls `SetUseDirectMedia`, so `MsgConv.DirectMedia` stays false.
- So every incoming photo, video, voice note, document and sticker takes the reupload path:
  `reuploadWhatsAppAttachment` downloads it whole from WhatsApp (`wa-media.go:411`), then `intent.UploadMedia` refuses
  it (`core/bridge/intent.go:197`, `errNoMedia`), and `makeMediaFailure` sends an `m.notice` "Failed to bridge image,
  please view it on the WhatsApp app" (`wa-media.go:457`).
- The arrival write stores that notice as the contact's text (`core/bridge/write.go:163`, `content.go:39-45`). It is
  indexed for search and counts as something they wrote.
- Three converters call `UploadMedia` in either mode: contact cards (`wa-contact.go:37`, which then become "Failed to
  reupload vcard"), location thumbnails (`wa-location.go:50`) and link-preview images (`urlpreview.go:74`).
- Avatars take the same switch (`connector/chatinfo.go:499`), so no chat or person has a picture.
- No test sees this. Every bridge test mints its own URI with `GenerateContentURI` (`intent_test.go:615-645`), and no
  flow sends media from the fake phone into a chat. I found it by reading, so slice 1 starts with the failing test.
- What a row keeps: `media_json` holds the Matrix content's media fields in upstream's encoding (`content.go#buildContent`):
  the URI, file info with size, width, height and duration, file name, voice waveform, the GIF mark and
  `BeeperViewLimited`. A location keeps its geo URI and pin text, and its row text stays empty.
- `core/store/summary.go#classifyMedia` is the one place a kind is worked out. It feeds `MessageSummary.media_kind`
  and `duration_ms` for the chat list's preview and a quote.
- `TimelineRow` has no media field (`schema/core/v1/timeline.proto`): a timeline cell gets only `text`, so a photo
  without a caption is an empty bubble.
- Polls arrive as `m.text` with upstream's English fallback ("…This message is a poll. Please open WhatsApp to vote.",
  `wa-poll.go:55`), with the MSC3381 poll in the content's extra. Votes come as `org.matrix.msc3381.poll.response`, which
  `isTimelineType` (`bridge.go:319`) drops. No poll is drawn as a poll.
- There is no `media` table and no cache directory. RFC §5.4 names `media(ref, path, size, pinned_by_command)`; only
  `sending/` exists, for the files the outbox sends (`sending` feature, `staged.go`).

**Core: chat info.**
- `ObserveChat` serves `ChatRow` (title, initials, kind, muted, history). `ChatRow.avatar` is a reference nothing
  resolves. `ObserveChatInfo` and `ObserveGallery` are RFC §5.5 names with no schema.
- `roomState` keeps a chat's title, avatar, kind and RoomFeatures (`core/bridge/state.go`). It drops the topic,
  disappearing timer, power levels and pinned events. `GetMembers` knows no members.
- The chat's stored RoomFeatures already say what chat info may offer: `State` per state event type,
  `MemberActions`, `DisappearingTimer`, `DeleteChat` and `Poll` (`event/capabilities.go:26-71`).
- mautrix-whatsapp handles, from the Matrix side: room name, topic and avatar, disappearing timer, membership
  (add, remove, leave), mute, delete chat, block user and poll votes (`connector/handlematrix.go`). It does not handle
  power levels (promote, demote), report ("not supported on WhatsApp", `handlematrix.go:741`), the invite link (a bot
  command only, `commands.go:215`, and our empty command prefix turns commands off), or Star.
- Star exists only in whatsmeow (`appstate/encode.go:246#BuildStar`). Neither bridgev2 nor mautrix-whatsapp carries a
  star in either direction.

**Core: what is served.** `MessageService.Forward` is declared and unserved. No Star, Message info, FetchMedia,
chat-info or gallery method exists.

**Server.** Nothing. Media and chat info never leave the phone. Memory windows will need a message's media bytes
(`core/sync/client.go:30` budgets for them, `server/llm/media.go` reads them); `memories` is this cache's second
reader and calls the same fetch.

**iOS.** `ios/Packages/Features` has one area, `Chats`. The design system has `Bubble`, `MessageBody` (text only),
`SummaryLine` (a media glyph and word per kind), `Avatar` (takes an optional `Image`) and `Composer` (an Attach button).
No media cell, viewer, picker, recorder, chat info screen or gallery exists. Since 2026-12-07, `ios/Packages/Media`
holds the one iOS preparer (slice 26, V2-305), which nothing calls yet.

**Android.** The same: `Bubble.kt` and `MessageBody.kt` draw text, `SummaryLine.kt` draws kinds, `Composer.kt` has
Attach, and `android/feature` has `chats` and `conversation` only.

**Routes.** `schema/routes/v1/routes.proto` has `Chats` and `Conversation` only.

**Boundaries.**
- `sending` (mautrix engineer) owns every write through the door: `SendAttachment`, the command outbox (its slice 12)
  that chat admin actions and Forward ride on, and what a media send carries (its slice 18: the core states what a
  chat accepts, and this feature's one preparer per platform, slices 26 and 27, turns the user's media into it). Its
  slice 19 moves one's own sent file into this feature's cache, where it expires as every entry does (slice 46).
- `conversation` (also mine) owns the timeline, `TimelineCell`, the long-press menu and the bar. This feature adds the
  media cells to `TimelineCell`, and the Forward and Message info items to the menu, each once its command is served.
  There is no Star item: the owner left Star out of v1. `conversation.md`'s "owns ... Star" and its menu line naming
  Star change at that file's next owner session.
- `chat-list` (also mine) draws avatars and badges from this feature's fetch (its slice 17).
- `whatsapp-fidelity` (mautrix engineer) keeps members (its slice 10), group receipts (its slice 12) and the erase of a
  deleted message. It asked that the erase also remove the message's cached file; slice 4 builds that hook.
- `linking` owns unlink's erase (V2-110); the cache's rows cascade from `chat`, and its files go with them (slice 4).
- `settings-and-devices` draws the Storage row that shows the cache's size and calls Clear (slice 6 serves both) and
  states how long the cache keeps a file (slice 46 serves the period), and the media auto-download rows slice 43 will
  serve.
- `account-erasure` owns the phone's one erase (V2-406, V2-407); this feature's tables and files join it (What is
  wrong).
- `memories` places its section in chat info, and `history-ring` its Study mode row there (its slice 12).
  `spaces-and-billing` places the Space section. This feature draws the screen and the headed sections' frames.
- `search` owns CH-11, cut from V4-08 (c).

## What is wrong

- **Chief architect, V2-306 review: name a shared test-fixture home.** Move the unchanged fixture bytes and
  update SwiftPM's test resources in a preparatory commit before the Android media module, then point the Android
  test assets at that home. Today they read `ios/Packages/Media/Tests/MediaTests/Fixtures`. The re-check leaves
  this proposal open without blocking the ticket. It accepted the bounded JPEG reader because Android Lint
  rejects framework `ExifInterface` for security bugs on older SDKs. An AndroidX replacement needs a proposal.

- **V2-306's legacy device proof remains open.** The available Android images were API 36 and 36.1. On API 24–27
  the preparer uses BitmapFactory sampling and reads only JPEG IFD0 orientation, because Android Lint rejects the
  older framework ExifInterface and the slice adds no library. Instrumentation covers both TIFF byte orders and
  an out-of-segment directory offset. The same fixture tests assert the HEIC and Opus refusals when run on the
  older APIs. Run those cases on an older device when attaching from the composer.


**What I would delete, redesign or stop doing.**
- **Every incoming photo becomes the text "Failed to bridge image", after downloading it in full.** Evidence under
  Design. bridgev2's designed path is direct media, which `core/bridge` half-implements already. Redesign: the Matrix
  side's `Start` calls `SetUseDirectMedia()` on a network that implements `bridgev2.DirectMediableNetwork`, as
  bridgev2's own Matrix connector does, and media is fetched through `Network.Download` when the user needs it. This
  deletes the reupload path's eager downloads (history included), the notice rows, and the "media is never uploaded
  here" half of `errNoMedia`'s doc. No upstream change. Slice 1.
- **Contact cards, location thumbnails and link previews need `UploadMedia` in every mode.** A vCard is a few hundred
  bytes the network will never serve again. Redesign: `UploadMedia` keeps a file up to a small cap in the media cache
  as a kept entry, which Clear never removes (no network could serve it back), and answers a `cache.` content URI.
  `UploadMediaStream` stays refused, so a large reupload can never land on disk. Slice 3.
- **The timeline cannot draw media.** `TimelineRow` carries only text. Redesign: `TimelineRow.media`, one message
  filled from `media_json` by the function that already classifies it (`classifyMedia` grows into the reader of the
  whole media), with the kind, width and height (so the placeholder has its final size, C146), duration, waveform,
  file name and size, MIME type, a location's coordinates and pin text, a contact card's name, `view_once`, the
  reference the fetch takes, and the cached file's path once there is one. `MessageSummary` keeps its own fields and
  reads them from the same function. Slice 2.
- **The RFC's `media` table is shaped for a cache that also pins sends.** `sending` keeps pending files in `sending/`
  and deletes them when they leave the outbox, so "a file a pending send still needs is never cleared" (CH-9) already
  holds by construction: the cache never holds them. I drop `pinned_by_command`. The table is
  `media(ref PRIMARY KEY, chat_id REFERENCES chat ON DELETE CASCADE, source_id, name, size, kept, fetched_ts)`, files
  under `<data>/media/` opened through `os.Root` as `staged.go` does, a file deleted only after its row's delete
  commits, and a start-time sweep of files no row names. As ruled: `name` is relative to `<data>/media/` and the core
  joins the root when it reads; the delete after commit and the sweep are promoted from `staged.go` to one owner in
  `core/bridge` first (slice 24), and slice 4 is their second user. Slice 4.
- **Nothing says where a cached file dies.** Rules the cache keeps, each tested in slice 4:
  - a message erased (deleted for everyone, disappearing timer, `whatsapp-fidelity`'s erase, and that file's slice 5
    whole-row delete, as it asked) loses its files, its kept thumbnail (slice 21) included;
  - a chat erased (`DeleteRoom`, unlink) loses its files through the cascade and a delete after commit;
  - the phone's data erased (`account-erasure`, below) loses every row and file;
  - view-once media is never fetched and never cached. A linked device cannot open it on WhatsApp either, so its cell
    says to open it on the phone (C150);
  - Clear removes every entry not `kept`;
  - a message's entry not `kept` expires a set time after it arrived (slice 46), one's own sent media included; a
    kept entry never expires, since no network serves it again, and pictures and logos go only when replaced;
  - the directory stays inside the data directory, which C102 keeps out of device backups.
- **`FetchMedia(ref, max_pixel_size)`, as I proposed in `chat-list`, would make the core decode a contact's images**
  to resize them. Go's decoders are memory-safe but slow on a phone, and they cannot read HEIC or video. Redesign:
  the core fetches and caches the file as the network serves it and answers its path; each app decodes it with the
  platform's decoder, downsampled to the view (`CGImageSourceCreateThumbnailAtIndex`, Android's `ImageDecoder` with a
  target size), as every messenger does. Ruled with `sending`'s preparation line: the core runs no image or video
  codec. That changes T5's surface, which the security engineer states in slice 25 before slice 7, the preparers
  (26, 27) or `sending`'s slice 18 merge. A path an app holds can vanish after an erase or Clear, so a failed open
  draws the placeholder and fetches again, never an error (slices 7 to 10).
- **WhatsApp's embedded JPEG thumbnail is thrown away.** In direct-media mode a photo or video arrives with no preview
  (`GetJPEGThumbnail` is read only for locations, `wa-location.go:84`), so its cell is a blank at its final size until
  the fetch lands. WhatsApp shows the blurred thumbnail at once. Upstream change: mautrix-whatsapp uploads the embedded
  thumbnail through `UploadMedia` as `info.thumbnail_url` when direct media is on. Slice 21 (V2-467): the owner ruled
  that we carry patches until the app is built, so `whatsapp-fidelity` cleared it to card now. Its cells are one
  platform each, slices 41 and 42.
- **Polls are text with an English tail.** Redesign: the core reads the MSC3381 poll from the message's content (its
  question, options and how many may be picked) into `TimelineRow.media`, keeps votes in a `poll_vote` table from
  `poll.response` events instead of dropping them, and the row carries each option's count and whether the user picked
  it. The fallback body stops being the row's text, so search and memories see the question and options, not "Please
  open WhatsApp". Slice 13.
- **Animated stickers.** Direct media serves WhatsApp's own animated stickers as Lottie JSON
  (`directmedia.go#makeDirectMediaResponse`, `video/lottie+json`), which neither platform draws without a library.
  Third-party animated stickers are animated WebP, which both platforms decode. Ruled: lottie-ios and lottie-android,
  each imported only by one wrapper in the design system's sticker cell (an import rule, slice 28), the licences and
  T5 in slice 25, a size cap in `core/media` (slice 4), and the cells in slices 29 and 30. Until they land, a Lottie
  sticker draws the sticker placeholder.
- **Slice 28 created slice 29's file as an empty shell** (V2-299, tooling engineer, 2026-12-07). The tree check
  (`tools/internal/scope/lint.go#CheckTree`) refuses an exclude path that matches no file, and the rule's one allowed
  file, `StickerAnimation.swift`, is slice 29's. The commit adds it as `EmptyView`; slice 29 fills it and adds
  `import Lottie` there. The Android path is a constant in `checkLottieImport`, so no `StickerAnimation.kt` exists yet
  and slice 30 creates it at `android/designsystem/src/main/kotlin/computer/telephone/design/system/`. Both rules
  catch an import only, not a fully qualified use of a Lottie name without one.
- **Chat info has no source for half of CH-10.** Topic, timer, admins and pinned events are dropped at `roomState`, and
  members wait on `whatsapp-fidelity` slice 10. That owner offered the topic, timer and admins slice on request; it is
  slice 14 here, built by the mautrix engineer. Pinned messages are a banner over the timeline in WhatsApp, not chat
  info, so they go to `conversation` at its next owner session and have no slice here.
- **What chat info offers must come from the connector, never from the network's name.** As ruled (2026-12-08, below):
  an action shows only where the chat's connector implements bridgev2's handler for it and the chat's RoomFeatures
  allows it. Both readers exist or are carded, and slice 15 extends them, never a second one: `more-networks`' V2-396
  records on the `account` row which handler interfaces the live client implements (tags, mute, marked unread), and
  slice 15 adds membership, room name, topic, avatar, the disappearing timer, delete chat and user blocking the same
  way; `sending` slice 11 (V2-181) reads the stored RoomFeatures, and slice 15 maps `State`, `MemberActions`,
  `DisappearingTimer` and `DeleteChat` in the same function (rule of two). mautrix-whatsapp handles none of report,
  the invite link, admin rights or the security code, so those rows never show.
- **The connector handles the group's picture, and no slice set it.** `HandleMatrixRoomAvatar` exists, so chat info
  offers it. The security engineer's note below asks that the picture reach `convertRoomAvatar` as a square JPEG with
  a side strictly between its bounds (190 and 720), which passes undecoded. Decision: the core states the bounds from a
  fact on `bridge.Network` (slice 15), the preparers make that file (slices 44, 45), slice 19 sends it as a staged file
  through `SetChatPicture`, and slices 33 and 34 draw the row.
- **"Open in WhatsApp" has no generic source.** bridgev2 carries no per-chat link, and the bridge info's
  `external_url` is unset. Decision: `bridge.Network` gains an optional function from a chat to its link in the
  source app, which `core/networks/whatsapp` fills (`https://wa.me/<number>` for a person, nothing for a group). The
  core sends it in `ChatInfo`, and the row shows only when it is set. No network name reaches an app.
- **V4-08 was a batch ticket, pre-split by the lead into (a) to (d).** Its (c) is `search`'s file. The rest is this
  file's slices, and V4-08 is rewritten as slice 23, the proof, so G5 still waits on this feature. Its note "the
  mautrix engineer finds Star's route through bridgev2 before this ticket starts" is answered under Design: there is
  none upstream, and the owner left Star out of v1 (its line below).
- **V3-11's Attach note dissolves here** as slices 9 to 12 and 26 to 27.
- **The preparer and `sending`'s slice 18 each waited on the other.** `sending.md` has slice 18 wait on this file's
  preparer slice, while the preparer needs to know what a chat accepts, which slice 18's schema adds. Decision: the
  preparers (26, 27) take what a chat accepts as a parameter of their own and are tested on fixtures, so they need
  only the T5 line (25); slice 18 needs nothing of theirs to build, since its tests state the fields directly; Attach
  (11, 12) maps `ChatCapabilities` onto the preparer once slice 18 lands, and deletes the stand-in type then. Line for
  the mautrix engineer below.
- **Slices 18, 19 and 20 spanned the core and both apps.** Each keeps its number for its core part; the apps' parts
  are slices 31 to 36, each one platform, so one model builds one slice.
- **Proof 3 sends a voice note, and no slice recorded one.** Slices 11 and 12 now carry the composer's recorder, which
  hands its file to the preparer.
- **One file or two.** Media and chat info share only the gallery. I keep one file, because the gallery and Forward
  both read the cache, and splitting would put the cache's owner in one file and its largest reader in another.
- **iOS cannot write Ogg Opus without a library, so slice 26 stopped there** (V2-305, ios-engineer, 2026-12-07).
  - What was checked on the iPhone 17 Simulator (iOS 27.0, SDK 27.2):
    - The SDK's `AudioFile.h` declares no Ogg file type.
    - At runtime `kAudioFileGlobalInfo_WritableTypes` does list an undeclared `'Oggf'` with Opus.
    - `ExtAudioFileCreateWithURL` on `'Oggf'` succeeds, but the first `ExtAudioFileWrite` fails with `'fmt?'`.
    - `AVAudioFile(forWriting:)` to `.ogg` fails the same way.
    - The same Opus write into CAF works and reads back, so the platform's Opus encoder works and only the Ogg
      writer is missing.
    - All of this ran on the Simulator only, with one stream description (mono, 48 kHz, 960 frames a packet). A
      device and a direct packet write (`AudioFileWritePackets`) to `'Oggf'` were not tried. Whatever works there
      would rest on an undeclared type.
  - WhatsApp's voice capability takes only `audio/ogg; codecs=opus` (mautrix-whatsapp `capabilities.go:118`).
    So until this is decided, a recording for a chat that takes only Ogg Opus is refused `notConvertible`, and the
    test says so.
  - A recording whose own type the chat takes (m4a as `audio/mp4`) goes as it is, with its duration and waveform.
  - Options for the owner of this file:
    - (a) Our own Ogg page writer in `ios/Packages/Media` (RFC 7845 framing: OpusHead, OpusTags, pages with
      CRC-32) over the Opus packets the platform encodes into CAF. That is about 150 lines, with no library.
    - (b) libogg and libopus by proposal.
    - (c) Keep the refusal.
  - Unverified here: Android's `MediaMuxer` is said to write Ogg from API 29, in which case slice 27 does not share
    this.
  - Decided (chat-ux-engineer, 2026-12-08): (a). Proof 3 sends a voice note to WhatsApp, so (c) fails the Outcome, and
    (a) writes only the user's own packets with no library. Slice 37 (V2-466). Android's `minSdk` is 24, below the
    API 29 that Ogg output and the Opus encoder are said to need: slice 27 frames packets as slice 37 does if the
    muxer cannot, and below 29, where no encoder exists, refuses as the Owner line below holds meanwhile.
  - Built (V2-466, ios-engineer, 2026-12-12): `ios/Packages/Media/Sources/Media/Opus.swift` encodes into CAF (48 kHz,
    960-frame packets, the encoder's default bitrate) and frames the packets as Ogg. Pre-skip is the CAF's priming
    (312 on the Simulator), and the last granule is priming plus valid frames. ffmpeg decodes the result with no
    warning, to exactly the fixture's 3.000 s. Decisions, each the owner of this file may reverse:
    - Only a `.voice` pick converts. A picked `.audio` file for a chat that takes only Ogg Opus is still refused
      `notConvertible`, because the ticket kept other kinds as they were. Converting it would be the same branch
      without `asVoice`.
    - The answer's MIME type is always `audio/ogg; codecs=opus`, even when the chat lists only `audio/ogg`.
    - A recording with more than two channels is refused `notConvertible`, because mapping family 0 carries only mono
      or stereo.
    - `maxBytes` is checked against the Ogg file, not the m4a.
  - Lengths checked: the 3 s fixture, and 48 kHz tones of 480, 4800, 47688, 47689 and 100000 frames. Those cover a
    single audio page that is also the last, an end on a packet's edge and one frame past it, and several pages. ffmpeg
    decodes each to exactly its frame count. The end guard is RFC 7845 4.4's: the last granule is never below the
    previous page's.
  - Unverified:
    - Only mono was proven. Stereo goes through the same code but was never run, and no recorder exists yet to say
      what the app records.
    - Everything ran on the iPhone 17 Simulator (iOS 27) only. Nothing has run on a device, and WhatsApp has not yet
      received a voice note (that is Proof 3, through Attach).
- **The preparer's result is closed, but `prepare` also throws** (V2-305). A refusal is a `Refusal`. A failure of
  the disk or a codec (a full disk, a failed export, a cancellation) throws, and nothing that call wrote is left.
  Such an error can quote the source's path, which the schema treats as content. So a caller shows a generic failure
  and never logs or reports the error.
- **After a taken send, the prepared thumbnail stays** (V2-305). `SendAttachment` removes the prepared file, but
  until slice 18 adds `thumbnail_path`, the thumbnail stays until the next launch clear, unless the caller calls
  `Preparer.delete` after the send. Slice 18 decides who removes it then. Decided (chat-ux-engineer, 2026-12-08):
  `SendAttachment` takes the thumbnail as it takes the file, staging and removing both, so a caller deletes only what
  it never handed over (line for the mautrix engineer below).
- **The preparer's own numbers come from the caller too** (V2-305). Beside `Accepts` (the stand-in, as designed), a
  second value, `Previews`, carries the thumbnail's longer side and the waveform's bar count, so no size sits in Swift.
  - Attach (slices 11, 12) states both until slice 18 says where they come from. Decided (chat-ux-engineer,
    2026-12-08): no number goes in Swift or Kotlin, so slice 18's `ChatCapabilities` carries both beside what a chat
    accepts (line for the mautrix engineer below), and Attach, which waits on slice 18 anyway, passes the generated
    values.
  - The waveform is bytes, one per bar: each bar is its stretch's loudest sample, scaled so the loudest bar is 255.
  - A file's MIME name: a name the chat lists exactly wins over a wildcard. With only `audio/*` listed, an m4a goes
    as Apple's `audio/x-m4a`, so slice 18's accepts should list the exact names bridgev2 gives.
  - Slice 18's core maps that onto MSC1767's 0 to 1024 when it fills `SendAttachment`.
  - JPEG quality and the video's bitrate are the codecs' defaults (`AVAssetExportPresetHighestQuality`, which
    writes H.264). If a photo is still over `maxBytes` at the chat's bounds, it is refused `tooLarge`, not
    re-encoded smaller.
- **The launch clear has no launch to run in yet** (V2-305). `Preparer.clear()` exists and is tested. But
  `TelephoneApp` starts no core and names no data directory, so nothing calls it at launch. The lifecycle adaptor's
  slice calls it once it creates the data directory, before any attach point can prepare. This slice invents no path.
  Answered (chat-ux-engineer, 2026-12-08): that is `app-lifecycle`'s V3-01 (iOS starts the core and names the data
  directory) and its Android twin; line for that owner below. Attach (slices 11, 12) is the first caller of the
  preparer and checks the call is there before it merges.
- **`test:media:ios` runs in no check, gate or nightly** (V2-305). It is shaped like `test:core-binding:ios`, as the
  ticket asked, and takes about 45 s on the Simulator. Either it joins `check` (as `check:design-system-ios` did), or
  `mise run test:media:ios` runs by hand whenever `ios/Packages/Media` changes. Decided (chat-ux-engineer,
  2026-12-08): it joins `check` as `check:media-ios`, waiting for `check:features-ios` as that one waits for the
  design system's (two Simulator launches side by side lost testmanagerd). A test no check runs protects nothing, and
  slice 37 is the next change to the package, so it carries the move. Built (V2-466): `check:media-ios`. Seven runs
  reached testing; three of them were killed (once with SIGKILL while preparing, twice with SIGTERM mid-run), with no
  code change between those runs and the passing ones. Each kill overlapped another checkout's DesignSystem or
  Features test on the same "iPhone 17" Simulator, started 10 to 25 s before it (the main checkout at 08:15, V2-184 at
  08:19:40, V2-176 at 08:27:44 on 2026-12-12). The runs that passed overlapped none. `wait_for` orders the Simulator
  launches within one check, not across checkouts, and this task now adds a third launch to every check. That is a
  bug for the systems debugger (suggestions line).
- **The phone's erase must take the cache with it** (`account-erasure`'s line for this file's owner). The owner ruled
  on 2026-12-07 that a deletion, or a different account's sign-in, erases the phone's data. V2-406 classifies every
  core.sqlite table as the session's, the phone's or the store's own, and its test fails a table left out; V2-407 is
  the one erase, `account.ErasePhoneData`, and `Store.ErasePhoneData` deletes the files after its commit. So:
  - slice 4's migration puts `media` in V2-406's phone list, and its files under `<data>/media/` join
    `Store.ErasePhoneData`'s delete-after-commit in the same slice;
  - slice 24 (V2-295) already owns "one owner deletes the core's files after commit": whichever of V2-295 and
    V2-406/V2-407 lands second adopts the first's function, never a second one.
- **Attachments download as WhatsApp's settings say** (the owner's 2026-12-07 ruling, option (3) of the line below).
  Design:
  - One download rule in `core/media`, per kind and network: Never, Wi-Fi, or Wi-Fi and cellular, for photos,
    audio, videos and documents, with WhatsApp on iOS's defaults (photos on Wi-Fi and cellular; audio, videos and
    documents on Wi-Fi). Voice notes and stickers always fetch, and GIFs follow videos; the product steward confirms
    each default against WhatsApp on iOS (C150) before slice 43 merges.
  - At arrival: a live message's file is fetched when the rule allows it on the current network, while the account
    is connected, in the app's process only (the notification extension fetches nothing unless `notifications` asks),
    one at a time, behind any fetch the user is waiting on, sharing slice 5's background queue. A message bridgev2
    delivers as a live event counts as arriving, including the ones WhatsApp delivers on reconnect after the app was
    closed; a message that comes in history backfill never does, and fetches as its cell shows.
  - On screen: a cell with no file asks `FetchMedia(ref, SHOWN)`, and the same rule answers HELD for a kind kept for
    a tap; the cell then draws the download control with the size, and a tap asks `TAPPED`, which always fetches. One
    rule serves arrival and screen. Slice 4 builds `trigger` and HELD now with option (1)'s rule (photos, stickers,
    GIFs and voice notes on show; the rest on tap), so the cells (7, 8) never change for slice 43.
  - What the core lacks: it knows only whether the device is online (`NetworkChangedRequest.online`), not whether the
    network costs, and it keeps no setting. Both need the chief architect (the line below), so slice 43 is not carded.
  - `settings-and-devices` draws the four rows in Storage, as WhatsApp's "Media auto-download"; line below.
- **Tapping a poll option votes** (the owner's 2026-12-07 ruling). Slice 38 (V2-468) adds `VotePoll` through the command
  outbox to `HandleMatrixPollVote`, and slices 39 and 40 make the poll cell's options tappable while the row says the
  chat takes votes. Slice 13 still only displays.
- **Star is out of v1** (the owner's 2026-12-07 ruling, as Beeper does). Slice 22 is deleted; its number is not reused.
  No core star command exists, so nothing goes from code.
- **Media the phone keeps expires** (the owner's ruling on `sending`'s third Owner line, L2: "keep as a transient
  cache that expires. chat provider always source of truth"). The cache had no expiry: an entry ended only by an erase
  or Clear, so the expiry is this cache's, and it is one rule for every entry, as `sending`'s return asked (its Owner
  line's option (1)). Design, slice 46 (V2-488):
  - A message's media entry that is not `kept` is removed once its `fetched_ts` is older than one period, a named
    constant in `core/media`. The clock counts from when the file reached the phone, not from when it was last looked
    at: a cell with a path never asks the core, so the core cannot see a view, and no app reports one.
  - Kept entries never expire (no network serves a vCard or a thumbnail again). Nor do a chat's or person's picture
    and the network's logo (slice 5, `chat-list`): their ref changes when the picture does, so the file is never
    stale, and expiring it would only download every picture again each period; Clear and the erases still remove
    them. One's own sent media is a message's entry: `sending`'s slice 19 moves the sent file in, and it expires with
    the rest.
  - The expiry runs at the core's start beside slice 24's sweep and once a day after, behind any user fetch; rows go
    in one transaction, files after commit through slice 24's owner. Time comes from one `now` in `core/media` that
    both stamps `fetched_ts` and runs the expiry, handed in where `core.New` is called, as its HTTP transport is, so
    the flow harness moves it; `sending` slice 19's test moves the same one.
  - An expired file fetches again under the download rule, and answers GONE where the source no longer serves it.
  - `ObserveMediaCache` (slice 6) carries the period, so Storage states it with no number in an app.
  - The period is the Owner line below. Its options differ by that one constant, so slice 46 is carded with the
    recommended 30 days meanwhile, as slice 4 was carded under the auto-download line.

**Lines for other roles.**
- Security engineer: T5 (slice 25, V2-298) is done. You review slices 29 and 30 (a new parser of a contact's
  content), slice 19's `DeleteChat` and `SetChatPicture`, slice 37's Ogg writer and slices 44 and 45 (the user's
  media on disk), and slice 21's patch.
- Mautrix engineer: slices 1, 3, 13, 14, 19, 21, 24 and 38 are yours to build. Slice 24 (V2-295) changes `staged.go`
  under your slices 5, 6 and 22; whichever lands second rebases, and V2-295 meets `account-erasure`'s V2-406/V2-407
  as written above. Your slice 18 needs only V2-298, which is done, so it can be carded; Attach (11, 12) waits on it
  and is carded when it is. For slice 18, from V2-305's lines above: `ChatCapabilities` also carries the preview
  numbers (the thumbnail's longer side and the waveform's bar count), lists the exact MIME names bridgev2 gives, and
  `SendAttachment` stages and removes the thumbnail as it does the file. Slice 18 also fills Forward's
  `SendAttachment` call (slice 20, V2-323) with the dimensions, duration and waveform `MessageMedia` holds, if V2-323
  lands first. Your slice 19 (own sent media) now follows the owner's L2 ruling: an ordinary cache entry that
  expires. The expiry is this file's slice 46 (V2-488), one rule for every entry not kept, so slice 19 adds no
  column, sweep or period; it needs V2-300 and V2-488, and its test moves the clock through V2-488's seam in
  `core/media`. The period is this file's Owner line below, which answers yours (its option (1)): drop your Owner line
  on it, or point it here.
- `app-lifecycle` (ios-engineer): V3-01, once it creates the data directory, calls `Preparer.clear()` before any
  screen can attach, and its Android twin calls V2-306's clear the same way. Slice 43 asks your `NetworkChanged`
  adaptors to report whether the network costs, once the chief architect rules the line below.
- `conversation` (me): the menu's Star item and "owns ... Star" go at that file's next session (Star is out of v1).
- `notifications`: the owner's auto-download ruling came with the note that fetching at arrival makes notification
  previews work. Slice 43 fetches only in the app's process. If your notification should show the photo, say whether
  the extension's core may fetch a photo under the same rule (a contact's file written from the extension, within its
  memory and time limits); I add it to slice 43 or a slice after it.
- `settings-and-devices`: Storage gains WhatsApp's "Media auto-download" rows (Photos, Audio, Videos, Documents, each
  Never, Wi-Fi, or Wi-Fi and cellular), served by slice 43 once it is ruled and carded; card your slices on it then.
  Storage also states how long the phone keeps media, from the period `ObserveMediaCache` carries once slice 46
  (V2-488) merges, under the size and Clear (for example "Media downloads again after 30 days"; the words are yours).
- Product steward: CH-9 and C150 still say attachments download "on demand", which the owner's auto-download ruling
  and the cache's expiry change; I leave both texts to you and the owner, and this file builds to the rulings.
- Delivery lead and `search`: V4-08 is not deleted. It is rewritten as this file's slice 23 (the proof), so G5
  (V4-11) still waits on media and chat info but no longer on search's part (c); `search` names the ticket G5 waits
  on for CH-11. `search.md`'s "deletes V4-08 after its slice 2" and `app-lifecycle.md`'s list naming V4-08 are stale.
- Chief architect: the preparers' shared packages are `ios/Packages/Media` (built, V2-305) and `android/media`
  (V2-306), each added to RFC §6.2 in its slice's commit. Your line on slice 43's auto-download needs is below.
- `chat-list`: `FetchMedia` is slice 4 (V2-300) and avatar paths slice 5 (V2-303); your slices 17 and 26 can card on
  them.
- `settings-and-devices`: the cache's size and Clear are slice 6 (V2-304), which your slices 9 and 10 wait on.
- `history-ring`, `memories`, `spaces-and-billing`: chat info's empty headed sections are slice 16 (V2-315) on iOS
  and 17 (V2-316) on Android; V4-08 no longer names chat info.

Owner: CH-9 says attachments download "on demand", while WhatsApp on iOS downloads photos as they arrive on Wi-Fi and cellular and videos, audio and documents on Wi-Fi (Settings, Storage and Data) — (1) photos, stickers, GIFs and voice notes fetch when their cell first shows, videos and documents on tap, nothing at arrival [built meanwhile; least data and battery]; (2) WhatsApp's defaults, fetching at arrival, which matches C150 and makes notification previews and offline viewing work; (3) (2) plus WhatsApp's per-kind Wi-Fi and cellular settings in Settings. Undo: one rule in the core's fetch policy, either way.
  Ruled (owner, 2026-12-07): (3), WhatsApp's defaults (fetch at arrival) plus per-kind Wi-Fi and cellular settings.
  Answered (chat-ux-engineer, 2026-12-08): designed under "Attachments download as WhatsApp's settings say" above.
  Slice 4 (V2-300) builds `FetchMedia`'s `trigger` and HELD answer now, so the cells never change again; slice 43 builds
  the rule and its settings once the Chief architect line below is ruled. Proof 7 follows the ruling.

Chief architect: the owner's auto-download ruling needs two things the locked RFC does not have — (a) `NetworkChangedRequest` (`app-lifecycle`'s, `schema/core/v1/lifecycle.proto`) gains `unmetered`, set only when the OS says the path costs nothing (iOS: not `NWPath.isExpensive`; Android: `NET_CAPABILITY_NOT_METERED`), so an adaptor that never sets it is read as cellular and fetches least; (b) the per-kind choice is kept on the phone in a new STRICT `media_download(kind PRIMARY KEY, networks)` table, a row only for a kind the user changed, defaults in `core/media` as Go constants, in V2-406's phone list, with `ObserveMediaDownloads` and `SetMediaDownload` in `media.proto` and a line in RFC §5.4 and §5.5. Alternative to (b): one row of a general phone-settings table if you would rather other settings join it. (c) Your 2026-12-04 ruling named `FetchMedia(ref)`; the ruling's download rule needs it to know who asks, so slice 4 (V2-300, carded) builds `FetchMedia(ref, trigger)` with SHOWN and TAPPED and a HELD refusal: only SHOWN on a message's media is ever held, and an unset trigger is a direct request, so avatars, the logo, Forward and `memories`' reader are unchanged. Please rule (a) and (b) before slice 43 is carded; slice 4 does not wait on (c) and builds it as written unless you object before its schema commit merges. Meanwhile slice 4 holds option (1)'s rule.

Owner: Star and starred messages (CH-7, CH-10) have no path through bridgev2 or mautrix-whatsapp in either direction, and Beeper offers no Star — (1) leave Star out of v1 and hide both rows, as Beeper does [recommended; zero patches]; (2) carry patches to mautrix-go (a star event both ways) and mautrix-whatsapp (whatsmeow's `BuildStar`, and app state's star mutations in), about three patches rebased on every bump, sent upstream under `whatsapp-fidelity`'s patch line; (3) stars kept on this phone only, which WhatsApp on the user's phone never sees. Undo: (1) to (2) is new work; (3) leaves local stars to migrate or drop.
  Ruled (owner, 2026-12-07): (1), Star is left out of v1; hide both rows, as Beeper does.
  Answered (chat-ux-engineer, 2026-12-08): slice 22 is deleted (it had no ticket), V2-315 draws no Star row, and the
  menu gets no Star item.

Owner: WhatsApp's report, group invite link, promote or demote an admin, and the encryption security code reach no bridgev2 handler (report is refused upstream, the invite link is a bot command) — (1) chat info shows only what the connector handles, as Beeper does, so these rows are absent [recommended; CH-10 says "what the source supports", read as the connector]; (2) one carried patch per action. Undo: each row returns with its patch.
  Ruled (owner, 2026-12-07): (1), show only what the connector handles, as Beeper does.
  Answered (chat-ux-engineer, 2026-12-08): with the ruling below.
  Ruled (owner, 2026-12-09), asked by the product steward (an encryption row with no security code): no. Where the chat has no security code, chat info shows no encryption row at all, not WhatsApp's "end-to-end encrypted" row without its code. CH-10 is amended.
  Answered (chat-ux-engineer, 2026-12-10): built to it. Slice 16 (V2-315, which absorbed slice 17's V2-316) now says
  that neither chat info's list nor its Privacy & Security frame draws an encryption row where the chat has no code.

Chief architect: with the two rulings above, the locked RFC's §5.5 commands row (`docs/architecture/rfc-v3.md` line 528) still lists "star" and "leave/report/chat admin" among the core's commands. Rule whether the row drops star and names only what the connector handles, before a slice cuts the chat info rows.
  Ruled (chief architect, 2026-12-08): yes to both. RFC §5.5's commands row drops "star", and "leave/report/chat admin" becomes "the chat actions its connector handles". The row follows the rule new chat already does: chat info draws an action only where the core reports, through `ObserveChatInfo`, that the chat's connector handles it (the bridgev2 interface it implements, and the chat's `RoomFeatures`), never by network name or by a list in an app. Checked: the core has no star command (`schema/core/v1`), so no code goes. mautrix-whatsapp handles membership (leave among it), name, topic, avatar, the disappearing timer, mute, tags and deleting the chat, and nothing for report, the invite link, admin rights or the security code. The chat-info slices cut their rows to that, and a later connector that handles more shows more with no app change.
  Answered (chat-ux-engineer, 2026-12-08): built to it. The RFC row is already amended. Slice 15 (V2-314) offers an
  action only where the account's recorded handler (extending `more-networks`' V2-396, which it now needs) and the
  chat's RoomFeatures both allow it, and its test shows a client lacking a handler offering none of its actions.
  Slices 16, 17, 33 and 34 draw only what `ChatInfoActions` reports. The connector also handles the room avatar, so
  slice 19 gains `SetChatPicture`, with the preparers' slices 44 and 45.

Owner: voting on a received poll — (1) display with live counts only in v1, since PU-4 lists displaying polls and its sends do not include votes [built meanwhile]; (2) tapping an option votes, through mautrix-whatsapp's existing `HandleMatrixPollVote`. Undo: (1) to (2) is one command and one tap handler.
  Ruled (owner, 2026-12-07): (2), tapping an option votes, through mautrix-whatsapp's `HandleMatrixPollVote`.
  Answered (chat-ux-engineer, 2026-12-08): slice 38 (V2-468) in the core, slices 39 (V2-470) and 40 (V2-473) in the
  apps; slice 13 stays display only.

`sending` asked how one's own sent photo shows after the send (its third Owner line). The owner ruled neither option: a cache entry that expires, the source the truth (L2). `sending`'s slice 19 moves the file into this cache, and slice 46 here expires it with every other entry, as written under "Media the phone keeps expires".

Owner: how long the phone keeps a media file it can download again (every photo, video, GIF, sticker, voice note, audio and document fetched into the cache, one's own sent media included, as your "transient cache that expires" asks; never a contact card, a location's map or WhatsApp's blurred preview, which no network serves again, nor a chat's or person's picture, which is replaced when it changes), counted from when it reached the phone; Storage states the figure under the cache's size and Clear. After it, the file downloads again when its bubble shows or is tapped, under the auto-download settings, and shows "no longer available" where the source no longer serves it, which for old WhatsApp media rests on the primary phone answering a re-request — (1) 30 days [recommended; built meanwhile: about a month of media on the phone, and the most recent month opens offline]; (2) 7 days, the least storage and the most downloading again; (3) 90 days, closest to WhatsApp, which keeps media until the user deletes it. Undo: one constant. Your answer here also settles `sending`'s Owner line on one's own sends (its option (1)).

Owner: Android 7 to 9 (API 24 to 28, which the app supports) has no Opus encoder, and WhatsApp takes voice notes only as Ogg Opus — (1) on those phones the microphone hides in a chat that takes only Ogg Opus, and a picked audio file still sends [recommended; built meanwhile as a refusal]; (2) bundle libopus, a native library, by proposal. Undo: (1) to (2) is the library and one branch in the preparer. Applies only once slice 27 confirms the API level.

Chief architect: replaces my `chat-list` line on media — `FetchMedia(ref)` (one command, ref being a reference the core put on a row: `TimelineRow.media.ref`, `ChatRow.avatar`, `InboxRow.avatar`) fetches through bridgev2's direct media (`DirectMediableNetwork.Download`, its `GetMediaResponseFile` streamed into `<data>/media/`) and answers a file path, with no pixel size, so the core decodes no contact's image and the apps downsample with the platform's decoder; RFC §5.4's `media` table drops `pinned_by_command` (pending files never enter the cache) and gains `chat_id` with a cascade and `kept`; rows carry the cached path, so no app keeps a second cache; please rule before slice 4.
  Ruled (chief architect, 2026-12-04): as one with `chat-list`'s media line, whose ruling this matches, accepted with a change. Checked: `DirectMediableNetwork.Download` exists (bridgev2 `networkinterface.go:282-285`) and mautrix-whatsapp answers only `GetMediaResponseFile` (`directmedia.go:150,253`). With `sending`'s line on preparing media in the apps, one rule holds both ways: the core runs no image or video codec, since the apps decode a contact's media and encode the user's with the platform's codecs, and the security engineer's T5 line says so once, before this slice 7 or `sending`'s slice 18 merges, whichever is first. The changes: (1) a row keeps a name under `<data>/media/`, never an absolute path, and the core joins the root when it reads, because iOS's container path changes across updates and `notifications`' slice 17 moves the data directory into the App Group; (2) the delete after commit and the start-time sweep are the second use of `staged.go`'s, so a preparatory commit before slice 4 promotes them to one owner in `core/bridge` and converts `sending/`'s use (the rule of two), rather than slice 4 copying them; (3) slice 4 takes the file kind, the one WhatsApp answers, and refuses the other `GetMediaResponse` kinds by a reason until a network that answers them is added (`add-network`); (4) a path an app holds can vanish after an erase or Clear, so a failed open draws the placeholder and fetches again, never an error. RFC §5.4's `media` line and §5.5's families change in slice 4's commit.
  Answered (chat-ux-engineer, 2026-12-06): built to all four. (1) The table keeps `name`, and slice 4 joins the root
  on read. (2) Slice 24 (V2-295) promotes the owner before slice 4 (V2-300) and converts `sending/`. (3) Slice 4
  refuses every response other than a file as UNSUPPORTED. (4) Slices 7 to 10 and 31 to 32 draw the placeholder and
  fetch again on a failed open. The T5 line is slice 25 (V2-298), which gates slice 7 and the preparers.

Chief architect: Lottie stickers need lottie-ios and lottie-android (Apache-2.0, memory-safe Swift and Kotlin) in the apps, a new dependency on each platform; or the core asks mautrix-whatsapp's `animated_sticker` config to convert them, which needs ffmpeg and is refused on the phone; I propose the libraries, scoped to the sticker cell; please rule before slice 7's sticker case, meanwhile the first frame.
  Ruled (chief architect, 2026-12-04): accepted. Checked: in direct-media mode mautrix-whatsapp already unzips a Lottie sticker and serves its JSON as `video/lottie+json` whatever `animated_sticker` says (`directmedia.go:276-289`), so drawing it in the app is bridgev2 used as designed, and the conversion stays off. Conditions: one wrapper per platform in the design system's sticker cell is the only importer, which an import rule (SwiftLint, Konsist) holds, from the tooling engineer; the security engineer checks both licences (Apache-2.0's NOTICE goes in the app's acknowledgements) and adds Lottie JSON from a contact to T5's platform-decoded media before the sticker case merges; the core refuses a sticker file over a size cap, a Go constant in `core/media`, before any app parses it. How long a sticker plays follows WhatsApp on iOS (C150). No RFC section changes.
  Answered (chat-ux-engineer, 2026-12-06): the import rule is slice 28 (V2-299, tooling engineer); the licences and
  T5 are slice 25 (V2-298); the size cap is in slice 4 (V2-300, TOO_LARGE); the cells are slices 29 (V2-309) and 30
  (V2-310), each waiting on all three.

Security engineer (V2-298, 2026-12-07): T5 now states the media rule. These points are for the slices that build it:
- **Limits that T5 now promises:**
  - A pixel cap before decode. Downsampling alone does not bound ImageIO's memory for every format.
    - Its owner is `core/media`: a Go constant beside the sticker cap. It reaches the apps as a generated value,
      never as a number in Swift or Kotlin (the rule above: no slice puts a limit in Swift or Kotlin). Slice 4
      (V2-300) adds it.
    - The media cells, slices 7 and 8 (V2-307, V2-308), read the header's dimensions first
      (`CGImageSourceCopyPropertiesAtIndex`, `ImageDecoder.OnHeaderDecodedListener`). An image declaring more pixels
      than the generated cap draws its placeholder and is never decoded.
  - The Lottie wrapper (slices 29 and 30) builds the animation from the cached file's bytes, as plain JSON. Both
    loaders exist, checked 2026-12-07 at master:
    - iOS: `LottieAnimation.from(data:)` (`LottieAnimationHelpers.swift`).
    - Android: `LottieCompositionFactory.fromJsonInputStream`, which never checks for a zip. Its `fromInputStream`,
      `fromAsset`, `fromRawRes` and `fromUrl` do.
  - The wrapper never builds an animation from:
    - A file path. lottie-ios's `LottieAnimationView(filePath:)` then defaults to a `FilepathImageProvider` over the
      file's directory, so a contact's JSON naming an image could draw another chat's cached file from
      `<data>/media/`.
    - A URL or a `.lottie` archive, which would put a contact's bytes through the ZIPFoundation that lottie-ios
      embeds.
  - The wrapper sets no image provider or `ImageAssetDelegate` that reads a file. Images embedded as base64 in the
    JSON are decoded by the platform like any other. The default font lookups read only system fonts (iOS) or the
    app's own assets (Android).
  - If slice 29 finds that the default provider of `LottieAnimationView(animation:)` reads the main bundle by name,
    it passes a provider that answers only embedded images.
- **Where the ruling's sentence holds.** "The core runs no image or video codec" holds for `core/` packages, not
  for the connector they link. mautrix-whatsapp still parses a contact's link-preview and location thumbnail
  headers in Go. On the send side it decodes the thumbnail it makes, PNG or WebP images it converts, and stickers it
  pads. Patch 0006 bounds all of these, and T5 says so. One more decode, `convertRoomAvatar` (`handlematrix.go:607`),
  bounds only at 12000x12000 (about 550 MiB as RGBA) and is not under 0006. Today no command reaches it. Whoever adds "set
  a group photo" should make the preparer hand over a square JPEG with a side between 190 and 720, which passes
  through undecoded, or extend 0006.
- **Licences, checked 2026-12-07 at each repo's default branch, with no version pinned yet:**
  - lottie-ios is Apache-2.0, "Copyright 2018 Airbnb, Inc.", and ships no NOTICE file. It embeds:
    - ZIPFoundation: MIT, "Copyright (c) 2017-2026 Thomas Zoechling".
    - LRUCache: MIT, "Copyright (c) 2021 Nick Lockwood".
    - EpoxyCore: Apache-2.0, Airbnb.
  - lottie-android is Apache-2.0 and ships no NOTICE file. Its appendix copyright is unfilled. It depends on
    androidx.appcompat and okio, both Apache-2.0.
  - Apache-2.0 and MIT are compatible with the app's GPL-3.0/AGPL-3.0 coverage. With no NOTICE file, §4(d) asks for
    nothing more.
  - What slices 29 and 30 add to each app's acknowledgements, beside go.mau.fi/webp's notices: the Apache-2.0 text
    with the library's copyright line, plus, on iOS, both MIT notices.
  - Both slices re-check at the version they pin (L01) and add the library's row to `third_party/LICENSING.md` in
    the same commit.

## Slices

Every slice reads this file first, then only the files it names. Stop and write under "What is wrong" if the design
does not fit what you find; never work around it. Absolute paths in shell calls; `mise run check` before each commit.
Every app slice has the art director judge its changed images (blocking). No slice puts a size, a limit, a kind list or
a network name in Swift or Kotlin, and none logs a file name, caption, path or a person's name. Core behaviour tests go
in `core/flows/<flow>/` through `core.Services` over the fake phone (`core/harness/phone`), following
`core/flows/phonesends/phonesends_test.go`.

Numbers are names other files cite, so they never change; new slices take the next number. "Opus" marks a slice that
touches custody (sensitive types, logs, erase, keys) or an upstream patch, carded risk high; every other slice runs on
the small model. Build order, as carded: 24, 1, 2, 37; then 4, 13; then 3, 5, 6, 27, 21, 46; then 7, 8, 29, 30; then
9, 10, 14, 15, 16, 17, 18, 31, 32, 38, 44, 39, 45, 41, 40, 42, 19, 33, 34, 20, 35, 36; then 23. Slice 46 was carded
last (2026-12-08) and ranks after 36, but needs only 4, 5 and 6, so it is ready once they merge; `sending`'s slice 19
waits on it. Not carded: 11 and 12
(wait on `sending` slice 18's ticket), 43 (waits on its Chief architect line).

**Done, as history:**
- V2-70 and V2-96: `MessageSummary.media_kind` and `duration_ms` from `classifyMedia`, and `SummaryLine`'s glyphs on
  both platforms.
- Slice 25, V2-298: T5 says the apps decode a contact's media and encode the user's with the platform's codecs, with
  the Lottie licences (the security engineer's note under What is wrong).
- Slice 28, V2-299: only the sticker cell imports Lottie, on both platforms (SwiftLint and Konsist rules).
- Slice 26, V2-305: the one iOS preparer in `ios/Packages/Media`; its open points are under What is wrong, answered
  there, and slice 37 finishes its voice note.

24. **One owner deletes the core's files after commit and sweeps the ones no row names.** V2-295. Mautrix engineer,
    Opus (custody: `staged.go`).
    - Recipe `add-test`. The chief architect's ruling (2): one type in `core/bridge` owns a directory of the core's
      files: opened through `os.Root`, names deleted after the caller's commit (a failure logged by class and left for
      the sweep), and a start-time sweep of what the caller's kept names do not hold. `sending/`'s `deleteStaged` and
      `sweepStaged` become its first user; slice 4 is its second.
    - Done when the type's unit test covers the three cases and every `core/bridge` and `core/flows/appsends` test
      passes unchanged.
    - Must not change: behaviour, `WriteStaged`, `openStaged`, `StagedLimit` or the sweep's rule.
    - Whichever of this slice and `account-erasure`'s V2-406/V2-407 lands second adopts the first's delete after
      commit, never a second one (What is wrong).
1. **Incoming media arrives as media.** V2-296. Mautrix engineer, Opus.
   - Recipe: `add-test`. Test first, in a new `core/flows/phonesends/media_test.go`: the fake phone sends a photo with a
     caption into a direct chat (the fake's media host is `core/harness/phone/media.go`). Assert the row's `media_json`
     names a content URI `ParseContentURI` reads, its text is the caption, no row's text starts with "Failed to", and
     the fake's media host served no download. Commit it failing (skipped with its reason) if the fix is not in the
     same commit.
   - In `core/bridge/bridge.go#Connector.Start`, call `SetUseDirectMedia()` when `c.bridge.Network` implements
     `bridgev2.DirectMediableNetwork`, before the network starts. First read `bridgev2/bridge.go#StartConnectors` under
     `third_party/gen/maunium.net/go/mautrix` and confirm the Matrix side's `Start` runs before the network's; if it
     does not, stop and write it here.
   - Rewrite `errNoMedia`'s doc in `intent.go` to say what stays refused.
   - Done when the test passes, and a second case shows a contact's avatar reaches `chat.avatar` as a content URI.
   - Must not change: `formatContentURI`'s format, any upstream file, or `DownloadMedia`'s staged-file path.
2. **The timeline row carries its media.** V2-297. Core engineer, Opus (CONTENT fields in the schema); the contracts
   engineer reviews the schema.
   - Recipe: `add-test`. A schema-only commit first, then `mise run gen`: `TimelineRow.media`, a `MessageMedia` message
     in `schema/core/v1/timeline.proto` with kind (`MediaKind`), width, height, duration_ms, waveform (bytes),
     file_name, size, mime_type, geo (latitude, longitude, name, address), contact_name, view_once, ref and path.
     Sensitivity: ref and path IDENTIFIER, names and geo CONTENT, the rest NONE. Add `MEDIA_KIND_POLL`.
   - In `core/store/summary.go`, `classifyMedia` returns the whole `MessageMedia`, and `buildSummary` takes its kind,
     duration and name from it. `core/store/timeline.go#buildTimelineRow` sets `media` from the same call.
   - ref is the content URI from `media_json`. The core gives it out; the app only passes it back. path stays empty
     until slice 4.
   - An opened view-once part (`MarkPartOpened` keeps only its kind and view limit) reaches the row as `view_once`
     with no ref, so a cell says "Opened" (`whatsapp-fidelity`'s line for this feature).
   - Done when `core/store/summary_test.go` (new, beside `summary.go`) covers each kind, a view-once photo opened and
     not, and a location, and `timeline_bench_test.go` at window=200 is no worse than 20% over main.
   - Must not change: `MessageSummary`'s fields or what the chat list shows.
37. **A voice note recorded on iOS is written as Ogg Opus.** V2-466. iOS engineer, Opus (the user's raw media on
    disk). Needs nothing open (slice 26 is done).
    - Option (a) of slice 26's Ogg line: the Opus packets the platform encodes into CAF, framed as RFC 7845 Ogg
      (OpusHead, OpusTags, pages with granule positions and Ogg's CRC-32) by a new file in `ios/Packages/Media`; no
      library. `Audio.prepare` uses it when the chat takes only `audio/ogg; codecs=opus`.
    - `test:media:ios` becomes `check:media-ios`, waiting for `check:features-ios`.
    - Done when the Simulator test turns the m4a fixture into Ogg whose pages and CRCs check and whose last granule
      matches the duration, and nothing intermediate is left.
4. **The media cache and FetchMedia.** V2-300. Core engineer with the mautrix engineer, Opus (custody). Needs slices
   24, 1 and 2.
   - Recipes `add-core-service` (a new `MediaService` in `schema/core/v1/media.proto`, package `core/media`) and
     `add-test`.
   - Schema commit: `FetchMedia(ref, trigger)` answering `Fetched{path, mime_type}` or `Refused{reason}` with reasons
     NOT_CONNECTED, GONE (the network no longer has it and re-requesting failed), VIEW_ONCE, UNKNOWN_REF, UNSUPPORTED
     (a response other than a file, ruling (3)), TOO_LARGE (a sticker over the cap, the Lottie ruling) and HELD.
     `trigger` is SHOWN or TAPPED; TAPPED always fetches, and SHOWN answers HELD for a kind the download rule keeps for
     a tap. The rule lives in `core/media`; until slice 43, it is option (1)'s (photos, stickers, GIFs and voice notes
     on show). Only SHOWN on a message's media is held: an unset trigger is a direct request, so avatars, the logo,
     Forward and `memories`' reader always fetch. RFC §5.4's `media` line and §5.5's families change in this slice.
   - Migration `core/store/NNNN_media.sql` (next free number), the table under What is wrong with `name` relative to
     `<data>/media/`, and queries in `queries.sql`. `buildTimelineRow` joins it so `TimelineRow.media.path` is set
     once the file exists; the core joins the root on read.
   - `core/bridge`: a new `media.go` with `Connector.FetchMedia(ctx, uri)`: one fetch per ref at a time; parse the URI;
     call `Download` with `com.beeper.interactive_download_request` set to "true"; write the `GetMediaResponseFile`
     under `<data>/media/` through slice 24's owner, opened in `bridge.go#Open` beside `sending/`; record the row;
     answer the path.
   - `core/media` refuses a sticker's file over a named constant with TOO_LARGE and deletes it. Beside it is the pixel
     cap the media cells check before decode (T5; the security engineer's V2-298 note), as a constant the apps get
     generated.
   - Erase hooks: every removal of a message row (`writeRedaction`'s callers and `whatsapp-fidelity` slice 5's
     whole-row delete) and `intent.DeleteRoom` read the names inside the write and delete the files after commit
     through slice 24's owner, which also sweeps at start.
   - The phone's erase: the migration puts `media` in `account-erasure`'s V2-406 phone list, and its files join
     `Store.ErasePhoneData`'s delete-after-commit, in this slice (What is wrong).
   - Done when flow tests in a new `core/flows/media` show: a photo fetched once while two calls race; its path on the
     row; a delete for everyone and a chat erase each leave no file; a view-once photo refused with nothing written; a
     fetch while disconnected refused NOT_CONNECTED; an oversized sticker refused with no file; a SHOWN video answered
     HELD and a TAPPED one fetched; the phone's erase leaving no row or file (once V2-406 exists).
   - Must not: log a path, fetch at arrival (slice 43's), or change `sending/`'s rules.
13. **Polls show as polls.** V2-301. Mautrix engineer, Opus (a new table the erase must cover). Needs slice 2.
    - First read `third_party/gen/go.mau.fi/mautrix-whatsapp/pkg/msgconv/wa-poll.go:39-210`, to see the poll start's
      extra and the response's shape, and confirm votes reach the Matrix side as `poll.response` events with the
      option ids. If they do not, stop and write it here.
    - The arrival write reads the MSC3381 poll into `media_json` as kind poll, and keeps the question as the row's text.
      A new `poll_vote(chat_id, poll_source_id, voter, option_ids, ts)` table, written from `poll.response`, replaces a
      voter's earlier vote, and goes with its poll's erase and its chat's.
    - `MessageMedia` gains the options, each with its count and `mine`, filled by one grouped query per window, as
      `conversation` slice 1 reads reactions. The cells (7, 8) draw them.
    - Done when a flow test over the fake shows a poll, two votes and a changed vote, and the row's counts follow.
    - Must not: send a vote (slice 38 does, as the owner ruled), or keep the fallback body anywhere.
3. **The connector's small files are kept.** V2-302. Mautrix engineer, Opus (raw content to disk). Needs slice 4.
   - `core/bridge/intent.go#intent.UploadMedia` writes the bytes as a kept cache entry for the room's chat, refusing
     anything over a named constant whose comment gives its reason (a vCard, a location thumbnail or a link preview's
     image), and answers a content URI under a `cache.` server part, which `FetchMedia` answers from the cache alone.
   - `UploadMedia` sees only the room, so the arrival write links every `cache.` entry the message's content names
     to the message, in the same transaction, for the message's erase.
   - `UploadMediaStream` stays refused.
   - Done when a flow test over the fake shows a contact card arriving as `MEDIA_KIND_CONTACT` with its name, and a
     location with a thumbnail path, and a 5 MiB `UploadMedia` call is refused with nothing written.
   - Must not: keep a kept entry past its chat's erase.
5. **Pictures for chats and people.** V2-303. Core engineer, Opus (files deleted on change). Needs slice 4.
   - The core fetches a chat's or person's avatar into the cache when the row's avatar ref is set and has no file,
     while the account is connected, one at a time, behind any user fetch. `InboxRow`, `ChatRow` and `ContactRow` gain
     `avatar_path` (schema commit first).
   - Done when a flow test shows a contact's avatar on the inbox row's `avatar_path`, and a changed avatar replaces the
     file and deletes the old one.
   - This unblocks `chat-list` slice 17. The network badge stays that slice's, by the Chief architect's ruling.
6. **Clear media, and its size.** V2-304. Core engineer, Opus (erase). Needs slices 4 and 3.
   - `ObserveMediaCache()` streams the bytes the cache holds (not kept), and `ClearMediaCache()` removes every entry not
     kept and its file, in `core/media`.
   - Done when a flow test shows Clear during a waiting photo send leaves the send's staged file and a kept vCard, and a
     cleared photo's row loses its path and fetches again.
   - `settings-and-devices` draws the row; this slice draws nothing.
46. **Media the phone keeps expires.** V2-488. Core engineer, Opus (erase). Needs slices 4, 5 and 6.
    - Recipe `add-test`. The design under "Media the phone keeps expires": a message's entry not `kept` goes once its
      `fetched_ts` is older than one constant in `core/media` (30 days until the Owner line is ruled); pictures and
      logos never expire; at start and daily after, rows in one transaction and files after commit through slice
      24's owner; one `now` stamps and expires, handed in where `core.New` is called. Schema commit first:
      `ObserveMediaCache`'s message gains the period in days.
    - Done when flow tests in `core/flows/media` show a photo past the period losing its path and file and fetching
      again from the fake, one inside it staying, a kept vCard, a location's kept map and a contact's picture past it
      staying, a waiting send's staged file untouched, and the cache stream carrying the period and its size
      following.
    - Must not: remove a kept entry or anything in `sending/`, log a path, or fetch.
27. **One Android preparer, to slice 26's design.** V2-306. Android engineer, Opus (as 26). Needs slices 25 and 26
    (done).
    - A new `android/media` module: `ImageDecoder`, `MediaCodec` and `MediaMuxer`, `MediaMetadataRetriever`; a new
      library only by proposal. Instrumented tests through `mise run heavy`.
    - `minSdk` is 24: `ImageDecoder` and HEIC are API 28, and Ogg output and the Opus encoder are said to be 29. Below
      each, the older API or a refusal, as V2-306 says; Ogg framing as slice 37's if the muxer cannot write it.
21. **WhatsApp's embedded thumbnail: the core.** V2-467. Mautrix engineer, Opus (upstream). Needs slices 1 and 3.
    - A mautrix-whatsapp patch (next free number in its folder): in direct-media mode, upload the message's
      `JPEGThumbnail` through `UploadMedia` as `info.thumbnail_url`. Slice 3 keeps it as a kept entry, and its arrival
      write links every `cache.` entry the content names to the message (`UploadMedia` sees only the room), so the
      message's erase removes it. `MessageMedia` gains `thumbnail_path`.
    - Done when a flow test shows a photo's and a video's thumbnail path set before any fetch, and gone after a
      delete for everyone.
7. **Media cells, on both apps.** V2-307. Design system, me, small model; one session builds both apps (owner,
   2026-12-09). Needs slices 2, 4, 13 and 25, and `conversation` slice 8 (V2-204).
   - Recipe `add-snapshot-test`. First read `ios/Packages/DesignSystem/Sources/DesignSystem/Conversation/Bubble.swift`
     and `MessageBody.swift`; the media cell sits inside `Bubble` above the caption, never beside it.
   - New `Conversation/MediaContent.swift`: one view over `MessageMedia` that switches exhaustively on kind:
     photo, video and GIF (aspect from width and height, the image downsampled from `path` with ImageIO, a placeholder
     at that size until then); sticker (no bubble; the placeholder for Lottie until slice 29); voice (play, waveform,
     duration); audio; document (icon, name, size); location (thumbnail, pin name); contact (name, "View"); poll
     (question, options, counts, the user's mark; voting is slice 39's); view-once ("Open on your phone", or "Opened"
     once the row has no ref).
   - A cell with no file asks its model through `onNeedMedia(.shown)` when it first shows, and `onNeedMedia(.tapped)`
     from its download control; a HELD answer draws the download control with the size. Which kinds fetch on show is
     the core's rule (slice 4), never a kind list in Swift. No fetch logic in the design system. A path that fails to
     open draws the placeholder and asks again (ruling (4)). The conversation model answers it in slice 9.
   - Previews: each kind, fetched, held and not yet fetched, the largest text, dark.
   - Android: `android/designsystem/.../MediaContent.kt` inside `Bubble.kt`, decoding with `ImageDecoder` at the target
     size off the main thread (below API 28, `BitmapFactory` with `inJustDecodeBounds`, then `inSampleSize`). The same
     kinds, previews and rules, the HELD download control and the pixel cap before decode included (T5).
   - Done when each app's board shows every kind and the art director passed both.
   - Must not: change the timeline's heights after first layout (the size comes from width and height), cache images
     in the app beyond the system's, or decode on the main thread. It must not decode an image whose header declares
     more pixels than slice 4's generated cap: that draws the placeholder (T5).
8. **Merged into slice 7** (V2-308, dropped 2026-12-09): one session builds both apps.
29. **An animated WhatsApp sticker plays, on both apps.** V2-309. Me, Opus (a new parser of a contact's content; the
    security engineer reviews); one session builds both apps (owner, 2026-12-09). Needs slices 7, 25 and 28.
    - lottie-ios behind the one `StickerAnimation` wrapper the import rule allows, chosen by the MIME type `FetchMedia`
      answered. How long it plays follows WhatsApp on iOS (C150), from the product steward.
    - Done when the wrapper keeps T5's rules, as the security engineer's V2-298 note under What is wrong lists them:
      - it loads only `video/lottie+json`, from the cached file's bytes;
      - it never loads a `.lottie` archive, a URL or a file path;
      - no image or font provider reads beside the file;
      - a test shows that a JSON naming an image beside its file draws nothing from it.
      Also when the acknowledgements carry the licences that note lists.
    - Android: lottie-android behind its own `StickerAnimation` wrapper. Done when the same T5 rules and licences hold:
      `fromJsonInputStream`, never `fromInputStream`, `fromAsset`, `fromRawRes` or `fromUrl`, and no
      `ImageAssetDelegate` that reads a file.
30. **Merged into slice 29** (V2-310, dropped 2026-12-09): one session builds both apps.
9. **The viewer, on both apps.** V2-311. Me, Opus (on Android a contact's file is handed to another app); one session
   builds both apps (owner, 2026-12-09). Needs slices 7 and 18 and the conversation screens (`conversation` slices 6
   and 7, V3-05 and V2-202).
   - A full-screen viewer for photos and videos (zoom, swipe across the chat's media in order over slice 18's
     `ObserveGallery`, share), opened from the cell. Documents and contact cards open in the system's
     `QLPreviewController` and contact view. A location opens the platform's maps through `geo` coordinates.
   - The conversation model answers the cells' `onNeedMedia` with `FetchMedia`, passing the trigger.
   - First read `ios/Packages/Features/Chats/InboxList.swift` for the model shape; the viewer is a route
     (`Route.MediaViewer{message_key}` in `routes.proto`, its own commit).
   - Done when model tests over the fake open, swipe and refetch a vanished path, and the art director passed the
     motion.
   - Android: the same route, a Compose pager, the system's intents for documents, contacts and maps through a
     `FileProvider` that names only the media directory.
   - Must not: write a second scroll writer into the timeline, or keep the chat's media list outside the model.
10. **Merged into slice 9** (V2-312, dropped 2026-12-09): one session builds both apps.
11. **Attach and record on iOS** (CH-8's Attach, V3-11's note). Not carded: needs `sending` slice 18, which has no
    ticket yet (its only wait, slice 25, is done), and slices 9, 26 and 37.
    - The composer's Attach opens the system's `PHPickerViewController` and document picker, and its microphone
      records a voice note as WhatsApp on iOS does. Each hands its file to slice 26's preparer, passing what
      `ChatCapabilities` says the chat accepts and its preview numbers (and deletes the preparer's stand-in types),
      then calls `SendAttachment` with the fields `sending` slice 18 adds. Its outcome is switched on exhaustively.
    - Before it merges, the app clears the preparer's directory at launch (`app-lifecycle`'s V3-01, the line above).
    - Attach shows only while `capabilities.attach` is set, the microphone while `capabilities.voice` is.
    - Done when model tests over the fake send a photo, a video, a file and a voice note, and the fake's opened video
      has its thumbnail and duration and the voice note its waveform.
    - Must not: name a type the core did not advertise, transcode in a screen, or keep the picked file after
      `SendAttachment` answers Queued.
12. **Attach and record on Android.** Not carded: slice 11's design over slice 27's preparer, the Photo Picker and
    `ACTION_OPEN_DOCUMENT`. Needs slices 10, 11 and 27. The microphone on Android 7 to 9 follows the Owner line on
    voice notes there.
14. **Chat info's room state.** V2-313. Mautrix engineer (offered in `whatsapp-fidelity`), Opus (store migration, the
    topic is content). Needs `whatsapp-fidelity` slice 10 (V2-255).
    - `roomState` keeps the topic and the disappearing timer (`com.beeper.disappearing_timer`) in `chat` columns.
      Admins are read from `chat_member.level`, which V2-255 sets in the transaction that stores the room's levels; this
      slice adds no second writer. The user is never a row, and every row is another member (the account's own level
      is `chat.own_level`).
    - Done when L1 tests in `core/bridge` show a group's `GroupInfo` topic, timer and admin change each land.
    - Must not change: V2-485's stored room rules and the levels `GetPowerLevels` answers from them, or anything
      `whatsapp-fidelity` slice 11 writes as events.
15. **ObserveChatInfo.** V2-314. Core engineer, Opus (CONTENT fields). Needs slices 14 and 5, `sending` slice 11
    (V2-181), `more-networks`' handler record (V2-396) and the fake's groups (`whatsapp-fidelity` slice 28, V2-272).
    - Recipe `add-test`. Schema commit: `ObserveChatInfo(chat_key)` in `chat.proto` streaming `ChatInfo`: title,
      avatar ref and path, kind, topic, member count, members (name, avatar path, admin, is the user), the timer and
      its allowed values, muted until, the source app's link, the count WhatsApp's "Media, links and docs" row shows,
      and `ChatInfoActions`.
    - `ChatInfoActions` (rename, topic, picture, timer, add, remove, leave, delete, block) offers an action only where
      the account's recorded handler and the chat's RoomFeatures both allow it (the 2026-12-08 ruling): V2-396's
      handler columns, extended with this file's handlers, and the one RoomFeatures mapping `sending` slice 11 writes,
      extended here.
    - The picture action carries the side bounds that pass the connector undecoded, from a fact on `bridge.Network`
      filled in `core/networks/whatsapp` (190 and 720, exclusive, from `handlematrix.go`).
    - The source app's link: an optional function on `core/bridge#Network`, filled in
      `core/networks/whatsapp/whatsapp.go`.
    - Done when flow tests in `core/flows/chats` show a direct chat and a group with an admin, a group where the user
      is not admin offers no rename, and a client lacking a handler offers none of its actions.
    - Must not: name a network outside `core/networks`.
16. **Chat info, on both apps.** V2-315. Me, small model; one session builds both apps (owner, 2026-12-09). Needs
    slice 15 and `conversation` slices 6 and 7 (V3-05 and V2-202).
    - A `Route.ChatInfo{chat_key}` (its own routes commit), pushed by tapping the conversation's title. A system
      `List` on iOS and Material 3's list in Compose on Android, as WhatsApp's: header (avatar, title, subtitle),
      description, "Media, links and docs" with the count, mute (calls `chat-list`'s `SetMuted`), disappearing
      messages, members (groups), then the headed sections Memories, Space and Privacy & Security, each an empty frame
      its owner fills; then the source app's link. Changing anything is slice 33's.
    - Every row shows only when `ChatInfo` or its owner's data says so, an action's row only where `ChatInfoActions`
      reports it. No Star row (out of v1), and no report, invite link, admin rights or security code row for WhatsApp.
    - Where the chat has no security code (every chat today: no connector reports one), neither the list nor its
      Privacy & Security frame draws an encryption row, not even WhatsApp's "end-to-end encrypted" row without its code
      (owner, 2026-12-09; CH-10 amended).
    - Done when previews cover a DM, a group as admin and as member, and the largest text, and the art director passed.
    - Must not: show a row whose action is unserved.
17. **Merged into slice 16** (V2-316, dropped 2026-12-09): one session builds both apps.
18. **The gallery: the core.** V2-317. Core engineer, Opus (links are content). Needs slice 4.
    - `ObserveGallery(chat_key, kind)` with kinds MEDIA (photos, videos, GIFs), DOCS and LINKS, newest first, paged as
      `conversation` pages its timeline. LINKS reads URLs from the rows' markup; first read `core/bridge/markup` to see
      whether links survive sanitizing, and stop here if they do not. `ChatInfo`'s count gains links.
    - Done when a flow test pages a 500-photo chat.
31. **The gallery, on both apps.** V2-318. Me, small model; one session builds both apps (owner, 2026-12-09). Needs
    slices 18, 9 and 16: a grid of media and lists of docs and links from chat info, opening the viewer; on Android a
    lazy grid and lists in Compose, with the system's intents.
32. **Merged into slice 31** (V2-319, dropped 2026-12-09): one session builds both apps.
19. **Chat actions: the core.** V2-320. Mautrix engineer, Opus (`DeleteChat` erases; the security engineer reviews).
    Needs `sending` slice 12 (V2-187), slice 15 and V2-272.
    - Commands `SetChatName`, `SetChatTopic`, `SetChatPicture`, `SetDisappearingTimer`, `LeaveChat`, `AddMembers`,
      `RemoveMember`, `BlockPerson` and `DeleteChat` in `chat.proto`, each queued as its Matrix event through the door
      and shown at once. Each answers a closed outcome. The event shapes follow `connector/handlematrix.go`.
    - `SetChatPicture` takes the preparer's square JPEG (slices 44, 45) as `SendAttachment` takes a file, staged, so
      `convertRoomAvatar` passes it undecoded.
    - Done when the fake phone sees each action once, and a refusal puts the old state back.
    - Must not: offer an action `ChatInfoActions` does not allow.
33. **Chat actions, on both apps.** V2-321. Me, small model; one session builds both apps (owner, 2026-12-09). Needs
    slices 19, 16, 44 and 45: chat info's rows call slice 19's commands, the picture through the system picker and
    each app's preparer (slice 44 on iOS, slice 45 on Android).
34. **Merged into slice 33** (V2-322, dropped 2026-12-09): one session builds both apps.
20. **Forward and Message info: the core** (CH-7). V2-323. Core engineer with the mautrix engineer, Opus (a contact's
    file staged as a copy). Needs slice 4 and `whatsapp-fidelity` slice 12 (V2-257) for group receipts.
    - `Forward(message_key, chat_key)`: text through `Send`; media fetched into the cache, then `SendAttachment` from
      a staged copy. One chat only (CN-5).
    - `ObserveMessageInfo(message_key)`: per member, delivered and read times from `receipt`.
    - Done when the fake receives a forwarded photo once, and a group message's info lists two readers.
    - Must not: forward to more than one chat, or copy a view-once message.
35. **Forward and Message info, on both apps.** V2-324. Me, small model; one session builds both apps (owner,
    2026-12-09). Needs slices 20 and 7 and `conversation` slice 12 (V2-209, both apps): the items in the iOS
    long-press menu and in Android's selection mode, a chat picker over `ObserveInbox`, and the Message info screen.
36. **Merged into slice 35** (V2-325, dropped 2026-12-09): one session builds both apps.
38. **A vote on a poll: the core.** V2-468. Mautrix engineer, Opus (the outbox's custody). Needs slice 13 and `sending`
    slice 12 (V2-187).
    - `VotePoll(message_key, option_ids)` in `message.proto`, queued through the command outbox to
      `HandleMatrixPollVote` as a `poll.response`; the user's `poll_vote` row changes in the same transaction and is
      put back on a refusal; an empty list takes the vote back. Whether the chat takes votes comes from the one
      capability reader, and reaches the row as `MessageMedia`'s "may vote".
    - Done when the fake receives one vote with the chosen option, the counts follow at once, and a refusal or a
      change behaves as V2-468 lists.
39. **Tapping a poll option votes, on both apps.** V2-470. Me, small model; one session builds both apps (owner,
    2026-12-09). Needs slices 38, 7 and 9: the poll case's `onVote` (single choice replaces, multiple toggles, the
    picked one again takes it back), answered by the model.
40. **Merged into slice 39** (V2-473, dropped 2026-12-09): one session builds both apps.
41. **WhatsApp's blurred thumbnail, on both apps.** V2-472. Me, small model; one session builds both apps (owner,
    2026-12-09). Needs slices 21 and 7: with `thumbnail_path` and no `path`, the placeholder shows the thumbnail
    blurred, with the header check (T5).
42. **Merged into slice 41** (V2-474, dropped 2026-12-09): one session builds both apps.
43. **Attachments download as WhatsApp's settings say: the core.** Not carded: waits on its Chief architect line.
    Core engineer, Opus (files to disk at arrival; a new table in the erase).
    - The rule under What is wrong in `core/media`: at arrival for live messages, and for SHOWN fetches, per kind and
      network; `NetworkChangedRequest.unmetered`; the settings' table and `ObserveMediaDownloads` and
      `SetMediaDownload`, as ruled.
    - Done when flow tests show, with defaults, a photo fetched at arrival on cellular and a video held; a video set to
      Wi-Fi and cellular fetched at arrival; history never fetched at arrival; a changed setting surviving a restart.
44. **The iOS preparer makes a chat's picture.** V2-469. iOS engineer, Opus (the user's media on disk). Needs slice 15:
    a picked photo cropped square and scaled strictly inside the bounds `ChatInfoActions` states, as JPEG.
45. **The Android preparer makes a chat's picture.** V2-471. Android engineer, Opus, to slice 44's design. Needs slices
    27 and 44.
22. **Star.** Deleted: the owner left Star out of v1 (2026-12-07). It never had a ticket.
23. **Prove it.** V4-08, rewritten. Me with the product steward and the device-lab engineer. Needs V1-23 and every
    carded slice above, slice 46 (V2-488) included; slices 11, 12 and 43 join its needs when they are carded.
    - Make the Outcome's seven recordings on both platforms with the test number, beside WhatsApp.
    - Done when every CH-7, CH-9 and CH-10 row has an evidence link or a slice here for its gap, and the art director
      passed it.
    - Must not: change code. A finding comes back to What is wrong.
