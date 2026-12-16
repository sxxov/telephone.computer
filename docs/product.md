# Product

What telephone.computer does, by flow, never how (that is [the RFC](architecture/rfc-v3.md)). Tickets, parity
checklists and tests cite these ids; brackets name the [decision rows](decisions.md) a line rests on. A new line takes
the next free number in its group, and a retired id is never reused. **Pending** marks a line waiting on the owner,
which changes in that one line. Where this file is silent on a chat behaviour, WhatsApp on iOS is the reference
[C150]; Beeper is the benchmark for what networks, stores and users tolerate [C130, D7].

## The owner's words

Quoted exactly: on 2026-11-02 from the RFC review session, and on 2026-11-03 from the follow-up
questions, where a label in quotes is the option the owner chose.

| Ref | Date | Question or RFC row | The owner's answer |
| --- | --- | --- | --- |
| Q1 | 2026-11-02 | "Which incoming messages should raise a notification?" | "Every message (Recommended)" |
| Q2 | 2026-11-02 | "Can someone with no Space use any AI (memories, suggestions, Remember this)?" | "Space required (Recommended)" |
| Q3 | 2026-11-02 | "How much WhatsApp history should we pull at link?" | "default to what the phone sends but also offer an option to perform full sync. idea: on the top-right in the chat ui, to the left of the search icon button, show a progress circle (ideally with three arms, the empty "idle" faded background arm describing the total loadable amount, a filled "loaded" arm, & a dashed "discovered" arm describing chats we are aware of & are actively attempting to load in), which when clicked the user can switch to a full sync for this current chat (which if it's a large chat, will also display a confirmation dialog notifying them of credit usage). "study mode" should also be a setting under memories in the chat settings, which allows users to access the same above mentioned drawer switcher" |
| Q4 | 2026-11-02 | "Which of these must be in v1? Anything you leave unticked ships after v1. Received polls, stickers, locations and contacts display in v1 either way." | "sending text/files/assets/images/videos/audio messages, & reactions" |
| D4 | 2026-11-02 | Every network through mautrix bridgev2 | "you sure this is a good idea? in my head, the ideal architecture is for everything we do to go through mautrix, so one "layer" we pass through & one "target" the chat ui is written for. however, if you can justify it delivers a better ux (i.e. more supported features, faster, less maintenance burden by me to maintain the whatsapp features if they break) then go ahead" |
| D6 | 2026-11-02 | WhatsApp releases first | "lgtm, but all three must be first-class platforms, & we expect to add new platforms (i.e. everyting mautrix supports)" |
| D7 | 2026-11-02 | The Apple Developer Program, and iOS notifications | "does beeper get this? i don't think so right? beeper is our blueprint for what we can/should get away with. i'll get the ADP account at the very end of the development cycle, after we've properly verified everything else works." |
| D8 | 2026-11-02 | The test number | "i have a test number, the one we made an exception for payments on the db. make a note for me to sign into it on the android emulator's whatsapp (via apk install) so you can test e2e (even on ios, by launching both emulators)" |
| Rest | 2026-11-02 | Every other RFC decision | "rest lgtm. ... lock it with the default decisions for the rest." |
| Region | 2026-11-03 | NF-14: Fly's `sin` (D18) or the earlier `nrt` | "sin" |
| Retention | 2026-11-03 | NF-2: OpenAI's production retention, and the privacy copy | "change the copy to oai standard retention rules, but add a callout to say we can't see your messages, & we're working actively towards getting zdr on oai's side" |
| Ring | 2026-11-03 | HI-5 (O-13): what the history ring's arms count | "This chat's messages" |
| Sends | 2026-11-03 | PU-4: sending stickers, locations and contacts | "After v1" |
| Kinds | 2026-11-03 | O-4: the decision kinds | "Ratify as proposed" |
| Agent calls | 2026-11-03 | The orchestrator's readings in C151, C145 and C147 | "Keep all three" |
| Deploy | 2026-11-03 | NF-15: a one-command deploy for a non-technical person (C140) | "Drop C140" |
| New chat | 2026-11-03 | CH-14: where a new chat starts | "Top-right compose" |
| Join | 2026-11-03 | SP-5: who accepts a request to join | "Owner or admins" |
| Billing | 2026-11-03 | SP-6: what admins may do with billing | "Admins see usage only" |

Lines citing "Rest" are defaults the owner locked without discussing each; any of them changes in one line.

## Purpose and scope

- **PU-1** telephone.computer is a phone messenger. It shows the user's chats from every linked network in one list,
  behaves exactly like each source app, and adds AI on top: source-cited memories from chosen chats, and reply
  suggestions that use the memories shared in a Space. [C150]
  - WhatsApp releases first. Instagram and Messenger are first-class ("all three must be first-class platforms") and
    release after WhatsApp v1. Any network mautrix bridges can follow, so nothing is shaped around one network;
    Telegram comes next (owner, 2026-12-07). [D6]
  - Every network reaches the user through one chat UI ("one "target" the chat ui is written for"). What a chat offers
    follows what its source supports, never a per-network design. [D4]
- **PU-2** The users are individuals, families and small teams, Malaysia first. A Space starts as a liminal Space,
  with no AI (SP-8), and its plan is the paid unit: from one subscriber (Personal) up to 100 seats (Company), with
  Enterprise by contact (a free start: owner, 2026-12-08; the liminal Space: owner, 2026-12-09). [C60, C134, C46]
- **PU-3** Out of scope: calls; desktop and web clients; autonomous, bulk or scheduled sending; a shared raw inbox; CRM;
  workflow automation; tablet layouts. [C156, C28, C130]
- **PU-4** v1 scope (Q4) [C156]:
  - Sending: text, files, images, videos, audio messages recorded in the app (which ends the old "no mic" rule), and
    reactions.
  - Also in v1 (RFC §16): new chat; edit and delete for everyone; typing indicators; pins and archives in the list
    order; showing everything the connector converts, polls, stickers, locations and contacts included.
  - Also in v1 (owner, 2026-12-07): voting on a received poll by tapping an option; and delete for me, which erases
    the message on this phone only, after a confirmation, with "don't ask again", saying that WhatsApp on the primary
    phone keeps it.
  - Read receipts follow the source account's own privacy setting, with no extra toggle.
  - Q4 offered four options (record voice notes, create polls, Status, Communities), and the owner answered in their
    own words, so "unticked" covers polls, Status and Communities (PU-5). The "also in v1" items were not on that
    list: they are RFC §16 defaults, locked by "rest lgtm".
- **PU-5** After v1: creating polls, status, and communities; sending stickers, locations and contacts ("Sends": "After
  v1"). [C156] Also after v1 (owner, 2026-12-07): Star and starred messages, as in Beeper; a profile photo (ID-4);
  and "online" and "last seen" under a chat's name, among the first features after v1.
- **PU-6** Release (G5): this file, run as a checklist on real devices on both platforms, G2b (iOS notifications with
  the Apple account) included. iOS and Android release together, with D9's status stated; D9 blocks external
  distribution, not the owner's own cutover. A purchase in StoreKit's sandbox becomes a G5 line once the Apple account
  exists (owner, 2026-12-07). ["Rest"; C28]

## Linking a chat app

- **CN-1** WhatsApp links by phone number, never a QR code. The number goes in one field with a country picker
  (default +60). WhatsApp's 8-character pairing code shows with a countdown, copy, "get a new code" when it expires,
  and a status. [C76, C137]
- **CN-2** While the user is in WhatsApp, a step guide shows over it: on Android a picture-in-picture slideshow, one
  step per slide with a picture. "Continue in WhatsApp" opens WhatsApp; "Return to app" shows once WhatsApp answers.
  **Pending (O-8):** the iOS guide (a Live Activity or a video per step, DR-11) and the step pictures. [C76, C137]
- **CN-3** Instagram and Messenger link on the provider's own page, in a secure window inside the app. Personal
  accounts only. The session stays on the phone. After a Messenger sign-in, the app asks for Messenger's 6-digit
  PIN and restores the end-to-end encrypted history (owner, 2026-12-07). [C76, C130]
- **CN-4** The linked device carries the product's own name on the primary phone's Linked devices list (owner,
  2026-12-07), and onboarding adds no "unofficial" notice beyond Beeper's. [C130, C113]
- **CN-5** Network safeguards, as Beeper does them [C130]:
  - Sends are human-paced: every send is the user's own act, never bulk, scheduled or by an agent; Forward goes to
    one chat. There is no fixed gap between sends: each goes at once, in order within its chat, and a send in one
    chat never waits for another chat's upload (owner, 2026-12-07, a reading of "human-paced" the owner may overturn).
  - Rate limits back off. A ban or checkpoint stops sync and sends, with no automatic re-pairing.
  - The app reminds the user to open WhatsApp on their primary phone only when WhatsApp reports that phone unseen for
    12 days, as Beeper does (owner, 2026-12-07).
  - Connector settings are upstream's shipped defaults, with reviewed overrides only.
  - The official app stays the fallback.
- **CN-6** The user can link more apps and unlink them in Settings. The action is "Link a chat app" and the count "3
  apps linked", never "Connect a network". The count's footer reads "3 apps linked. Your linked accounts stay on this
  phone.", saying "linked accounts", never "logins" (owner, 2026-12-09). A second account on the same network is told
  apart in rows and when sending. [C127]
- **CN-7** A replacement phone relinks each source and gets whatever history the source provides. There is no custom
  transfer, and missing history is shown honestly. [C54]

## Chat

Parity with each source app comes first [C150]. In the owner's words: "the chat should look exactly like whatsapp (or
ig, or messager, basically like a normal chat!) but with our additional ai features" (2026-10-29).

