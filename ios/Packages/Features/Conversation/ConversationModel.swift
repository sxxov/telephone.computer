import CoreClient
import DesignSystem
import Observation

/// ConversationModel holds one chat as the core streams it: the row its bar draws, and its newest page of messages in
/// the feed its timeline shows. It holds the composer's words until a send takes them. Its view runs it while it shows,
/// so both of the core's subscriptions end with the view (RFC 6.3).
///
/// It also holds the reply to a message with suggestions (SU-3) while the person makes it: which message, whether its
/// sheet shows or has shrunk into the strip, Ask's words and Ask's answer. The message's own options stay on its row,
/// read from the feed, so the reply ends the moment the row loses them or leaves the window.
@Observable
final class ConversationModel {
    let feed = TimelineFeed<TimelineRow>()
    /// The chat's row, once its first update is in; nil before it, and once the chat is gone.
    private(set) var chat: ChatRow?
    /// Set once either stream has failed. What they gave stays, and the screen says it stopped.
    private(set) var failed = false
    var composerText = ""
    /// Why the last send wrote nothing, until the person has read it.
    var unsent: Unsent?
    /// The reply the person is making to a message with suggestions, while they make it.
    private(set) var reply: Reply? {
        didSet {
            let before = oldValue?.shown == .sheet ? oldValue?.key : nil
            if before != sheetKey {
                feed.refresh(Set([before, sheetKey].compactMap { $0 }))
            }
        }
    }
    /// The reply sheet's Ask words. Once they rest for `Motion.askPause`, Ask asks the core for options from them.
    var askWords = "" {
        didSet { if askWords != oldValue { startAsking() } }
    }
    /// The Ask under way for the newest words, which newer words cancel.
    @ObservationIgnored private(set) var asking: Task<Void, Never>?
    /// Where Ask stands for the newest words.
    private var asked = Asked.idle
    /// The words a tap on an option last put in the composer, which a tap on another may replace (SU-5).
    private var inserted: String?
    /// Set while a send waits on the core, so a second tap cannot send the same words twice.
    private var sending = false
    private let core: any CoreAPI
    private let chatKey: String
    /// Waits as long as it is given, or throws once its task is cancelled: Ask's pause.
    private let pause: @Sendable (Duration) async throws -> Void

    init(
        core: any CoreAPI, chatKey: String,
        pause: @escaping @Sendable (Duration) async throws -> Void = { try await Task.sleep(for: $0) }
    ) {
        self.core = core
        self.chatKey = chatKey
        self.pause = pause
    }

    /// What the conversation's foot shows, from what the source allows in this chat.
    var foot: Foot {
        guard let chat else { return .waiting }
        guard chat.capabilities.send else { return .readOnly }
        return .composer(attach: chat.capabilities.attach)
    }

    /// Observes the chat's row and its timeline together, until the view goes or both streams end.
    func observe() async {
        async let row: Void = observeChat()
        async let timeline: Void = observeTimeline()
        _ = await (row, timeline)
    }

    /// Sends the composer's words, as the reply to the message the strip or sheet shows, if any. A queued send takes
    /// them out of the field, leaving what was typed while the core answered, and ends the reply; a refused one keeps
    /// them and the reply, and says why.
    func send() async {
        let words = composerText
        guard await submit(words, replyingTo: reply?.key ?? "") else { return }
        if composerText.hasPrefix(words) {
            composerText.removeFirst(words.count)
        }
    }

    /// Sends an option's words from its own Send, leaving the composer's words as they are. It is the reply to the
    /// message whose row has key only while the strip or sheet shows that reply: the strip is the only reply indicator,
    /// so a send quotes no message the person cannot see quoted.
    func send(_ words: String, answering key: String) async {
        await submit(words, replyingTo: reply?.key == key ? key : "")
    }

    /// Puts an option's words in the composer, replacing what is there only when it is empty or holds the words of an
    /// earlier tap: words the person typed stay (SU-5). Nothing is sent.
    func insert(_ words: String) {
        guard composerText.isEmpty || composerText == inserted else { return }
        composerText = words
        inserted = words
    }

    /// Opens the reply sheet on the message whose row has this key, with an empty Ask.
    func openReply(to key: String) {
        if reply?.key != key {
            endReply()
        }
        reply = Reply(key: key, shown: .sheet)
    }

    /// Shrinks the reply sheet into the reply strip.
    func shrinkReply() {
        reply?.shown = .strip
    }

    /// Opens the reply sheet again from the strip.
    func growReply() {
        reply?.shown = .sheet
    }

    /// Ends the reply: the strip's Close, a queued send, or its row losing its suggestions or leaving the window.
    func endReply() {
        reply = nil
        askWords = ""
    }

