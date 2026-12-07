@testable import Lottie // want "Only StickerAnimation imports Lottie"
import SwiftUI

// A feature draws a sticker through DesignSystem; whichever way it imports Lottie is a finding, and a comment or a
// string that names it is not: import Lottie.
let lottieImport = "import Lottie"