- **CH-1** One chat list across networks. Each row shows a network badge and the source's name, avatar, preview, time
  and unread count. Order (pins and archives included) and unread counts match the source exactly, and update live. A
  chat with no picture shows its initials (owner, 2026-12-07).
- **CH-2** People are named as the source names them. For WhatsApp: the saved name; otherwise the phone number with
  "~" and the person's own name; "~" and that name alone when the number is hidden; a business's name when it has no
  saved name. [C150]
- **CH-3** A conversation is one timeline in time order. It pages back through the whole history on the phone, with no
  cap on messages or text length that the owner has not approved. [C150]
- **CH-4** A send sits in the timeline from the tap and changes in place as the source confirms it: sending, sent,
  waiting for the network, failed with Retry, or failed for good. Messages sent from the user's other devices show as
  theirs. Delivered and read ticks show where the source reports them; the user's own message deleted for everyone
  shows only its time (owner, 2026-12-07). [C150]
- **CH-5** A reply shows the message it quotes. A left-to-right drag on any message, incoming or the user's own and
  anywhere on the screen, quotes it in the reply strip above the composer and raises the keyboard. Going back is only
  the system's far-left edge swipe, app-wide, never a drag from mid screen. The drag never opens the AI reply sheet
  (the orchestrator's call, which the owner kept: "Agent calls"). [C151]
- **CH-6** Reactions show the emoji the sender used. The picker offers WhatsApp's six (👍 ❤️ 😂 😮 😢 🙏) plus a full
  emoji picker, on every network. The user can add or remove their own reaction. [C135, C150]
- **CH-7** Long-press works on every message. On iOS it opens the system menu, previewing the message: reactions;
  Reply, Forward, Copy, Message info, Remember this; the message's memories. On Android it starts selection mode, with
  the same actions in the top bar and overflow. Star is left out of v1 and not shown, as in Beeper (owner,
  2026-12-07). [C137, C150]
- **CH-8** Composer: attach, field and send. Send is disabled while the field is empty, and every send is an explicit
  tap. There is one draft per chat, kept across Space views. The field grows smoothly, line by line. [C150]
- **CH-9** Media: sends follow PU-4, and everything the connector converts is shown. Attachments download as they
  arrive, by WhatsApp's defaults, and Settings has WhatsApp's per-kind Wi-Fi and cellular download choices (owner,
  2026-12-07). They go into a cache the user can clear; a file a pending send still needs is never cleared. The phone
  keeps the user's own sent media only as a cache that expires, and the source stays the source of truth (owner,
  2026-12-07). [C150, C156]
- **CH-10** Chat settings show only what the connector handles for that chat, as Beeper does (owner, 2026-12-07):
  of the source's rows, the description, the media, links and docs gallery, mute, disappearing timer, members and
  exit, and opening the chat in its source app. Report, the group invite link, group permissions and promoting or
  demoting an admin, the encryption security code and starred messages reach no handler, so they are absent in v1;
  with no security code, chat info shows no encryption row either (owner, 2026-12-09).
  Memories (with Study mode, HI-5), Space, and Privacy & Security are headed sections. [C127, C137]
- **CH-11** Global search covers chats on the phone by name, messages on the phone and memories, with All, Messages and
  Memories scopes, a sort order and recent searches; All shows a Chats section first, then messages and memories
  (owner, 2026-12-07). Memories include the user's own and, with an owner chip, those of the Space's chats the user
  may read (SP-3; owner, 2026-12-07), a liminal Space's by their words only (SP-8; owner, 2026-12-09). Search within
  a chat covers that chat. Chinese queries of one or two characters
  work. [C60, C127, C12]
- **CH-12** Motion matches WhatsApp: a sent bubble rises from the composer, and nothing visible jumps on entering a
  chat, on sending, or when suggestions arrive. What the phone has shows at once; only what is still arriving shows a
  placeholder, at its final size. [C146, C150]
- **CH-13** Chats, suggestions and memory marks change on screen as events arrive, never because the user refreshed or
  a screen polled. [C92]
- **CH-14** Chats is the home screen: the large title "Chats" with the user's avatar, which opens Settings, and a
  compose button at the top right, as in WhatsApp on iOS, which opens a contact picker for a linked network to start a
  new chat ("Top-right compose"); search; the Space pills, each with the number of its chats that have unread
  messages; then the list. An archived chat assigned to a Space stays in the archive, not in the Space's list (owner,
  2026-12-07). There is no tab bar, sidebar or drawer. Tapping a pill or swiping the list sideways switches Spaces. On
  Android the chats sit in one lighter container with rounded top corners, as the owner kept it (2026-10-21). [C127,
  C137, C139, C156]
- **CH-15** After the system ends the app in the background, it reopens on the chat that was open; after the user
  swipes it away, it opens on Chats, as Apple's convention has it (owner, 2026-12-07).

## History onto the phone

These are two separate imports: onto the phone (HI-1, HI-5), and into memories (HI-2…HI-4); HI-6 covers both.

- **HI-1** The phone import at link (Importing Chats) shows one progress bar per app with its phase (waiting for the
  phone, receiving, creating chats). Chats appear as they are created, and missing chunks are asked for again. After a
  minute with no progress, the screen says why and gives the fix; it never waits on our server. The user can go on into
  the app while it runs. [C131, C155]
- **HI-5** History depth, per chat (Q3) [C155]:
  - By default a chat keeps the history its source sends, with no cap. A chat's first import brings its latest 20
    messages, and older ones follow on demand (owner, 2026-12-07).
  - A progress circle sits top-right in the conversation bar, left of the search button: a faded arm for the total
    loadable, a filled arm for what is loaded, a dashed arm for what is discovered and loading.
  - All three arms count this chat's messages ("This chat's messages").
  - While the source's total is unknown, the ring closes over the total known so far, and the app keeps discovering
    more while it loads, so the known total grows ahead of the import (owner, 2026-12-07).
  - Tapping it opens a drawer that switches this chat to full sync; a large chat first confirms the credits it will
    use, which are the Space's memory-import quota. The same drawer opens from Study mode, under Memories in the chat's
    settings.
  - When the total is unknown, the confirmation says "at least N messages, more on your phone" with the Space's
    allowance, and the full sync stops when that quota is spent. A chat in several Spaces names each of them, with the
    paying one's allowance. (Owner, 2026-12-07.) Since a chat's usage is now shared by all its paid Spaces (BI-4;
    owner, 2026-12-09), "the paying one" is every paid one, each with its own allowance (owner, 2026-12-09), and
    the full sync stops only when all of them are spent (BI-4; owner, 2026-12-09).
  - In a chat whose Spaces are all liminal, turning on full sync shows the same upgrade prompt as the Space's banner
    (SP-8; owner, 2026-12-09). Dismissing it still loads the history, which costs nothing;
    memorising waits for an upgrade (owner, 2026-12-09).
- **HI-6** Work the user started, such as a full sync, and the memory import keep going while the app is closed and
  show their progress in the system's progress banner (iOS) or progress notification (Android), even when that lasts
  hours (owner, 2026-12-07). [C25]

## Memories

- **ME-1** Memories are dated, immutable and cited. Each belongs to one owner and one chat. They are made only from
  chats in a paid Space, never a liminal one (SP-8), from content in English, Chinese or Malay, code-switching
  included. [C10, C153, C60]
- **ME-2** A superseded memory stays visible, struck through, with "Replaced by" and the new text. Ordinary retrieval
  leaves it out. [C10]
- **ME-3** Deleting a source deletes the memories that cite it, and only those, outright: nothing of them is kept
  (owner, 2026-12-07). Editing one invalidates the memories citing the old text and regenerates them automatically,
  and the edit's history is kept (ME-2). [C10]
- **ME-4** A message with memories carries a memory mark, and tapping it shows those memories. The Sources sheet shows
  the owner ("Yours" or "Shared by X"), the date, the Space and the cited messages. A source shows its text only to its
  owner; a missing source reads "Deleted from the phone". [C127]
- **ME-5** Remember this makes a memory from one message, with Undo. In a chat that is in no Space, it offers to add
  the chat to a Space, because every server AI feature needs one (owner, Q2: "Space required (Recommended)"), and a
  paid one: in a chat whose Spaces are all liminal it makes no memory and shows the same upgrade prompt as the
  Space's banner (SP-8; owner, 2026-12-09). [C127, C153]
- **ME-6** The user can delete one of their own memories, and clear a chat's memories: as with deleting a source,
  every one of their memories citing the chat is deleted outright and stops feeding suggestions (owner, 2026-12-07).
  [C127, C10]
- **ME-7** Deleting the account erases the user's memories, the suggestions built from them and their account data
  from our servers and backups within 24 hours, as the deletion screen says (owner, 2026-12-07); only a record of the
  deletion stays. What OpenAI retains expires under its own policy, up to 30 days (NF-2). A Space's expiry never erases
  its members' memories. [C126, C49]
