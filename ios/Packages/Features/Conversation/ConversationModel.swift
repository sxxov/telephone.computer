import CoreClient
import DesignSystem
import Observation

/// ConversationModel holds one chat as the core streams it: the row its bar draws, and its newest page of messages in
/// the feed its timeline shows. It holds the composer's words until a send takes them. Its view runs it while it shows,
/// so both of the core's subscriptions end with the view (RFC 6.3).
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
    /// Set while a send waits on the core, so a second tap cannot send the same words twice.
    private var sending = false
    private let core: any CoreAPI
    private let chatKey: String

    init(core: any CoreAPI, chatKey: String) {
        self.core = core
        self.chatKey = chatKey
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

    /// Sends the composer's words. A queued send takes them out of the field, leaving what was typed while the core
    /// answered; a refused one keeps them and says why.
    func send() async {
        guard !sending else { return }
        sending = true
        defer { sending = false }
        let words = composerText
        do {
            switch try await core.send(SendRequest(chatKey: chatKey, text: words)) {
            case .queued:
                if composerText.hasPrefix(words) {
                    composerText.removeFirst(words.count)
                }
            case .refused(let refused):
                unsent = .refused(refused.reason)
            }
        } catch {
            unsent = .failed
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
            }
        } catch {
            failed = true
        }
    }
}

extension ConversationModel {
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
