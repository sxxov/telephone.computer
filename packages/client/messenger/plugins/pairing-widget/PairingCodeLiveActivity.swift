import ActivityKit
import SwiftUI
import WidgetKit

// The Live Activity for WhatsApp's pairing code (plan064 M11, mock-up
// FTUE05d): the code and one step line in the Dynamic Island (compact,
// minimal and expanded) and on the Lock Screen, which phones without a
// Dynamic Island show as a banner. It starts from the app's foreground when
// the code is issued and ends on linked, expiry or cancel. The activity cannot
// reach the network and takes no taps of its own: any tap opens the screen
// that waits for the code (widgetURL).
//
// Type follows the system's text styles, and the few sizes that sit around
// text scale with it (@ScaledMetric), so the activity honours Dynamic Type.
// The colours and the app's icon are read from the extension's asset
// catalogue, which has a dark variant of each.
// PairingCodeAttributes.swift and the asset catalogue are written beside this
// file by plugins/ios-pairing-live-activity.cjs.

@main
struct PairingCodeWidgetBundle: WidgetBundle {
  var body: some Widget {
    PairingCodeLiveActivity()
  }
}

// The app's teal tint (ui.md) and the colour of text on it, from the asset
// catalogue: each has a light and a dark value.
private let appTint = Color("AppTint")
private let onAppTint = Color("AppOnTint")
// Where a tap goes: the screen that waits for the code (the app's link route
// for WhatsApp, with its scheme). It names no code.
private let openApp = URL(string: "telephone-computer://onboarding/whatsapp")
// The one step line, as the mock-up words it.
private let stepLine = "WhatsApp › Linked devices ›\nLink with phone number instead"

/// What the activity says: the code, or a finished state without one.
private enum Face {
  case code(String)
  case linked
  case expired

  init(_ state: PairingCodeAttributes.ContentState, isStale: Bool) {
    switch state.phase {
    case .linked: self = .linked
    case .expired: self = .expired
    // The system marks a showing activity stale at the countdown's end, even
    // while the app is suspended and cannot update it.
    case .showing: self = isStale ? .expired : .code(state.code)
    }
  }
}

struct PairingCodeLiveActivity: Widget {
  var body: some WidgetConfiguration {
    ActivityConfiguration(for: PairingCodeAttributes.self) { context in
      LockScreenView(state: context.state, isStale: context.isStale)
        .activitySystemActionForegroundColor(appTint)
        .widgetURL(openApp)
    } dynamicIsland: { context in
      let face = Face(context.state, isStale: context.isStale)
      return DynamicIsland {
        DynamicIslandExpandedRegion(.leading) { AppMark() }
        DynamicIslandExpandedRegion(.trailing) {
          Countdown(state: context.state, face: face)
            .font(.footnote)
            .foregroundStyle(.white.opacity(0.72))
        }
        DynamicIslandExpandedRegion(.center) {
          Text("telephone.computer")
            .font(.footnote.weight(.semibold))
            .foregroundStyle(.white.opacity(0.72))
        }
        DynamicIslandExpandedRegion(.bottom) {
          CodeBody(face: face, codeColor: .white, textColor: .white.opacity(0.88))
        }
      } compactLeading: {
        AppMark(size: 22)
      } compactTrailing: {
        CompactCode(face: face)
      } minimal: {
        Image(systemName: icon(face)).foregroundStyle(appTint)
      }
      .widgetURL(openApp)
    }
  }
}

private func icon(_ face: Face) -> String {
  switch face {
  case .code: return "key.fill"
  case .linked: return "checkmark.circle.fill"
  case .expired: return "clock.badge.exclamationmark"
  }
}

// The code as two stacked groups: the compact trailing slot is too narrow for
// eight characters in one line.
private struct CompactCode: View {
  let face: Face

  var body: some View {
    switch face {
    case .code(let code):
      let groups = code.split(separator: "-").map(String.init)
      VStack(spacing: 0) {
        ForEach(groups, id: \.self) { group in
          Text(group)
            .font(.system(.caption2, design: .monospaced, weight: .semibold))
            .foregroundStyle(.white)
            .lineLimit(1)
            .minimumScaleFactor(0.7)
        }
      }
      .accessibilityLabel(spoken(code))
    case .linked:
      Image(systemName: "checkmark").foregroundStyle(appTint)
    case .expired:
      Image(systemName: "clock.badge.exclamationmark").foregroundStyle(.white.opacity(0.72))
    }
  }
}