- **ME-8** A mentioned date without a time stays a date, never midnight; a timed mention needs an explicit timezone in
  the source; a message's arrival time never resolves "tomorrow". [C86]

## Memory import

- **HI-2** The memory import covers the whole history on the phone for chats in a Space, most recently active chats
  first and live messages always before history. It is bounded and resumable, survives the app being killed, can be
  paused, resumed and cancelled, and shows coverage honestly: discovered, processed, failed, unavailable. [C25]
- **HI-3** The memory import respects the Space's quota [C134]:
  - It spends the import gift first, pauses itself at the gift plus 50% of the period's messages, and asks whether to
    continue.
  - The sync status reads: up to date, analysing latest messages, automatically paused to save usage, manually
    paused, or stopped for insufficient monthly usage, with Resume and Upgrade.
  - A Space whose month is used up says live messages are paused, even while the gift keeps history running. A
    chat it shares with a paid Space that has allowance left keeps going there, and the Space's screen says so
    (owner, 2026-12-09).
- **HI-4** Memory progress reads "n of m messages read", on the Space screen and in first run. [C131, C137]

## Suggestions and Ask

- **SU-1** A model flags the incoming messages worth replying to. The flag is permanent, whatever later replies or the
  message's age. A real reply is only one the source links explicitly as a reply. [C24]
- **SU-2** Under a flagged message, one unlabelled inline group holds the message and its suggestions as list items: a
  real reply first, then two suggestions, the first in full with its own send button, the second fading out and
  opening the reply sheet. Tapping a suggestion's text fills the composer; nothing sends by itself. [C24, C104, C137]
- **SU-3** The reply sheet takes over from the inline group, with the composer still visible: the target message, any
  real reply, three options each with its memory line ("From 2 memories · Family"), and an "Ask…" field at the bottom.
  Typing in Ask regenerates the options after a short pause; Ask's options are private to the asker and never shared
  ("Rest"). Dragging down about 300 px, or a tap, shrinks the sheet into the reply strip above the composer and brings
  the inline group back. The strip is the only reply indicator; when suggestions exist it shows their count, and
  tapping it reopens the sheet. Closing the strip, or sending, ends the reply. The composer has no refine button (the
  orchestrator's reading of "no edit text icon", which the owner kept: "Agent calls"). [C104, C137]
- **SU-4** Options are per Space and common to all its members, with no per-sender variants. They may combine memories
  from every member of that Space, never from another Space. While writing options or answering Ask, the model
  searches that Space's memories as often as it needs, each search counted (BI-4); the owner chose this over one
  search before each answer (2026-12-09: "do this instead"). An answer makes at most 20 searches, and one that
  has started finishes and is counted even if the month runs out during it (owner, 2026-12-09: "can we do 20").
  They are in the conversation's language, never the viewer's. [C104, C134]
- **SU-5** Options go stale after any reply, edit, delete, membership or assignment change. Options for another Space or
  an older draft never overwrite the composer. [C104, C150]
- **SU-6** A chat in a Space shows its suggestions from any view. From All, they are those of the paid Space the chat
  was first assigned to ("Rest" named the funding Space; with BI-4's proration no one Space funds a chat; owner,
  2026-12-09). A liminal Space makes no new options; those
  already made keep showing (SP-8). No screen marks a message the model has not read yet (owner, 2026-12-07). [C48,
  C104]

## Spaces and sharing

- **SP-1** All is the one view that is not a Space, local, and it cannot be deleted. Every Space is created new, never
  converted from a filter, and starts as a liminal Space (SP-8); the plan screen only upgrades it (owner, 2026-12-08:
  "it should start off as a free space, the link should be minted then. the payment screen only upgrades the space").
  [C46]
- **SP-2** Creating a Space: pick at least one chat, as Continue stays disabled until then (or Select All, which
  includes chats linked later; deselecting one switches to an explicit list); a name, which members see and which can
  change any time, and an optional icon, with the name's first letter when there is none; invites, by which step the
  Space exists, liminal (SP-8), and its link is minted, ready to share (owner, 2026-12-08); plan, which only upgrades
  the Space (SP-1). This order is the owner's, as in the approved mock-up (owner, 2026-12-07). A chat may be in several
  Spaces. [C12, C127, C138, C46]
- **SP-3** Members read the memories their owners hold from assigned chats, including earlier ones. A memory is
  shared only when every chat it cites is assigned. Members never see raw messages, never send as another member, and
  sharing never passes on to a third Space. [C12]
- **SP-4** Removing a chat from a Space revokes access and invalidates the suggestions that depended on it, at once.
  Leaving a Space or being removed takes its shared memories off that phone ("Leaving a Space removes its shared
  memories from this phone."); what was already seen or copied cannot be recalled. Otherwise what the phone holds of
  them follows its chats (ID-5, ID-7): a sign-out keeps it, and a different account's sign-in removes it (owner,
  2026-12-08: "lifecycle follows chats, removed if different account signs in"). [C12, C104, C126]
- **SP-5** An invite is a link, shared through the system share sheet, which suggested contacts get: "Anyone with the
  link can ask to join". There are no email invites (owner, 2026-12-07) and no invitation codes. The owner and the
  admins see pending requests and accept or decline them ("Owner or admins"); each request notifies them once, and the
  notification opens the Space (owner, 2026-12-07). The plan's seats still cap joins (BI-3), and before its first
  upgrade a liminal Space accepts no request: requests wait, and are accepted after an upgrade (SP-8; owner, 2026-12-09;
  a lapsed one likewise, by SP-8's reading). A Space's link is minted when the Space is made, liminal, before any
  purchase (SP-2; owner, 2026-12-08). A link is for one Space, expires, can be revoked, and grants nothing until a
  request is accepted. [C138, C08, C134]
- **SP-6** Roles are owner, admin and member, one per person per Space. A native Space detail screen manages members,
  roles, removal and transfer ("Rest"). [C08]

  | Action | Owner | Admin | Member |
  | --- | --- | --- | --- |
  | Invite; accept or decline join requests; remove members | Yes | Yes | No |
  | See the Space's usage and seats | Yes | Yes, read-only | The state, the month's messages and the gift left |
  | Change the plan (the owner holds the store subscription) | Yes | No | No |
  | Change roles, remove an admin, transfer ownership, delete the Space | Yes | No | No |

  - "Admins see usage only": no one but the owner changes the plan or the subscription (ID-5). Members see the
    Space's state (live, paused, month used up, or liminal, SP-8, whose label is the banner's words, never the word
    "liminal"), the month's messages and the gift left (owner, 2026-12-07).
  - Before a transfer, the app tells the owner that the new owner must subscribe and the old subscription must be
    cancelled; the Space keeps running through the current period.
  - The last owner cannot be removed or leave.
- **SP-7** The UI says "Space" for a Space, liminal or paid, and "group" only for a source group chat. Screen titles
  are Title Case; everything else is sentence case. [C46]
- **SP-8** A liminal Space is a Space with nothing that costs money: no AI at all, so no memorising, reply options, Ask
  or Remember this. A Space is liminal from its creation, once its chats are picked, until its payment completes, and
  again once its payment lapses (BI-6). A liminal Space always shows a banner prompting an upgrade to continue. In the
  owner's words (2026-12-09): "it should be like a paid space but with nothing that costs me money (e.g. no ai at all).
  currently a free space should probably be labelled "liminal space", because it should only exist in the moment a
  user creates a space, selected their chats, but hasn't completed the payment flow, or has their payments expire. a
  "liminal space" should always have a banner that prompts users to upgrade to continue". [C46, C49, C153]
  - Before its first upgrade it seats its owner alone: join requests through its link wait, and are accepted after an
    upgrade (owner, 2026-12-09).
  - One that was never upgraded lives indefinitely, and a person may have one at a time (owner, 2026-12-09). The cap
    counts only never-upgraded Spaces, so a lapsed Space neither counts against it nor is capped by it (owner,
    2026-12-09). Its owner can delete it from the Space's screen (the role table above), so the cap never locks
    anyone out.
  - A lapsed Space keeps its members (BI-6). As before a first upgrade, new requests wait for an upgrade (owner,
    2026-12-09).
  - Otherwise it works as a paid Space does: its chats, its link and roles. The suggestions already made keep showing,
    and nothing new is made (owner, 2026-12-09: "keep them indefinitely"). Its members still read the memories
    already made of its assigned chats (SP-3), by search on their words only, which costs nothing, never by meaning
    (owner, 2026-12-09).
  - The banner is one, on the Space's screen and on its pill's view of the chats; only the Space's owner sees Upgrade
    on it. The word "liminal" never reaches the UI: it names the state in this spec only (SP-7; owner, 2026-12-09).
  - New Space, when the person already has a never-upgraded liminal Space, opens that Space's plan screen instead of
    making a second one (owner, 2026-12-09). That screen also offers deleting that Space to start again
    (added 2026-12-09 after the owner asked whether the cap could lock an account; the owner may overturn).
  - In a chat whose Spaces are all liminal, Remember this (ME-5) and turning on full sync (HI-5) show the same
    upgrade prompt as the banner (owner, 2026-12-09).
  - The banner's words, which also label this state where SP-6 shows it, are drafted by `spaces-and-billing` for
    the owner's review (owner, 2026-12-09).
  - For a chat in several liminal Spaces, the upgrade prompt lists each of them the person owns (owner, 2026-12-09).

## Identity and devices

- **ID-1** Sign in with Apple or Google only; there is no email or password. On Android, an Apple ID signs in through
  Apple's web flow, once the Apple account exists ("Rest"). [C126]
- **ID-2** One user is one tenant, derived from who signed in. [C08]
- **ID-3** Several phones per account, from launch ("Rest"). Each links its sources itself and gets its own
  notifications; Settings lists them and can revoke one; each message becomes memories once, whichever phone uploads
  it. [C54]
- **ID-4** Profile: a name, filled from the provider and shown to invitees, with the name's initials as the avatar. A
  profile photo comes after v1 (owner, 2026-12-07).
- **ID-5** Account deletion re-confirms with the same provider. A Space owner cannot delete their account until they
  transfer ownership or delete the Space, and the app tells them to cancel the store subscription, which only they can
  do ("Rest"). Deleting the account also erases this phone's chats, messages and linked accounts (owner, 2026-12-07:
  "erase on delete"). [C126]
