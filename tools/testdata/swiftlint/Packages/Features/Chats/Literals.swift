import SwiftUI
import UIKit

// Every literal ios/.swiftlint.yml bans in a feature module, each at its mark.
struct Literals: View {
    var body: some View {
        VStack(spacing: 8) { // want "spacing and sizes from DesignSystem"
            Text("a")
                .foregroundStyle(Color(red: 1, green: 0, blue: 0)) // want "colours from DesignSystem"
                .background(Color(.sRGB, white: 0.5, opacity: 1)) // want "colours from DesignSystem"
                .tint(Color(hue: 0.5, saturation: 1, brightness: 1)) // want "colours from DesignSystem"
            Text("b")
                .foregroundStyle(Color("Brand")) // want "colours from DesignSystem"
                .background(Color.gray.opacity(0.2)) // want "colours from DesignSystem"
                .tint(.blue) // want "colours from DesignSystem"
                .overlay(.black) // want "colours from DesignSystem"
                .shadow(color: .black, radius: 0) // want "colours from DesignSystem"
            Text("c")
                .foregroundStyle(Color(uiColor: .systemRed)) // want "colours from DesignSystem"
                .background(Color(#colorLiteral(red: 1, green: 1, blue: 1, alpha: 1))) // want "colours from DesignSystem"
            Text("d")
                .font(.system(size: 17, weight: .semibold)) // want "fonts from DesignSystem"
                .font(.custom("Inter", size: 15)) // want "fonts from DesignSystem"
            Text("e")
                .padding(16) // want "spacing and sizes from DesignSystem"
                .padding(.horizontal, 12) // want "spacing and sizes from DesignSystem"
                .padding([.top, .bottom], 0.5) // want "spacing and sizes from DesignSystem"
                .frame(width: 44) // want "spacing and sizes from DesignSystem"
                .frame(maxWidth: 320, alignment: .leading) // want "spacing and sizes from DesignSystem"
                .offset(y: -2) // want "spacing and sizes from DesignSystem"
            RoundedRectangle(cornerRadius: 12) // want "spacing and sizes from DesignSystem"
            Spacer(minLength: 4) // want "spacing and sizes from DesignSystem"
        }
    }

    func idiom() -> Bool {
        UIDevice.current.userInterfaceIdiom == .phone // want "checks no platform"
    }

    func newer() -> Bool {
        if #available(iOS 27, *) { // want "checks no platform"
            return true
        }
        return false
    }
}

#if os(iOS) // want "checks no platform"
let platform = "iOS"
#endif

#if DEBUG && targetEnvironment(simulator) // want "checks no platform"
let simulator = true
#endif
