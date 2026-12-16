import CoreClient
import SwiftUI

/// ContentSwitch owns the app's motion (RFC 6.4), beside ScrollGlide, which glides a scroll view. It shows the content
/// for a value, and when the value changes the old content leaves and the new one enters on the tokens' springs. Lint
/// bans animation everywhere else, so a screen that changes what it shows (a placeholder becoming its content, the
/// reply sheet becoming its strip) says so with a ContentSwitch. Reduce Motion turns every switch into a fade. The
/// system animates its own controls, and a list's rows move by moveRows, so neither comes through here.
public struct ContentSwitch<Value: Hashable, Content: View>: View {
    /// How the new content arrives.
    public enum Motion: Sendable {
        /// It fades in over the old, which fades out: the same thing, now arrived (C146).
        case fade
        /// It rises from below as it fades in, and the old one fades: something new taking the place.
        case rise
    }

    private let value: Value
    private let motion: Motion
    private let content: (Value) -> Content
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    public init(_ value: Value, motion: Motion = .fade, @ViewBuilder content: @escaping (Value) -> Content) {
        self.value = value
        self.motion = motion
        self.content = content
    }

    public var body: some View {
        ZStack {
            content(value)
                .id(value)
                .transition(transition)
        }
        .animation(animation, value: value)
    }

    private var effective: Motion { reduceMotion ? .fade : motion }

    private var transition: AnyTransition {
        switch effective {
        case .fade: .opacity
        case .rise: .asymmetric(insertion: .move(edge: .bottom).combined(with: .opacity), removal: .opacity)
        }
    }

    private var animation: Animation {
        switch effective {
        case .fade: .spring(Tokens.Motion.effectsDefault)
        case .rise: .spring(Tokens.Motion.spatialDefault)
        }
    }
}

#if DEBUG
    /// A placeholder bubble that becomes its message, as the catalogue shows it: both states, side by side, since a
    /// snapshot shows no motion.
    struct ContentSwitchBoard: BoardSource {
        var board: Board {
            Board(page: .conversation) {
                Sample("Before: a placeholder at its final size") {
                    ContentSwitch(false) { arrived in message(arrived) }
                }
                Sample("After: the content, faded in over it") {
                    ContentSwitch(true) { arrived in message(arrived) }
                }
            }
        }

        @ViewBuilder private func message(_ arrived: Bool) -> some View {
            Group {
                if arrived {
                    Bubble(.makeSample("A message of a few words", fromMe: true), time: "09:41")
                } else {
                    BubbleSkeleton(mine: true)
                }
            }
            .padding(.horizontal, Tokens.Layout.screenMarginList)
        }
    }

    #Preview("ContentSwitch") { ContentSwitchBoard() }
#endif