// The app's icon, rounded like the home screen's, scaled with the text beside it.
private struct AppMark: View {
  @ScaledMetric private var size: CGFloat

  init(size: CGFloat = 24) {
    _size = ScaledMetric(wrappedValue: size, relativeTo: .footnote)
  }

  var body: some View {
    Image("AppMark")
      .resizable()
      .scaledToFit()
      .frame(width: size, height: size)
      .clipShape(RoundedRectangle(cornerRadius: size * 0.225, style: .continuous))
      .accessibilityHidden(true)
  }
}

// The time left, counting down by itself while the app is suspended. Shown
// only while the code is; a finished activity has nothing to count.
private struct Countdown: View {
  let state: PairingCodeAttributes.ContentState
  let face: Face
  var label = ""
  // The timer text stretches to fill its row unless it is bounded; the bound
  // grows with the text.
  @ScaledMetric(relativeTo: .footnote) private var timerWidth: CGFloat = 48

  var body: some View {
    if case .code = face {
      HStack(spacing: 6) {
        Image(systemName: "clock")
        if !label.isEmpty { Text(label) }
        Text(timerInterval: Date.now...max(state.expiresAt, Date.now), countsDown: true, showsHours: false)
          .monospacedDigit()
          .multilineTextAlignment(.trailing)
          .frame(maxWidth: timerWidth, alignment: .trailing)
      }
    }
  }
}

// The code or the finished state, with the one step line under it.
private struct CodeBody: View {
  let face: Face
  let codeColor: Color
  let textColor: Color

  var body: some View {
    VStack(spacing: 4) {
      switch face {
      case .code(let code):
        Text(code)
          .font(.system(.largeTitle, design: .monospaced, weight: .semibold))
          .foregroundStyle(codeColor)
          .lineLimit(1)
          .minimumScaleFactor(0.5)
          .accessibilityLabel(spoken(code))
        Text(stepLine)
          .font(.footnote)
          .foregroundStyle(textColor)
          .multilineTextAlignment(.center)
      case .linked:
        Text("WhatsApp linked")
          .font(.title2.weight(.semibold))
          .foregroundStyle(codeColor)
        Text("Your chats will start showing up in a moment.")
          .font(.footnote)
          .foregroundStyle(textColor)
          .multilineTextAlignment(.center)
      case .expired:
        Text("Code expired")
          .font(.title2.weight(.semibold))
          .foregroundStyle(codeColor)
        Text("Get a new code in telephone.computer.")
          .font(.footnote)
          .foregroundStyle(textColor)
          .multilineTextAlignment(.center)
      }
    }
    .frame(maxWidth: .infinity)
  }
}

// The Lock Screen presentation, also the banner on phones without a Dynamic
// Island. The whole activity is the tap target that returns to the app; the
// capsule says so.
private struct LockScreenView: View {
  let state: PairingCodeAttributes.ContentState
  let isStale: Bool
  @ScaledMetric(relativeTo: .subheadline) private var buttonHeight: CGFloat = 44

  var body: some View {
    let face = Face(state, isStale: isStale)
    VStack(spacing: 8) {
      HStack(spacing: 8) {
        AppMark()
        Text("telephone.computer")
          .font(.footnote.weight(.semibold))
        Spacer(minLength: 8)
        Countdown(state: state, face: face, label: "Expires in")
          .font(.footnote)
          .foregroundStyle(.secondary)
      }
      CodeBody(face: face, codeColor: .primary, textColor: .secondary)
      Text("Back to telephone.computer")
        .font(.subheadline.weight(.semibold))
        .foregroundStyle(onAppTint)
        .frame(maxWidth: .infinity, minHeight: buttonHeight)
        .background(appTint, in: Capsule())
        .padding(.top, 4)
    }
    .padding(16)
  }
}

// The code read one character at a time: "K 7 Q 2 9 X M B".
private func spoken(_ code: String) -> String {
  code.filter { $0 != "-" }.map(String.init).joined(separator: " ")
}