    /// The row of the message replied to.
    var replyRow: TimelineRow? {
        guard let reply else { return nil }
        return feed.rows.first { $0.key == reply.key }
    }

    /// The options the reply sheet shows: Ask's for words that rest, else the row's own; nil while they arrive.
    var replyOptions: [ReplyOption]? {
        switch asked {
        case .asking:
            return nil
        case .answered(let options):
            return options
        case .idle:
            guard case .ready(let ready) = replyRow?.suggestions else { return nil }
            return ready.options
        }
    }

    /// The key of the row whose reply sheet is open, which its cell draws as a plain bubble while the sheet takes over
    /// from its suggestion group (SU-3); nil while no sheet is open, the strip included.
    var sheetKey: String? { reply?.shown == .sheet ? reply?.key : nil }

    /// How many options the strip counts: the sheet's.
    var replyCount: Int { replyOptions?.count ?? 0 }

    /// Hands the core words to send, guarded so a second tap cannot send while it answers, and ends the reply once
    /// they are queued. It reports whether they were.
    @discardableResult private func submit(_ words: String, replyingTo key: String) async -> Bool {
        guard !sending else { return false }
        sending = true
        defer { sending = false }
        do {
            switch try await core.send(SendRequest(chatKey: chatKey, text: words, replyToKey: key)) {
            case .queued:
                endReply()
                return true
            case .refused(let refused):
                unsent = .refused(refused.reason)
            }
        } catch {
            unsent = .failed
        }
        return false
    }

    /// Asks again for the newest Ask words, once they rest for `Motion.askPause`: newer words cancel the wait, and an
    /// answer for words that are no longer the newest is dropped. Empty words show the row's own options again.
    private func startAsking() {
        asking?.cancel()
        let words = askWords
        guard let key = reply?.key, !words.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
            asking = nil
            asked = .idle
            return
        }
        asking = Task {
            do {
                try await pause(Tokens.Motion.askPause)
            } catch {
                return
            }
            asked = .asking
            let answer = try? await core.ask(AskRequest(chatKey: chatKey, messageKey: key, words: words))
            guard askWords == words, reply?.key == key else { return }
            switch answer {
            case .options(let options):
                asked = .answered(options.options)
            case .unpaid, .unshared, nil:
                // The row's own options stand: a Space with no AI or a chat it no longer holds leaves Ask nothing
                // of its own, and a failure is no reason to hide what the row has.
                asked = .idle
            }
        }
    }

    /// Ends the reply once its row has lost its suggestions or left the window (SU-5, C12).
    private func endReplyIfItsRowIsGone() {
        guard let reply else { return }
        if feed.rows.first(where: { $0.key == reply.key })?.suggestions == nil {
            endReply()
        }
    }

    private func observeChat() async {
        var rows: [ChatRow] = []
        do {
            for try await update in core.observeChat(ObserveChatRequest(chatKey: chatKey)) {
                update.apply(to: &rows)
                chat = rows.first
            }
        } catch {
            failed = true
        }
    }

    /// The window never moves here: it is the newest page, which a send or an arrival changes in place.
    private func observeTimeline() async {
        let request = ObserveTimelineRequest(chatKey: chatKey, limit: UInt32(Tokens.Count.timelinePage))
        do {
            for try await update in core.observeTimeline(request) {
                feed.send(update)
                endReplyIfItsRowIsGone()
            }
        } catch {
            failed = true
        }
    }
}

extension ConversationModel {
    /// A reply to a message with suggestions: its row's key, and whether its sheet shows or has shrunk into the strip.
    struct Reply: Hashable {
        let key: String
        var shown: ReplyShown
    }

    /// Where a reply shows: its sheet, or the strip the sheet shrinks into.
    enum ReplyShown: Hashable {
        case sheet
        case strip
    }

    /// Where Ask stands for its newest words.
    private enum Asked {
        /// No words to ask with, or their ask failed or was refused: the sheet shows the row's own options.
        case idle
        /// The words rested, and the core has not answered yet: the sheet's slots are arriving.
        case asking
        /// The core's options for the words.
        case answered([ReplyOption])
    }

    enum Foot: Equatable {
        /// The chat's row is not in yet, so what the source allows is unknown.
        case waiting
        /// The composer, with Attach while the source takes files here.
        case composer(attach: Bool)
        /// The source takes no message from this account here.
        case readOnly
    }

    /// Why a send wrote nothing.
    enum Unsent: Equatable {
        /// The core refused it, for the reason it gives.
        case refused(SendRefusal)
        /// The core did not answer.
        case failed
    }
}
