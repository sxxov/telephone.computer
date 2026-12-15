#if DEBUG
    import SwiftUI

    /// The room a screen under a navigation bar gives a page on an iPhone 17, which the page fills; a board has no
    /// screen to fill. It grows with the text size: a screen scrolls its words clear of the actions at the largest
    /// text, and a board, which cannot scroll a sample's own page, shows them clear instead. It grows as a heading
    /// does, which leaves each sample's words clear of its actions; growing as the body does makes the board too long
    /// for the accessibility audit to page.
    struct BoardScreenRoom<Page: View>: View {
        @ScaledMetric(relativeTo: Tokens.TextStyle.heading) private var height: CGFloat = 640
        let page: Page

        var body: some View {
            page.frame(height: height)
        }
    }
#endif