- **ID-6** Settings: profile; chat apps; devices with Revoke; the notification preview switch; muted chats; Spaces;
  storage (clear media) and the automatic downloads per kind on Wi-Fi and cellular (CH-9); a "No passcode on this
  phone" row when the phone has none (owner, 2026-12-07); delete account. [C126, C137]
- **ID-7** When a different account signs in on a phone, the phone's chats, messages and linked accounts are erased
  first. A sign-out alone keeps them, so the same person signing back in finds them. (Owner, 2026-12-07: "erase on
  delete, & on sign-in of a different account".) What the phone holds of a Space's shared memories goes the same way
  (SP-4; owner, 2026-12-08). [C126, C12, C21]

## Plans and billing

- **BI-1** Spaces are sold through the App Store and Google Play only ("Native only + SBP": Apple's Small Business
  Program), one subscription per Space, which upgrades it from liminal (SP-8; owner, 2026-12-08): Personal (1 seat,
  50,000 memorised messages a month, US$20); Team (10 seats, 1,000,000, US$200, priority support); Company (100 seats,
  5,000,000, about US$1,000, or US$999.99 where a store caps it, on-call support); Enterprise by contact, provisioned by
  an operator, with its monthly quota set per contract (owner, 2026-12-07). A person may own up to three paid Spaces at
  once on one store account (owner, 2026-12-07), and one never-upgraded liminal Space (SP-8; owner, 2026-12-09). [C134]
- **BI-2** Purchases are verified with the stores. Plans, quotas and seats do not depend on who collects the money,
  because Stripe will come later for companies. [C134]
- **BI-3** Seats include the owner. A downgrade below the member count keeps everyone, blocks new joins, and shows a
  banner until members are removed. [C134]
- **BI-4** A memorised message is one whose processing the Space funded, counted per store period. Processing is paid
  once: its usage is prorated across all the paid Spaces holding the chat, and every Space holding it reuses the
  memories with no second charge (owner, 2026-12-09: "can we implement proration of usage across all paid spaces?
  seems like the only fair option rather than the oldest always bearing"). Once one of them has spent its month, the
  paid Spaces with allowance left share the cost, and the chat's memorising stops only when all of them are spent;
  the chat's history spends each Space's own gift for that Space's share (owner, 2026-12-09). The Spaces sharing a
  cost count equal shares of it (owner, 2026-12-09).
  Generating reply options and Ask also count against the Space's month, generation counting even for flagged
  messages nobody opens (owner, 2026-12-07). They run on a bigger model than memorising does, and each generation or
  Ask counts as five messages, plus one for each memory search the model makes while answering, as many as it needs
  (SU-4; owner, 2026-12-08: "they should use a bigger model, count 5x plus per tool-call to get memory"; one a
  search, as often as the model needs: owner, 2026-12-09). When the month's
  messages run out, memorising stops until renewal or an upgrade (for a chat it shares with other paid Spaces, once
  all of them are spent, as above), and nothing is lost; reply options and Ask stop
  too, and the reply sheet says the month is used up, with Upgrade (owner, 2026-12-09); options already made keep
  showing (the recommended option the owner accepted, as `suggestions` wrote it). [C134, C48, C81]
- **BI-5** Each Space gets a one-time import gift of 10,000 messages per seat the first time it is paid for. A liminal
  Space gets no allowance (SP-8). [C134]
- **BI-6** A Space that stops paying reverts to a liminal Space (SP-8) and keeps its members, its suggestions and its
  members' memories indefinitely; it makes nothing new until it is upgraded again (owner, 2026-12-09: "keep them
  indefinitely, but revert to liminal space"). [C49]
- **BI-7** Restore purchases, and change plan, in the app. [C134]
- **BI-8** On staging only, never production, a Space is upgraded without paying, for listed phone numbers: the
  test number is "the one we made an exception for payments on the db" (owner, D8). [C150, D8]

## Notifications

- **NO-1** Every message notifies as the source app would, honouring the source's mute (owner, Q1: "Every message
  (Recommended)"). This works in the background for every network on both platforms, with no foreground-only fallback.
  "Needs a reply" is a marker in the app, not a notification filter. [C154]
  - On iOS the app has no notification-filtering entitlement: a muted chat's message lands passive and silent in
    Notification Center, and a push whose message has already notified shows that line again, passive and silent
    (owner, 2026-12-07; D7). If iOS background notifications cannot be proved, the owner decides NO-1's iOS scope.
- **NO-2** A notification shows the sender and a preview by default. The switch is per device, and the phone's
  lock-screen settings still apply. With previews off, a notification shows the sender (the chat's or the person's
  name) and no text, for example "New message", as WhatsApp on iOS does (owner, 2026-12-07). The app asks through the
  real system prompt; after a refusal, Get a Nudge says notifications are off and offers the system settings, or
  carrying on without them. [C154, C137]
- **NO-3** While the app is open, a message in another chat notifies with sound and vibration, and the open chat stays
  quiet. Tapping a notification opens its chat. Replying from a notification marks the chat read up to the reply
  (owner, 2026-12-07); what WhatsApp does here on each OS is still to be recorded beside it. [C154]
- **NO-4** Pushes carry nothing the server or a gateway can read: a network's own push reaches the phone as bytes only
  the phone's keys open, or as a doorbell that wakes it, and the phone fetches and decrypts locally. A push too large
  for FCM's 4 KB falls back to connecting. (Owner, 2026-12-07.) [C154]
- **NO-5** When a phone has more linked accounts than its notifications can serve, each account left out says so on
  its row: "Notifications off: too many accounts on this phone" (owner, 2026-12-07). [C154]

## First run

- **FR-1** Sign-in, How It Works, About You, Link apps, pairing, Importing Chats, Get a Nudge, First Space, All Set, as
  the owner kept it over a shorter path (owner, 2026-12-07). It resumes where it stopped after the app is killed. Link
  apps keeps Continue disabled until one app is linked. [C131, C127]
  - Get a Nudge must not promise that the app notifies only when a message needs a reply: every message notifies
    (NO-1). Its subtitle: "Get a notification for every message, as each app sends it. Muted chats stay quiet." (owner,
    2026-12-07).
- **FR-2** Every wait has a time budget. Past it, the screen shows the reason and the fix: setup never fails silently.
  A setup summary with no content reaches the server. [C131]
- **FR-3** First-run copy says that memorising counts against monthly usage, and gives the import gift and the custody
  line in the owner's words. [C134, C157]

## Platforms, look and quality

- **NF-5** iOS 26+ in the iOS 27 language with Liquid Glass, and Android phones in Material 3 Expressive, using
  system components wherever they exist; the [mock-ups](research/2026-10-17T00-14-12.ui-mockups/) guide content and
  flow, not pixels. No brand colour: where the app picks one, it is a high-contrast neutral (near-black on white,
  near-white on black) or pure grey, keeping colours that carry meaning and Space icons' own. The user's own bubbles
  are the near-black accent in light mode and a mid-dark grey with light text in dark mode. Light and dark follow the
  system setting. Linked apps show their real logos in their own colours, where the app names them and in avatars'
  network badges; other icons are the platform's symbols. R-1…R-13 apply. [C28, C137, C135, C139]
- **NF-6** The UI is in English, its copy plain and short, with no marketing tone. Understanding, replies and search
  cover English, Chinese and Malay, code-switching included. [C60, C127]
- **NF-7** Accessibility: Dynamic Type and Android font scaling at every size, screen readers, contrast, touch targets.
- **NF-8** Performance: the flagged-message list never waits on the AI, and nothing jumps (CH-12). **Pending:** p95
  targets of 150 ms for a page of flagged messages and 200 ms for a cached suggestion are proposed, not approved.
- **NF-9** Reliability: accepted work is never dropped. When OpenAI's spend limit refuses work, it resumes by itself
  soon after the owner raises the limit, with no manual step. [C143]
- **NF-10** Cost stays within the owner's authorizations; the only AI budget is the OpenAI project's own spend limit,
  which the owner sets. [C133, C141]
- **NF-11** Scale: seats bound membership (at most 100; Enterprise by contract). Work across members and imports is
  bounded, reports its coverage and never refuses for good, tested at a million messages. [C134]
- **NF-12** Error reports carry no message content, request bodies, headers, or identifiers of users or the people they
  chat with. [C111, C21]
- **NF-13** Legal: builds stay internal until D9 is settled, and no repository is published (L01–L07, C79). The Terms of
  Service and Privacy Policy are drafted from NF-1 and NF-2 and served at /terms and /privacy; the owner reviews and
  publishes them (owner, 2026-12-07). [D9]
- **NF-14** The server runs near Malaysian users, in Fly's `sin` ("sin"). [D18]

## Privacy

The owner's custody and privacy promises, and the threats they answer [C21, D2, C157].

- **NF-1** Custody:
  - Source sessions, keys and cookies never leave the phone. Raw history is stored only on the phone.
  - Raw content reaches our server only for chats in a paid Space (never only a liminal one, SP-8), only to make
    memories or suggestions, and goes on only to OpenAI.
  - On our server, raw content (text, media, transcripts, prompts) lives only in memory while it is processed: never on
    disk, or in any database, log, queue, snapshot, backup, error report or analytics.
  - Nothing is saved at OpenAI on our behalf, such as stored responses or files; OpenAI's own retention is in NF-2.
  - No member ever receives another member's raw messages.
- **NF-2** Privacy copy says only what the system does [C157]. It states OpenAI's standard API retention as it applies
  to us ("Retention"): nothing is stored at OpenAI for us (NF-1); OpenAI keeps API inputs and outputs up to 30 days to
  check for abuse, then deletes them unless the law requires otherwise; and it does not train on them while our OpenAI
  organisation's data-sharing setting stays off (owner step O-17). A callout adds that our servers never store or log
  messages and that we are working towards zero data retention at OpenAI (owner step O-16), with no date promised. The
  server does read messages in memory while processing them (T3), so the callout says "never store or log", not the
  owner's "can't see". Lines the owner wrote keep their wording.
  - This copy ships only in the v3 app, and only after V2-30 (error-report scrubbing, core dumps off). It never
    appears in the v1 app, whose tenant databases keep an unsalted content digest per message.
  - Link Apps: "Your linked accounts stay on this phone. You can link more apps any time in Settings."
  - Space details: "To make memories, messages from these chats are processed on our servers and by OpenAI. Our
    servers don't keep them. OpenAI keeps them up to 30 days to check for abuse, then deletes them unless the law
    requires otherwise, and doesn't train on them. We keep the memories and reply suggestions, and share them with the
    members you invite."
  - The callout beside it: "Our servers never store or log your messages: they hold them only in memory while making
    memories and suggestions. We're working towards OpenAI not keeping them either."
  - Private by Design: "Your chat history stays on your phone. Chats you memorise are processed by us and OpenAI,
    which normally keeps them up to 30 days."
  - Create a Space benefit: "We keep memories, never your messages". Meta sign-in fact: "Memories come only from chats
    you choose" / "Those chats are processed to make memories. We don't keep them; OpenAI normally keeps them up to 30
    days."
  - Both gift texts, the first-run notice included: "Your messages are processed only to make memories and reply
    suggestions. We don't keep them; OpenAI normally keeps them up to 30 days."
  - The approved screens' other custody lines [C127]: Link WhatsApp "We only use your number to get your link code from
    WhatsApp. We never message your contacts."; the Meta consent sheet "Read your messages, on this phone" / "Send a
    message only when you tap Send"; Importing Chats "Your chats are read on this phone."; Get a Nudge "Sender names
    and message previews show on this phone only. You can turn them off in Settings."; the preview switch "Applies to
    this phone only. Your lock-screen settings still apply."; About You "Your name is shown to people you invite to a
    Space."
  - **Pending (owner, before external distribution):** OpenAI's data residency [C81].
  - Account deletion: "Your account and the memories you own will be erased. This can't be undone."; "Deleting your
    account erases your memories and Space data. Your chats stay in WhatsApp, Instagram and Messenger."; "Erased from
    our servers and backups within 24 hours. OpenAI may keep what it processed for up to 30 days." (owner,
    2026-12-07). Since the deletion also erases this phone's copy (ID-5), the screen adds "This phone's chats and
    linked accounts are erased too." (owner, 2026-12-08).
- **NF-3** Data on the phone relies on the OS's protection only, kept out of device backups and transfers to a new
  phone, with no app-level encryption except the session token, sealed as T1 says. On Android
  `android/app/src/test/kotlin/computer/telephone/app/BackupRulesTest.kt` fails if the manifest or either backup rule
  file lets a backup or a transfer copy more. [C102, C54]
- **NF-4** Each user's memories are kept apart from every other user's and stay theirs. Another member reads them only
  while the chat is assigned and the reader is a member, checked on every read; in a liminal Space, only by search on
  their words, which costs nothing (SP-8; owner, 2026-12-09). [C12, C153]

| Threat | Promise that answers it | Residual risk the owner accepts |
| --- | --- | --- |
| T1 A server breach takes over users' WhatsApp or Meta accounts | Sessions, keys and cookies never leave the phone. The networks' sessions and keys stay in their files there, and our session token in the platform's keychain (on Android, a file under noBackupFilesDir sealed by a Keystore key that never leaves the Keystore), all kept out of device backups (C102). On Android `android/app/src/test/kotlin/computer/telephone/app/BackupRulesTest.kt` fails if the manifest's `allowBackup="false"` or either backup rule file lets a backup or a transfer copy more. No core API field carries a network's session or its keys. What crosses it that could link or sign in to an account is declared secret: a password, code, token or captcha answer the user types, the pairing code, the QR text, which holds the link's one-time secret, and our session token. The apps' generated types print only fields declared NONE, so these, and a level a build does not know, show as [redacted]. The content analyzer stops the core's own code passing such a field, or a message holding one, to a log, a print or an error, and both apps' lint refuses every print and log call, every write to standard output, standard error or syslog through the names the platform gives them, and a crash message that is not fixed text, and the code the core runs, which the binds link, writes nothing to standard output, standard error or syslog, which gomobile hands to the device's log (the nostdio analyzer), and the check refuses any annotation or comment that would switch those rules off, so a field read cannot reach the device's log or a crash report either. On Android the app hands an uncaught exception on to the platform's crash report as a copy with no message: of its own class where that class's no-arg constructor makes a copy that says only its name, and a fixed stand-in otherwise, with its frames, and its causes and suppressed exceptions copied the same way, so on a user build, as every store install is, ApplicationErrorReport, DropBox and Play vitals keep no library exception's message. So no log line or test failure carries them off the phone. The core sends our session token, and every memory window, only to the server Start names, and follows no redirect, so neither goes on to wherever one points; it reads no answer over 4 MiB. That URL is made in one place, mise.toml: `tools/lint/tasks/tasks_test.go` holds `[env]`'s `TELEPHONE_SERVER` to https, with `[vars]` filled in, lets only a dev:* task override it, and only to this Mac's loopback, which dev:android reaches through adb reverse, and holds each app's build to taking the URL from that variable alone. So a build talks plain http only to the dev server on this Mac. Google web sign-in sends its authorization code and PKCE verifier with the public OAuth parameters only to `https://oauth2.googleapis.com/token`. Its exchange carries no content or session token, follows no redirects, and reads at most 64 KiB plus one byte to detect an oversize answer. A refusal quotes none of the exchange. | **Pending** the owner: the rules read code as written. The content analyzer reports a field anywhere in what is handed to a log, a print or an error, through local variables, writes into them, and the parameters of its package's unexported functions and methods, which only that package calls. It does not report one handed to an exported function or method, a function or method taken as a value or a function literal not called in place, nor one kept in a struct's field, a closure kept in a variable, a strings.Builder or bytes.Buffer written other than by its own Write, WriteByte, WriteRune, WriteString or ReadFrom called on the variable that holds it (fmt.Fprintf(&b, ...), an encoder or io.Copy over it, a write through an io.Writer that holds it, a write method taken as a value or a method expression, or another variable that points at it), a sink called through a function value or a field, or as numbers, nor a message's binary encoding (proto.Marshal, an anypb.Any) handed to one. A person's network id, often their phone number, is content only as a contact's key (`ContactRow.key`, `StartChatRequest.contact_key`). The same id is an identifier where an observed list's change names that row (`RowChange`'s key and after_key), and where a memory window carries it to the server (`WindowMessage.sender`, `Participant.id`). The core also holds it as a plain string: a person row's id, a message's sender. The content analyzer judges none of these, so only review keeps the core's own code from quoting one into an error, whose text `shared/logging` logs whole. The core's own code is kept off standard output and error by name, by a constant descriptor and by a constant path, not through a descriptor or path computed at run time; a dependency's writes there, what one logs before the core starts, and the value of a panic nothing recovers, which Go's runtime prints to standard error, still reach logcat on Android. The apps' lint reads names and literals, not types or values, so it does not see a crash message held in a variable or returned by a call (`IllegalStateException(text)`, `text.uppercase()`), standard output or error reached through a descriptor held in a variable or computed (`write(fd, …)`, `dup(1 + 1)`) or through a path joined from pieces or spelled with escapes (`File("/dev", "stderr")`, or `/dev/stderr` split across a multi-line Swift string's lines by a backslash), or code that builds a call at run time. Library exceptions and traps quote their input (Kotlin's `NumberFormatException`, a Foundation or UIKit exception's reason), so a field parsed or keyed into one reaches logcat on Android, whose platform logs every uncaught exception there, message and all, before any handler of the app's runs, and which a device that is not a user build (userdebug, eng) may copy into DropBox's crash entry; and on iOS a crash report, since a trap runs no handler and `NSSetUncaughtExceptionHandler` cannot swap an exception's reason. The core trusts the URL Start is given and checks no scheme of its own (RFC §8.3), and its net/http is outside iOS's App Transport Security and Android's cleartext policy, so a build made by hand rather than through mise's tasks, with another `TELEPHONE_SERVER`, can talk plain http with every check green. A dev build is the same app as the staging build it replaces, so it sends whatever session token the keychain holds, a staging one included, over plain http to the dev server on this Mac |
| T2 Bans or terms exposure from bridging in a datacentre | Traffic comes from the user's phone (CN-5) | — |
| T3 A breach or legal demand yields bulk message history | No raw content is kept on the server or saved at OpenAI for us. Raw content travels only in `shared/sensitive` types, and the rules check every file the server builds, including the Linux build it ships. An error that may quote content travels as a `sensitive.Err`, which prints as [redacted] and hands the error it holds back only to a target of a concrete type the code names, never to an interface's. No server code reads such a value past its type, whether through unsafe code, C, assembly, another package's internals or reflection. None reads the environment or memory through `/proc`. The server keeps memory off disk: it refuses to boot on a machine with swap, writes no core file, and makes its process undumpable, so the kernel dumps it to no handler and no other process of its user may attach to it. Outside dev it refuses to boot while the deploy sets any variable that the Go runtime or a library it uses reads for itself, beyond the collector's and scheduler's tuning (`server/config`'s Runtime: `GOTRACEBACK`, `GODEBUG`, `SSL_CERT_FILE`, the proxy variables and `TMPDIR` among them), and every HTTP client it makes takes no proxy. A log line keeps only the attributes `shared/logging` makes, under the keys it made them with, and an error report to Sentry only a line's constant message, the call's procedure, names and numbers the code chose, and a panic's type and frames: never an error's text, a header, a body, a user's id or a sender ref (NF-12). A crash is reported as one `crashed` line: the frames of the last goroutine the runtime prints, each file as its import path, under a constant type; never the panic's value or a fatal error's text. Fly's process is a monitor that reads the crash through a blocking pipe from the server, its child; whatever else writes to standard output or error is logged as its size alone. The phone uploads a chat's messages only while the server's state (GetState) lists it among the chats a paid Space funds at that moment (C153), and only on an answer it read within that answer's max-age, which the server sets no later than the earliest end of a paid period it counts, and at most five minutes. A read that fails assigns nothing, so no window goes on a state the server may have moved past. A new state forgets the windows and plans of each chat it no longer funds; one of another user's, or a sign-out, forgets them all. A chat the server refuses as in no active Space loses its windows and is held under the ETag of the answer that listed it, and the device reads the state again before its next upload, so a lapse or an unassignment costs one refused window, not one for each chat. A server that serves no uploads is sent each window at most once an hour, coming back online included. In the server's generated request types a window's text, its media and each participant's name are already sensitive types, so none is a plain string past the decoder | Memories and suggestions are kept, on the server's volume and in its one backup bucket, and restate what chats said; whoever holds the bucket's keys reads them as whoever holds the volume would; whoever controls the running server can read content while it is processed; OpenAI holds what its retention keeps (NF-2). **Pending** the owner: the rules read code as written, so code that builds a path or a call at run time to get round them is caught only in review. The AI pipeline imports only the packages on depguard's content-path list, which expose no system call, and uses none of their functions or fields that write a file or open a socket of their own: those that spill a multipart form to disk, net/textproto's Dial, a transport's dialers and net/http's listeners. So it reaches the network only through net/http's requests. It reaches a database only through a handle its caller passes: Space search's one read (`MatchMemories`, proposal 0024) and the two inserts that keep what the model wrote (`AddMemory` and `AddOption`, proposal 0056). AddMemory, AddOption and MatchMemories bind into whatever DBTX their *Queries wraps, so a caller that builds one of its own receives what they reveal; only review keeps every caller on a *sql.Tx. The revealed-value rule follows content and OpenAI's answers through the pipeline's own code, but counts a number parsed from content, or a bool made from it, as a fact that may go anywhere. An answer that holds no revealed value may sit in an exported field of the types scope.Answers' functions return, since that return is the one place it may leave; a revealed value stored there is reported at the store. An error of a concrete type that a `sensitive.Err` hands back may quote what it was given (a `*strconv.NumError` keeps its input), and only review keeps code that names one from logging it. The content path holds no generated code: the sensitive analyzer refuses a gen/ package under server/ingest or server/llm, so an error a generator's code returns is another package's there. What the model writes, a memory's text and a reply option's text, is a `sensitive.Text` from where the gateway decodes the answer to the one bind that keeps it in its tenant or control row (`server/ingest`'s `AddMemory` and `AddOption`, proposal 0056), as a prior memory and a participant's name are outside the request encoders that write them into a body, so no print, log line or error's text outside the content path can show one; the sentinel tests in `server/llm` and `server/ingest` print each and find none. Outside `server/ingest` and `server/llm`, go-server's generated reply converters are the one reveal of a Text, into a response's content field after its handler returns (proposal 0048). Within the content path, between the answer's body and the decode that wraps it and between a bind's reveal and its insert, the text is a string that only the revealed-value rule follows. A Name made by a generic conversion is caught only in review. A crash's report names the last goroutine printed, which after a fatal error or signal can be any goroutine, and a death by SIGKILL, an OOM's included, shows only as its restart (V2-46). The monitor holds a crash's raw output, the panic's value included, in memory until it ends. Fly's host could page the machine's memory, which the machine cannot see; suspending the machine would write its memory to disk, so it never auto-stops. `server/config`'s Runtime is kept by hand, so a library update that reads a new variable is caught only in review. SQLite may spill a large sort or temporary table to an unlinked file in the image's `/tmp`, on the machine's own disk rather than the volume, until the store keeps temporary data in memory. The restore drill reads from `/proc` only that the server is not dumpable by its own user, which dropping root may cause alone; that the kernel dumps it to no handler at all rests on `server/harden`'s prctl, which no test runs on Linux. A chat the server refuses while its state still funds it is refused once more for each new answer, since each frees it |
| T4 One user's raw content seen by another's processing | Content lives only in its own request's memory: never on disk, never in state shared between requests | A logic or memory bug in the server could cross users; a process per content request restores the stronger defence (D2). The rules report content written into a package variable, or into a receiver or parameter of a function the caller cannot see, whether directly, through a helper, or through a local alias. They do not follow a pointer a call hands back, and a timer's closure may hold content past its request while handing it to nothing. |
| T5 Hostile content compromises processing and pivots | Our server never parses media, and our code that handles raw content is memory-safe. Nothing the server or shared code builds uses unsafe code, C, assembly or another package's internals. The core takes C only by proposal. Both apps link the bundled SQLite C engine through `github.com/mattn/go-sqlite3` for the core and network stores ([proposal 0037](proposals/0037-the-apps-use-bundled-sqlite.md)). One pinned engine provides FTS5, WAL and secure deletion on both platforms. The core's own code runs no image or video codec: the apps decode a contact's media and encode the user's with the platform's codecs. A contact's photos, video frames and animated WebP are decoded by the platform (ImageIO and AVFoundation on iOS; `ImageDecoder`, MediaCodec and `MediaMetadataRetriever` on Android), off the main thread and downsampled to the view; an image whose header declares more pixels than a cap the core sets (a Go constant in `core/media` that reaches the apps as a generated value) draws its placeholder and is never decoded. A contact's Lottie JSON sticker is drawn by lottie-ios or lottie-android, which only the sticker cell's one wrapper imports. The wrapper parses only `video/lottie+json` from the cached file's bytes, never a `.lottie` archive, a URL or a file path, and gives the library no image or font provider that reads anything beside that file. The core refuses a sticker file over a size cap, a Go constant in `core/media`, before any app parses it. Each app's one preparer encodes the user's media with the platform's codecs to what the chat takes. The connector, mautrix-whatsapp, still parses images in Go where its conversions need it. Of a contact's image it reads only the header, of a link-preview or location thumbnail, to learn its size. It decodes whole only an image the user sends, which may be one a contact sent them: for the thumbnail it makes of any file the user sends that is an image or carries one (a photo, a sticker, an image sent as a file, a video's thumbnail) and of a link preview's image; for a PNG or WebP photo it converts to JPEG; and for a sticker that is not a square WebP, which it pads and encodes with libwebp's encoder (go.mau.fi/webp, in both apps by proposal 0026). libwebp reads only pixels Go decoded, never a file. Each whole decode the core reaches reads the header first and refuses an image whose decoding would take more than 24 MiB (a carried mautrix-whatsapp patch, 0006), so a small image declaring a huge size takes no memory. A check fails on any product file that no checked build reads. The server drops root before it touches its data: it runs as an unprivileged user with no groups and no capabilities, which alone may open the data directory (0700) and the files it creates (0600). Each restore drill fails unless both of its servers run with no uid, gid or group of root's, no capability, a core file limit of 0 and an undumpable process, and the restored data directory holds nothing another user owns or may read. The server runs as the child of a crash monitor, Fly's process, which drops root and turns dumps off before it starts the server from its own binary; the restore drill checks both processes as it checks the server | An exploit would run beside every user's memories, other users' content then being processed, and the server's push, store and OpenAI keys; the same option applies (D2). no_new_privs is not set: it guards only exec, and product code makes one exec, the monitor starting the server's own binary after dropping root, and the image holds no setuid or file-capability program. The monitor holds the server's whole environment, and the server, as the same user, can end it, which restarts the machine, or write frames of its own to the crash pipe, which yields nothing it could not log already. **Pending** the owner: libraries that decode or store content (protobuf, the SQLite driver) use unsafe code of their own; a data race can still break Go's memory safety, and only the nightly's race-detector run looks for one, which nothing schedules yet. The bundled SQLite engine processes untrusted chat text in the app process that holds that user's network sessions and keys (T1). An engine flaw could compromise that process. Security fixes for the bundled engine ship in an app update. The platforms' decoders that parse a contact's media are C and C++, the usual target of zero-click exploits, and run in the app's process, which holds the user's network sessions and keys (T1). The owner accepts it, as every messenger carries it, and an OS update is its fix (owner, 2026-12-07). **Pending** `sending`'s media preparation: until it lands, the core still reads the header of an image the user sends in Go (`readImageSize`). **Pending** a command that sets a group photo: the connector's `convertRoomAvatar` decodes a group photo whole outside 0006, bounded only at 12000x12000 (about 550 MiB as RGBA); no command reaches it, and the one that does first hands it a square JPEG it passes undecoded or brings it under 0006 |
| T6 Push providers read content | Pushes carry nothing the server or a gateway can read (NO-4; owner, 2026-12-07). The relay rings the device at once with a doorbell that names the linked account only by the reference the core minted at random for it, and carries the network's push as it came: its body and encryption headers, copied unread and never written, which only the phone's keys open. A doorbell over its gateway's 4 KB, or a ring that fails, falls back to the queued doorbell, which carries nothing of the push, and the phone connects the account to fetch. The phone decrypts locally; no code of ours decrypts a push (RFC §5.8, §7.7) | FCM, APNs and our relay see when each push comes, its size and how often, and the device and linked account reference it is for; FCM also gets that reference as the doorbell's collapse key. The relay sees the address a push comes from, and the encryption headers the doorbell carries may tell one network's pushes from another's. A gateway keeps the push's bytes until it delivers them, so whoever keeps a copy and later takes the phone's keys (T1) can open it. **Pending** the relayed push (`notifications`' L38 ruling, whose slices are not cut): until it is built the relay drops each push unread, and no doorbell carries anything of it |
| T7 A hostile message becomes a shared memory and steers other members' suggestions | Content is treated as data; suggestions never send; the Sources sheet shows who said what | A hostile message can still become a memory other members see, and steer suggestion text, which the user reviews before sending. A hostile target, bundle message or memory can steer up to 20 model-written queries across every chat authz grants the asker, and so pull another chat's memory into an option; the bounds are authz's grant per search, the escaped quoting, the prompt's data rule and the explicit send (C104). A reply's quote is drawn from the copy its sender sent with it, as WhatsApp draws it (C150), even while the phone holds the message it quotes, so a sender can make up the quoted words and whom they name, the user included. That copy reaches no memory window: `core/store/window.go#WindowMessages` maps a part's fields one by one and none of the copy's, and `core/store/window_test.go` fails a window that holds a byte of a forged copy's words or sender. A new field mapped into a window is held to that by the test's cases alone. A delete for everyone acts as whoever sent it: neither bridgev2 (`handleRemoteMessageRemove`) nor mautrix-whatsapp checks that sender against the deleted message's sender or the group's admins, so a member's forged delete can remove another member's message from the phone and, by C10 as ME-3 now words it, delete outright every memory that cites it: nothing of them is kept to restore (owner, 2026-12-07). Carried patch 0002 extends it to a message the phone never held, whose replies then lose their copy of it; that copy reaches no window, so it only erases. **Pending** a device check of whether WhatsApp's apps honour such a delete; if not, the fix goes upstream by RFC §5.3's steps |
| T8 A committed replay fixture exposes the test number's contacts or what they wrote | Each recording is scrubbed before it is written, under a random key that is never stored, so no mapping can be reversed or linked to another recording; ids and digit runs map one to one under that key. A recording holds synthetic message secrets: each `messageSecret` becomes keyed bytes, an HMAC of the real secret under that key and one-way without it, and is key material only for a replay's opening of the edits, encrypted reactions and comments the scrubber seals again under it, with their content scrubbed. Every other sealed payload stays keyed bytes, which no replay opens: one whose original came before the recording, a poll vote, and an event's or a poll's edit. A recording, and every golden made from one, is committed only with the security engineer's dated stamp for its exact bytes (RFC §9.2): a test fails any recording under `core/networks/<network>/testdata/`, and any file under `core/replay/testdata/<network>/`, whose stamp is missing or stale. Only tests, and files that only the `recorder` build compiles, import `core/replay` (the layers analyzer), so no release build records. `check:binaries` fails on a SQLite database or write-ahead log in any file git lists, whatever its name, so a store copied off a test device or a server is never committed | **Pending** the owner: the shape survives: masked names and ids keep their length and each letter's case; filler text keeps word lengths and punctuation; mapped phone numbers and LIDs keep their digit count; times keep their offset from the recording's start, so a contact's last activity reads as hours or days before it; and an integer the scrubber leaves as structure stays as recorded. The review flags one of nine digits or more in a field off the reviewed structure list (`core/replay/testdata/structure-fields.golden`); a shorter one, or one in a listed field, passes. A golden made from a recording outside `core/replay/testdata/<network>/` is held to its stamp only by review. A store's data in another form, such as a SQL dump or a JSON export, passes `check:binaries`, and only review keeps it out. While it records, the scrubber holds each real message secret in memory to open the payloads that change its message, as whatsmeow's store holds them on disk; it never writes one |
| T9 A restore brings back a deleted account, or access that was removed | The bucket is the only backup and keeps no versions; Fly's volume snapshots are off. Any write that removes access answers only once a copy of the control database holding it is in the bucket: today a device's revocation and sign-out, a chat's unassignment, Select All turned off, and account deletion. Deletion's one transaction logs the deletion, queues its erasure and deletes the users row, whose cascade ends every session and takes the account's devices, push registrations, memberships, chats and subscriptions; the same transaction deletes the reply options built from the account's chats or memories, and its chat epochs, and control.db's WAL is truncated before the answer; a person who signs in again gets a new id. The erasure is deferred work: it closes the user's tenant file to every holder, so nothing opens or recreates it, then erases the bucket's copy before the file, and marks the deletion finished. A failed step, its context's end included, is retried. Every boot re-applies the deletion log before it serves, erasing the bucket's copy before the file, then re-queues every erasure not finished; a boot that cannot erase does not serve (RFC §7.2, §7.7). Each restore drill fails if the bucket reports versioning, or if any volume of the app has scheduled snapshots or keeps one | Losing the host and the bucket together, or a bad change the bucket has copied, loses the server's data instead of bringing any back. Memories return as devices upload again; accounts, Spaces and subscriptions are set up again (R4). Erasure reaches only the current replica location (`REPLICA`). After a move, the old location keeps its copies of control.db and of every tenant file, deleted accounts' included, until someone purges it by hand, as `server/fly.toml`'s note says; no tool or check does it, and a restore from it would bring those accounts back. No client calls account deletion yet (V4-05). The erasure can run before the deletion's answer: losing the host in that gap restores the account with its tenant file already erased. Only review keeps every opener of a tenant file on the server's one set of handles, so that closing it for erasure reaches them all. Those checks run only when a restore drill runs, not at each boot, and S3's versioning status says nothing of copies Tigris keeps of its own, which the product steward is to record (V4-12). Tigris's soft delete, set per bucket, keeps a deleted object for 7 to 90 days while it is on, and nothing reads that setting; while on, an erased account outlives ME-7's 24 hours in the bucket. A sign-out answered Unavailable has ended its session, so its retry is refused as signed out; losing the host before the next pass brings that session back, held by the device that signed out and by whoever copied its token (T10). A deletion whose control.db WAL could not be truncated still answers only once the bucket holds it, then answers Unavailable, since its retry is refused as signed out and waits for nothing; until the next checkpoint, at the latest the next boot's, that WAL keeps the frames of what the deletion took, its reply options among them. Only review and each write's own test keep a new write that removes access waiting for the bucket. A lost host is tested for a revocation and an unassignment; turning Select All off is tested only by counting its waits, and account deletion by its wait alone, until V4-06's test kills the host at each step of a deletion |
| T10 A stolen or replayed sign-in, or a stolen session, lets someone act as a user | An ID token signs in only if its provider's published key verifies it, it names that provider as its issuer and our app as its audience, it has not expired, it was issued at most five minutes before, and it carries the digest of the nonce sent beside it. Each token signs in once, so a copy taken on its way is refused, whether it comes without the nonce or after the device used it. A server restored from its backup has lost the nonces taken after its last copy, so it refuses every token issued before the restore began, on every later boot of that volume too. A session is an opaque 256-bit token that only the device holds. The server reads it in one place: the session gate, which deletes the Authorization header and digests the token before any interceptor or handler runs, on every call, SignIn's included. Every service is mounted through `api.Mount`, behind that gate: the layers analyzer refuses a generated server handler used any other way, and a test proves every mounted call but SignIn answers Unauthenticated without a session. The control database and its copy keep sessions, nonces, push endpoints' secrets and the providers' account ids only as digests, and never an ID token. A device that signs out or is revoked is refused from its next call. A production server refuses to boot with the dev provider's key or the payment bypass, and any server refuses the bypass beside Apple or Google (RFC §7.7). The server holds a request's ID token and nonce, the dev provider's key, the bucket's secret key and OpenAI's key only as `sensitive.Secret` values, which print, log and encode as [redacted], and which no other sensitive type converts to. Only the packages that check or use a credential reveal one: server/identity the ID token, the nonce and the dev key; server/llm OpenAI's key, into a request's header alone; and server/replica the bucket's key. Only server/identity, which checks a sign-in and issues its session token, may use a field the schema declares secret. SignIn, the one call admitted without a session, reads no more of a body than its schema allows: 25,848 bytes | **Pending** the owner: A revealed secret is followed through server/identity's, server/llm's and server/replica's own code, and reported wherever it may leave. Inside its one consumer (idtoken's `verify`, replica's `credentials`, llm's `authorize`), any other package's function except a log's, a print's or an error's may take it. So a write to a file or to standard error there (which the server logs as its size alone) is caught only in review. And once `authorize` writes OpenAI's key into a request's header, the key is plain text in that request, which the answer links back to. The server's one logger keeps no attribute it did not make, and logs an error's text only for a failure the server caused; a session never expires and is bound to no key on the phone, so a copy taken from the phone or read at Fly's edge works from anywhere, as that device and with nothing new in its list of devices, until the device signs out or is revoked; whoever reads a sign-in request before it reaches the server, at Fly's edge, can sign in with it first; a Google account id is the same in every app and its digest has no key, so whoever holds the control database or its copy can tell whether a Google account they know is a user (Apple's id differs per developer); the restore's refusal reads the new host's clock, as expiry and the five-minute window do, and holds only if the lost machine stopped before the restore began (RFC §7.2). Staging's payment bypass pays for every Space a dev sign-in makes there, with no end, even after it is turned off; it checks no account's own id, as RFC §7.7's will, so the server refuses it beside Apple or Google until it does. Accepted (RFC §7.7): on staging, whoever holds the dev key signs in as any dev account, never as an Apple or Google one |
| T11 A Space member reads the memories of a chat not shared with them, or keeps reading after it was unshared | One door decides every Space action: `server/authz`'s Check, inside the transaction that acts on its answer. Today those actions are creating a Space, assigning or unassigning chats and setting Select All. Check lets a member read another's memories of a chat only while both are members, the Space is paid for and the owner assigned that chat to that Space, one by one or by Select All. An assignment in one Space shares nothing through another. Unassigning, or turning Select All off, refuses the next Check from its commit, and answers once the bucket holds it (T9). GetState shows a member their Spaces' members and only their own assignments. The queries that read `space_members` or `space_assignments` are generated into `server/authz/internal/gen`, so Go's internal rule refuses to build any package outside `server/authz` that calls one. `tools/lint/door` fails a query of any sqlc.yaml entry over control.db but the door's that SQLite, preparing it on the migrated control.db, reports reading either table, by a join, a subquery, a view or a RETURNING clause. A query that writes that table, holds no SELECT and returns no rows passes. It also fails a view or trigger of control.db that names either table. The `guardedtable` analyzer fails a string constant in product code outside `server/authz` that names either, in any case, after Go folds concatenated constants; tests and generated files are exempt, and `gen/` folders hold only generated files (tools/cmd/generate) (RFC §7.6). Who is funded is decided once: Check, and GetState's `funded` through Spaces, read the one Funding query, whose paid test is the only one, and each of its rows says by a column, `of_space`, whether it is a Space's own or a chat's, so no chat key stands in for Select All. Check and Spaces read the clock themselves, and no exported path takes an instant, so no caller picks the moment a Space counts as paid. A Grant carries the instant Check decided at, which only Check sets, and the handlers stamp their writes with it. GetState's ETag digests the whole answer, so a paid period's end, which bumps no version, still changes it, and the answer's max-age ends no later than that period | **Pending** the owner: no call reads memories yet, and only review will make the one that does (V2-19) ask Check before it opens another user's file. The checks read queries and code as written. They miss SQL built at run time, or read from a file, and an sqlc entry that names control.db's schema other than as `server/store/control`. controldb's writes that grant membership, assignment or Select All can be called from any package; until V2-29, only review keeps them behind Check. Such a write's row count, or AddMember's constraint error, tells its caller whether the row was there. A read already running when an unassignment commits finishes with what it read. A Grant's Space, Role and SelectAll are exported, so any package can write one, with a zero instant; no product function takes a Grant as input, and only review keeps a forged one out until V2-29 makes the guarded writes require one. `space_assignments.chat_key` has no CHECK: only the API's 64-hex rule for a chat key and AssignChat, its one writer, keep a malformed key out, and such a key would fund no chat but itself |

Accepted by the owner, outside the table: OpenAI sees the raw text and media of chats in a Space, and keeps them under
its retention (NF-2) [C81, C157]; TLS ends at Fly's edge, so Fly's proxy carries content in transit to our server [D2].

The security engineer owns this table and its tests.

## The owner's UI rules

These override a platform default [C139]. D13 proposes R-1, R-3, R-5, R-9 and C151's back swipe as system defaults
instead: each is shown to the owner at G3 or G4 with evidence, and changes only on the owner's word.

| Rule | What |
| --- | --- |
| R-1 | A raised surface (list group, card, incoming bubble) is lighter than what it sits on, in light and dark, on both platforms; a sheet holding groups takes the page tone, and its groups are lighter. |
| R-2 | Greys the app picks are pure greyscale on both platforms; system bars, menus, alerts and the keyboard keep their own. |
| R-3 | On iOS every control the app draws that floats above the background is Liquid Glass: buttons (the primary in tinted glass), chips, pills, inputs, and the composer's attach, field and send as three shapes. List rows, background surfaces, bubbles with their suggestion rows, and profile pictures are not; the timeline runs under the top bar into a progressive blur [C137]. Suggestion rows count as the bubble (the orchestrator's reading, which the owner kept: "Agent calls"). |
| R-4 | Each screen has one primary action, always drawn prominent. |
| R-5 | Single choice is a radio on both platforms. Multiple choice is a leading round check on iOS and a checkbox on Android. |
| R-6 | One search field look per platform (48 dp on Android). On list screens it sits under the title, above any filter pills; a picker puts it after the picked chats and help text, above Select All. |
| R-7 | Filters such as Spaces are horizontally scrolling pills, the add button last, never tabs or a segmented control; a selected pill takes the accent fill. |
| R-8 | On a pushed page, back is the system's chevron alone, without the previous title. |
| R-9 | No app-drawn shadows. Sheets dim what is behind them. System menus keep their own look; the iOS long-press preview drops its shadow if the system allows, and otherwise the system menu stays. |
| R-10 | Explanations in flows sit in callouts. |
| R-11 | Icons are sized by the text beside them: an icon beside words is 1em of those words and grows with them; an icon on its own (icon buttons, bars, a row's leading glyph, hero) takes one standalone size per platform and grows with text. Never per screen. |
| R-12 | Both platforms share each screen's structure; they differ only in platform conventions. |
| R-13 | A profile header carries its actions as buttons under the photo, on both platforms. |

## Licence obligations

mautrix-whatsapp and mautrix-meta are AGPL-3.0, and whatsmeow needs a GPL-3.0 library, so every way of building the
app ships a GPL-family app. The route (publish the source on distribution, or seek an exception) is the owner's, before
any external distribution, with legal advice on the App Store's terms [D9]. The security engineer keeps the record
these lines rely on, and the release check for each, in [`third_party/LICENSING.md`](../third_party/LICENSING.md).
Until the route is settled:

- **L01** Record each connector and library's exact revision, licence, notices and exceptions when it is adopted or
  bumped, and every file copied from upstream or changed, when that happens.
- **L02** Rely on no embedding exception granted to Beeper or Element; document any grant of our own before use.
- **L03** Find the source to disclose at the real boundary of the combined work, never by assuming a folder apart.
- **L04** Published source uses placeholders: never user data, sessions or production secrets.
- **L05** Builds stay internal until the release review; review earlier if integration creates a network-use or
  recipient obligation.
- **L06** Choose no blanket first-party licence, and publish nothing on the owner's behalf [C79].
- **L07** Change no architecture only to claim a licence boundary.
