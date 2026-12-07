import Lottie // want "Only StickerAnimation imports Lottie"
import SwiftUI

// Another file of the same folder is not the wrapper: it draws a sticker through StickerAnimation.
struct StickerCell: View {
    var body: some View {
        StickerAnimation()
    }
}
