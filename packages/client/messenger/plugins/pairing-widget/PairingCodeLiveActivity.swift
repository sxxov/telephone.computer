import ActivityKit
import SwiftUI
import WidgetKit

// The Live Activity for WhatsApp's pairing code (plan064 M11, mock-up
// FTUE05d): the code and one step line in the Dynamic Island (compact,
// minimal and expanded) and on the Lock Screen, which phones without a
// Dynamic Island show as a banner. It starts from the app's foreground when
// the code is issued and ends on linked, expiry or cancel. The activity cannot
// reach the network and takes no taps of its own: any tap opens the app.
// PairingCodeAttributes.swift is copied beside this file by
// plugins/ios-pairing-live-activity.cjs.

@main
struct PairingCodeWidgetBundle: WidgetBundle {
  var body: some Widget {
    PairingCodeLiveActivity()
  }
}

// The app's teal tint (ui.md) and the one step line, as the mock-up words it.
private let appTint = Color(red: 11 / 255, green: 111 / 255, blue: 120 / 255)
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
    } dynamicIsland: { context in
      let face = Face(context.state, isStale: context.isStale)
      return DynamicIsland {
        DynamicIslandExpandedRegion(.leading) { AppMark() }
        DynamicIslandExpandedRegion(.trailing) {
          Countdown(state: context.state, face: face)
            .font(.system(size: 13))
            .foregroundStyle(.white.opacity(0.72))
        }
        DynamicIslandExpandedRegion(.center) {
          Text("telephone.computer")
            .font(.system(size: 13, weight: .semibold))
            .foregroundStyle(.white.opacity(0.72))
        }
        DynamicIslandExpandedRegion(.bottom) {
          CodeBody(face: face, codeColor: .white, textColor: .white.opacity(0.88))
        }
      } compactLeading: {
        Image(systemName: "iphone").foregroundStyle(appTint)
      } compactTrailing: {
        CompactCode(face: face)
      } minimal: {
        Image(systemName: icon(face)).foregroundStyle(appTint)
      }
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
            .font(.system(size: 11, weight: .semibold, design: .monospaced))
            .foregroundStyle(.white)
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

private struct AppMark: View {
  var body: some View {
    Image(systemName: "iphone")
      .font(.system(size: 13, weight: .semibold))
      .foregroundStyle(.white)
      .frame(width: 24, height: 24)
      .background(appTint, in: RoundedRectangle(cornerRadius: 7, style: .continuous))
      .accessibilityHidden(true)
  }
}

// The time left, counting down by itself while the app is suspended. Shown
// only while the code is; a finished activity has nothing to count.
private struct Countdown: View {
  let state: PairingCodeAttributes.ContentState
  let face: Face
  var label = ""

  var body: some View {
    if case .code = face {
      HStack(spacing: 6) {
        Image(systemName: "clock")
        if !label.isEmpty { Text(label) }
        Text(timerInterval: Date.now...max(state.expiresAt, Date.now), countsDown: true, showsHours: false)
          .monospacedDigit()
          .multilineTextAlignment(.trailing)
          .frame(maxWidth: 48, alignment: .trailing)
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
          .font(.system(size: 34, weight: .semibold, design: .monospaced))
          .foregroundStyle(codeColor)
          .lineLimit(1)
          .minimumScaleFactor(0.6)
          .accessibilityLabel(spoken(code))
        Text(stepLine)
          .font(.system(size: 13))
          .foregroundStyle(textColor)
          .multilineTextAlignment(.center)
      case .linked:
        Text("WhatsApp linked")
          .font(.system(size: 22, weight: .semibold))
          .foregroundStyle(codeColor)
        Text("Your chats will start showing up in a moment.")
          .font(.system(size: 13))
          .foregroundStyle(textColor)
          .multilineTextAlignment(.center)
      case .expired:
        Text("Code expired")
          .font(.system(size: 22, weight: .semibold))
          .foregroundStyle(codeColor)
        Text("Get a new code in telephone.computer.")
          .font(.system(size: 13))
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

  var body: some View {
    let face = Face(state, isStale: isStale)
    VStack(spacing: 8) {
      HStack(spacing: 8) {
        AppMark()
        Text("telephone.computer")
          .font(.system(size: 13, weight: .semibold))
        Spacer(minLength: 8)
        Countdown(state: state, face: face, label: "Expires in")
          .font(.system(size: 13))
          .foregroundStyle(.secondary)
      }
      CodeBody(face: face, codeColor: .primary, textColor: .secondary)
      Text("Back to telephone.computer")
        .font(.system(size: 15, weight: .semibold))
        .foregroundStyle(.white)
        .frame(maxWidth: .infinity, minHeight: 44)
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
