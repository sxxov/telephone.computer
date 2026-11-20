# Decisions

The decisions in force, one sentence each. A superseded row is deleted, never chained, and its id is never reused; a
new decision takes the next id, from C159. The text of every retired row is in the local git tag `archive/2026-11`
(`git show archive/2026-11:docs/requirements/decisions.md`). Product detail lives in [product.md](product.md), and
the architecture in [the RFC](architecture/rfc-v3.md), whose §16 overrides any older row.

**Kinds** ([RFC §11.6](architecture/rfc-v3.md#116-decisions-and-proposals)), and each row's kind, were ratified by the
owner on 2026-11-03 ("Ratify as proposed"):
- **product**: owner-locked. It changes only on the owner's word.
- **engineering**: changes through a proposal with evidence; the owner is told, not asked, unless it costs money.
- **process**: how agents work. It changes through a proposal, like engineering.
- **authorization**: spend, accounts and publication. Only the owner grants or withdraws it.

**Source** says who decided: the owner; a default the owner locked with the RFC on 2026-11-02 ("default"); or an agent,
whose call awaits the owner. "Also" lists retired rows whose content the row now carries.

## Product

| Id | Kind | Decision | Source |
| --- | --- | --- | --- |
| C28 | product | iOS 26+ and Android phones (tablets later) release together, once the `docs/product.md` checklist passes on real devices on both platforms (G5) with D9's status stated. | Owner; release criteria: default, 2026-11-02. Also C01, C50 |
| C60 | product | Malaysia comes first: the UI is in English, and understanding, replies and search work in English, Chinese (one- and two-character searches included) and Malay. | Owner. Also C14, C105 |
| C113 | product | The product is always called telephone.computer, never "telephone" alone (`computer.telephone.*` in reverse-DNS ids, `telephone-computer` in slugs). | Owner, 2026-10-11 |
| D6 | product | WhatsApp releases first; Instagram and Messenger are first-class networks with the same layer, UI, tests and parity bar and release after WhatsApp v1, and nothing may be WhatsApp-shaped, because more mautrix networks will follow. | Owner, 2026-11-02. Also C14 |
| C156 | product | v1 sends text, files, images, videos, audio messages recorded in the app and reactions, and has new chat (from a compose button at the top right of Chats), edit, delete for everyone, typing indicators, pins and archives in the list order, and the display of everything the connector converts; creating polls, status and communities, and sending stickers, locations and contacts, come after v1, read receipts follow the source account's privacy setting, and calls are out of scope. | Owner, 2026-11-02; compose, stickers, locations and contacts: owner, 2026-11-03. Also C09 |
| C150 | product | The chat behaves exactly like the source app with the AI on top: one timeline in time order with sends in place from the tap, the user's messages from any device shown as theirs, ticks, quotes, reactions with any emoji, the source's names, order and unread counts live, all history with no unapproved cap, WhatsApp's motion, one draft per chat across Space views, and media fetched on demand into a cache the user can clear; where the spec is silent, WhatsApp on iOS is the reference. | Owner, 2026-10-29. Also C56, C59, C122 |
| C151 | product | A left-to-right drag on any message, incoming or own, replies, and going back is only the system's far-left edge swipe, app-wide; the swipe quotes the message and raises the keyboard, never the AI reply sheet. | Owner, 2026-10-29; the reply-sheet clause: the orchestrator's, kept by the owner, 2026-11-03 |
| C146 | product | Nothing visible jumps: what the phone already has shows at once, and only what is still arriving shows a placeholder at its final size. | Owner, 2026-10-28. Also C145 |
| C92 | product | Chats, suggestions and memory marks change on screen as events arrive, never because the user refreshed or a screen polled. | Owner, 2026-10-06 |
| D4 | product | Every network goes through mautrix bridgev2, used as designed through a purpose-built Matrix side, so the UI has one layer and one target, and upstream bugs are fixed upstream. | Owner, 2026-11-02. Also C74 |
| C76 | product | WhatsApp links with a phone number and a pairing code, guided over WhatsApp while it pairs (the iOS guide awaits the owner, O-8); Instagram and Messenger link on the provider's own login page inside the app. | Owner, 2026-09-29 and 2026-10-17. Also C132 |
| C130 | product | Network risk follows Beeper: sends are human-paced, one chat at a time and never bulk, scheduled or agent-driven; a ban or checkpoint stops sync with no automatic re-pairing; users are reminded every 12–14 days to open WhatsApp on the primary phone; Meta login is for personal accounts; the official app stays the fallback; and the linked-device name and any "unofficial" notice match Beeper's. | Owner, 2026-10-17; Beeper as the benchmark: owner, 2026-11-02 |
| C155 | product | By default a chat keeps the history its source sends, with no cap; per chat, the user can switch to full sync from the history ring, whose arms count this chat's messages, or from Study mode, and a large chat first confirms the Space memory-import credits it will use. | Owner, 2026-11-02; the ring's reading: owner, 2026-11-03 |
| C153 | product | Every server AI feature needs an active Space; Remember this in a chat that is in no Space offers to add the chat to one. | Owner, 2026-11-02 |
| C10 | product | Memories are immutable and cite their sources: a newer memory supersedes an older one, and a source edit or delete invalidates only the memories that cite it, an edit regenerating them. | Owner. Also C06, C33, C51 |
| C86 | product | Extraction keeps a date without a time as a date with the time unspecified, and gives a time an instant only when the source states its timezone. | Owner, 2026-09-30. Also C87 |
| C25 | product | The memory import covers a chat's whole history on the phone in bounded, resumable steps the user can pause, resume or cancel, with live messages always first and coverage reported honestly. | Owner; pausing from C134 |
| C24 | product | A model flags messages worth a reply and the flag never clears; only the source's explicit reply links count as replies, and a real reply shows before the suggestions. | Owner. Also C47 |
| C104 | product | Each replyable message gets three suggested replies per Space, generated together from the memories its members share and common to all of them; tapping one fills the composer, sending is always explicit, and Ask regenerates three options private to the asker and never cached, the composer having no refine button. | Owner, 2026-10-09; Ask: default, 2026-11-02; no refine button: the orchestrator's, kept by the owner, 2026-11-03. Also C18, C20, C39, C40, C42, C45 |
| C127 | product | Beyond the source app, the app adds a memory mark on messages, Remember this, deleting one memory and clearing a chat's memories, search within a chat, opening a chat in its source app, and a gallery of media, links and docs. | Owner, 2026-10-17 |
| C81 | product | OpenAI is the only model provider, with `gpt-6-luna` for reasoning, and it sees the raw text and media of chats in a Space under its standard API retention (C157), while data residency is still the owner's to decide. | Owner, 2026-09-30; retention: owner, 2026-11-03. Also C05, C83 |
| C143 | product | When OpenAI's spend limit refuses work, nothing accepted is lost, and the work resumes by itself soon after the owner raises the limit. | Owner, 2026-10-27 |
| C46 | product | All is the one free view, local and undeletable; a Space is always paid and created new, never converted from a filter. | Owner, 2026-10-16. Also C125, C128 |
| C12 | product | Raw chats and sending stay private to their owner, who assigns chats to Spaces (a chat may be in several, and Select All takes in future chats until one is deselected); members read the memories of assigned chats (a memory only when every chat it cites is assigned), never raw messages, the memories stay their owner's, and unassigning revokes access at once. | Owner. Also C15, C16, C17, C31, C35, C44, C55 |
| C48 | product | The oldest Space a chat is assigned to funds its memory processing, other Spaces reuse those memories with no second charge, and All shows the funding Space's suggestions. | Owner; All: default, 2026-11-02 |
| C08 | product | One user is one tenant; a Space's roles are owner, admin and member, managed on a native Space detail screen (members, roles, remove, transfer ownership), where owner and admins invite, accept or decline join requests and remove members, admins see usage and seats without changing the plan, only the owner, who holds the store subscription, changes roles or the plan, and before a transfer the owner is told that the new owner must subscribe and the old subscription be cancelled, the Space running through the current period. | Owner; member management: default, 2026-11-02; role rights: a default the owner delegated (Q16); join requests and billing roles: owner, 2026-11-03 |
| C138 | product | Invitations go by email when a Space is created or its plan activates, match the email the invitee signs in with, and can be shared as a link with which anyone can ask to join, within the plan's seats; an invitation is for one Space, expires and can be revoked, and there are no invitation codes. | Owner, 2026-10-18 and 2026-10-19; "ask to join": mock-up v5 (C127), confirmed 2026-11-03; invitation limits: a default the owner delegated (Q16) |
| C134 | product | Spaces are sold only through the App Store and Google Play ("Native only + SBP": Apple's Small Business Program), one subscription per Space: Personal (1 seat, 50,000 memorised messages a month, US$20), Team (10, 1,000,000, US$200), Company (100, 5,000,000, about US$1,000, or US$999.99 where a store caps it) or Enterprise by contact; seats cap members (a downgrade keeps them and blocks joins), a new Space gets a one-time import gift of 10,000 messages a seat, the history import pauses itself at the gift plus 50% of the month's messages, and memorising stops without loss when the month runs out. | Owner, 2026-10-17. Also C129 |
| C49 | product | A Space that stops paying pauses its AI and sharing, and 30 days later its membership and suggestions are deleted, while members' memories stay. | Owner. Also C38 |
| C126 | product | Sign-in is with Apple or Google only (Apple's web flow on Android, once the Apple account exists); deleting an account re-confirms with the same provider, erases its data, and is blocked while the person owns a Space until they transfer or delete it. | Owner, 2026-10-16; Android and Space-owner clauses: default, 2026-11-02. Also C06 |
| C54 | product | Several phones can use one account from launch, each linked directly to the source network and each notified, and each message becomes memories once, whichever phone uploads it. | Owner; at launch: default, 2026-11-02. Also C52 |
| C154 | product | Every message notifies as the source app would, honouring the source's mute (on iOS, muted chats stay silent only with the filtering entitlement, D7), in the background on both platforms through content-free pushes, after which the phone fetches and decrypts locally; a notification shows sender and preview by default, with a switch per device, and "Needs a reply" is a marker, not a filter. | Owner, 2026-11-02. Also C36, C61, C123 |
| C137 | product | Each platform follows its current design language, iOS 27 with Liquid Glass and Android Material 3 Expressive, through system components wherever they exist, with light and dark following the system; the mock-ups guide content and flow, not pixels, and on iOS every floating interactive control is Liquid Glass. | Owner, 2026-10-17 to 2026-10-28; C147's reading of suggestion rows and of Android: the orchestrator's, kept by the owner, 2026-11-03. Also C132, C147 |
| C135 | product | The app has no brand colour: system components keep the platform's colours, and where the app picks one it uses a high-contrast neutral (near-black on white, near-white on black) and pure greys, keeping colours that carry meaning and Space icons' own colours; a person's own messages are the near-black accent in light mode and a mid-dark grey with light text in dark mode. | Owner, 2026-10-17 and 2026-10-27. Also C144 |
| C139 | product | The owner's UI rules R-1…R-13 (in `docs/product.md`) apply over platform defaults, and the Android chat list keeps its rounded container. | Owner, 2026-10-21 |
| D13 | product | The UI rules that fight system components (R-1, R-3, R-5, R-9 and C151's back swipe) are proposed as system defaults, each shown at G3 or G4 with evidence and changed only on the owner's word. | Default, 2026-11-02 |
| C131 | product | First run never fails silently: every wait has a time budget, past which the screen says why and what to do, and its progress survives the app being killed. | Owner, 2026-10-17 |
| C157 | product | Privacy copy says only what the system does: logins and chat history stay on the phone, chats being memorised are processed on our servers, which keep no copy, and by OpenAI, whose standard API retention the copy states, and a callout says that our servers never store or log messages and that we are working towards zero data retention at OpenAI, with no date promised. | Owner, 2026-10-18; retention and the callout: owner, 2026-11-03. Also C136 |
| C21 | product | Source sessions, keys and raw history stay on the phone; the server holds no source credential beyond push registrations, and raw content reaches it only to make memories, never to disk, logs, error reports, analytics, queues or backups. | Owner. Also C22, C97 |
| D2 | product | Raw content is handled in the server's request memory under RFC §7.4's enforced rules instead of a VM per job, accepting the residual risk stated in RFC §2.1 (T4, T5); process-per-request is the hardening option. | Owner, 2026-11-02 |
| C102 | product | Data on the phone relies on the OS's data protection, with no app-level database encryption. | Owner, 2026-10-09 |

## Engineering

| Id | Kind | Decision | Source |
| --- | --- | --- | --- |
| D1 | engineering | The apps are native, SwiftUI and Compose, with behaviour written once in the Go core; G3 chooses the iOS list implementation, not whether to go native. | Owner, 2026-11-02 |
| D3 | engineering | The server is one machine with a SQLite file per tenant (physical separation, single-host availability) until real load; Postgres with RLS is the HA alternative. | Owner, 2026-11-02 |
| D5 | engineering | Bounded context bundles replace live context calls to the phone, gated by evals. | Owner, 2026-11-02 |
| D15 | engineering | The calendar store is dropped, and C86's date rules stay in extraction. | Default, 2026-11-02 |
| D16 | engineering | The mutability convention is dropped. | Default, 2026-11-02 |
| D18 | engineering | The server runs in Fly's `sin`, the region nearest Malaysian users, instead of `nrt`. | Default, 2026-11-02; confirmed by the owner, 2026-11-03 |
| C158 | engineering | A value a connector carries reaches core/bridge through a mautrix-go type, never a key private to one connector or patch. | Chief architect, 2026-11-16 (V2-88's ruling) |

## Process

| Id | Kind | Decision | Source |
| --- | --- | --- | --- |
| C152 | process | The v3 RFC is accepted and locked: it supersedes plan064 and the v1 operating model, and changing it needs a proposal, or the owner's word for product and spend. | Owner, 2026-11-02 |
| D10 | process | Plans 000–064, the ledger and superseded decisions move to the git tag `archive/2026-11` and out of the tree; decisions are current-only and typed, with kinds the owner ratifies. | Default, 2026-11-02; kinds ratified: owner, 2026-11-03 |
| D17 | process | Agents may make preparatory refactors of up to about 300 changed lines without asking; larger ones need an in-session proposal. | Default, 2026-11-02 |
| D11 | process | The full L0–L4 suite (at most 5 minutes) runs per merge batch under a machine lock, device journeys run nightly, and a private CI push waits for the owner. | Default, 2026-11-02 |
| C142 | process | No UI reaches the owner until the art director has passed it, and only critical and major findings block; minor ones go to a backlog the owner reviews. | Owner, 2026-10-27 and 2026-10-28. Also C148 |
| D12 | process | The art-director gate (C142) applies per flow and to changed snapshots, not per card. | Default, 2026-11-02 |

## Authorization

| Id | Kind | Decision | Source |
| --- | --- | --- | --- |
| C79 | authorization | Agents may stage and commit locally; publishing or pushing any repository needs the owner. | Owner, 2026-09-30 |
| C133 | authorization | Staging on Fly is authorized at about US$19–26 a month, watched against US$30 and not a hard cap, mirroring production's deployment decisions and using the owner's OpenAI key with no app-side cap; agents use the owner's own logins on this Mac, never sign in for the owner, and never touch other apps or databases. | Owner, 2026-10-17 and 2026-10-27 |
| C141 | authorization | Production may be provisioned and paid for on Fly (about US$19–21 a month), with OpenAI paid by use and bounded only by the OpenAI project's spend limit, which the owner sets. | Owner, 2026-10-27 |
| C110 | authorization | Android push uses FCM through the owner's Firebase project, its messaging only, with credentials kept out of git. | Owner, 2026-10-11 |
| C111 | authorization | Sentry may be used, scrubbed, on its free tier for the server and the apps; going beyond the free tier needs the owner's spend approval. | Owner, 2026-10-11 |
| D7 | authorization | The Apple Developer Program is bought at the end of development, once everything else is verified; iOS notifications are designed to work without the filtering entitlement, which is decided then from the wrong-doorbell rate measured on Android. | Owner, 2026-11-02 |
| D8 | authorization | One test number, the one with staging's Space payment bypass (never production), runs WhatsApp as the primary on a dedicated Android emulator, and our apps link to it as companions; a second number is added only if cases need messages from another person; and tests send only clearly labelled synthetic messages. | Owner, 2026-11-02; the bypass: owner, 2026-10-29; synthetic only: owner, 2026-10-06. Also C90 |
| D9 | authorization | The licence route for a GPL-family app (publish the source on distribution, or seek an exception) is the owner's before any external distribution, and until then every build stays internal. | Owner. Also C63, C75 |
| D14 | authorization | Staging pilot data is discarded, every schema squashes to a fresh baseline, and the owner re-pairs at cutover. | Default, 2026-11-02 |

## Retired ids

**Folded.** The content of these retired rows lives on in the row shown, so cite that row: C01, C50 → C28; C05, C83 →
C81; C06 → C10, C126; C09 → C156; C14 → C60, D6; C15, C16, C17, C31, C35, C44, C55 → C12; C18, C20, C39, C40, C42,
C45 → C104; C22, C97 → C21; C33, C51 → C10; C36, C61, C123 → C154; C38 → C49; C47 → C24; C52 → C54; C56, C59, C122 →
C150; C63, C75 → D9; C74 → D4; C87 → C86; C90 → D8; C105 → C60; C125, C128 → C46; C129 → C134; C132 → C137, C76;
C136 → C157; C144 → C135; C145 → C146, C104; C147 → C137; C148 → C142.

Every other id up to C152 was superseded; the owner confirmed dropping C100, C101, C115, C118 and C140 (the one-command
deploy) on 2026-11-03.
