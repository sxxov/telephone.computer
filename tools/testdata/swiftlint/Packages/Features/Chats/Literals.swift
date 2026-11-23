import SwiftUI
import UIKit

// Every literal ios/.swiftlint.yml bans in a feature module, each at its mark. The colour and font lines take their
// numbers from names, so that each line shows one rule.
struct Literals: View {
    let level: Double
    let size: CGFloat
    let gap: CGFloat = 16 // want "numbers from DesignSystem"
    let count = 1_000 // want "numbers from DesignSystem"
    let mask = 0x1F // want "numbers from DesignSystem"

    var body: some View {
        VStack(spacing: 8) { // want "numbers from DesignSystem"
            Text("a")
                .foregroundStyle(Color(red: level, green: level, blue: level)) // want "names no Color or Font type"
                .background(Color(.sRGB, white: level, opacity: level)) // want "names no Color or Font type"
                .tint(Color(hue: level, saturation: level, brightness: level)) // want "names no Color or Font type"
            Text("b")
                .foregroundStyle(Color("Brand")) // want "names no Color or Font type"
                .background(Color.gray.opacity(level)) // want "names no Color or Font type"
                .tint(.blue) // want "colours from DesignSystem"
                .overlay(.black) // want "colours from DesignSystem"
                .shadow(color: .black, radius: 0) // want "colours from DesignSystem"
            Text("c")
                .foregroundStyle(Color(uiColor: .systemRed)) // want "names no Color or Font" // want "its colours"
                .background(Color(#colorLiteral(red: 0, green: 0, blue: 0, alpha: 0))) // want "names no Color or Font type" // want "takes its colours"
            Text("d")
                .font(.system(size: size, weight: .semibold)) // want "fonts from DesignSystem"
                .font(.custom("Inter", size: size)) // want "fonts from DesignSystem"
                .font(Font.body) // want "names no Color or Font type"
            Text("e")
                .padding(16) // want "numbers from DesignSystem"
                .padding(.horizontal, 12) // want "numbers from DesignSystem"
                .padding([.top, .bottom], 0.5) // want "numbers from DesignSystem"
                .padding(CGFloat(16)) // want "numbers from DesignSystem"
                .frame(width: 44, height: 44) // want "numbers from DesignSystem" // want "numbers from DesignSystem"
                .frame(maxWidth: 320, alignment: .leading) // want "numbers from DesignSystem"
                .offset(y: -2) // want "numbers from DesignSystem"
                .lineSpacing(4) // want "numbers from DesignSystem"
                .shadow(radius: 4) // want "numbers from DesignSystem"
                .opacity(0.5) // want "numbers from DesignSystem"
            RoundedRectangle(cornerRadius: 12) // want "numbers from DesignSystem"
            Spacer(minLength: 4) // want "numbers from DesignSystem"
            LazyVGrid(columns: [GridItem(.fixed(44))]) {} // want "numbers from DesignSystem"
        }
    }

    func isPhone() -> Bool {
        UIDevice.current.userInterfaceIdiom == .phone // want "checks no platform"
    }

    func makeInter() -> UIFont? { // want "names no Color or Font type"
        UIFont(name: "Inter", size: size) // want "names no Color or Font type"
    }

    func isOnMac() -> Bool {
        ProcessInfo.processInfo.isiOSAppOnMac // want "checks no platform"
            || ProcessInfo.processInfo.isMacCatalystApp // want "checks no platform"
    }

    func isNewer() -> Bool {
        if #available(iOS 27, *) { // want "checks no platform" // want "numbers from DesignSystem"
            return true
        }
        return false
    }
}

// Colours and fonts by type name, and hues as implicit members.
struct Implicit {
    let tone: Color = .red // want "names no Color or Font type" // want "takes its colours"
    var accent: Color { .orange } // want "names no Color or Font type" // want "takes its colours"
    let body = UIFont.preferredFont(forTextStyle: .body) // want "names no Color or Font type"

    func pick(_ flag: Bool) -> Color { // want "names no Color or Font type"
        flag ? .red : .blue // want "takes its colours" // want "takes its colours"
    }

    func pickLast() -> Color { // want "names no Color or Font type"
        return .purple // want "takes its colours"
    }
}

// The colours only literal_colour sees, with no type named: a colour literal and a system hue.
struct Untyped {
    let swatch = #colorLiteral(red: 0, green: 0, blue: 0, alpha: 0) // want "takes its colours"

    func paint(_ view: UIView) {
        view.tintColor = .systemRed // want "takes its colours"
    }
}

#if os(iOS) // want "checks no platform"
let platform = "iOS"
#endif

#if DEBUG && targetEnvironment(simulator) // want "checks no platform"
let simulator = true
#endif
