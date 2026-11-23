// Package catalogue holds the arch test over the iOS previews' lists, which name each preview's view by hand: every
// preview in the design system shows its component's board alone, which the catalogue lists
// (ios/Packages/DesignSystem/Sources/DesignSystem/Catalogue/Catalogue.swift), and every preview in the feature screens
// (ios/Packages/Features) shows one view of its own, which the catalogue's screens list
// (ios/Packages/DesignSystem/Catalogue/Pages/CatalogueScreen.swift), so the snapshot tests, which draw what the
// lists hold, draw what each preview shows. Swift lists no conformances at run time, so the test reads the previews'
// source. Android's previews need no list: Roborazzi's scanner finds each. Pages reads the same lists for the pages
// the catalogue app opens, keyed by their views' declarations, which the iOS accessibility audit counts findings by.
package catalogue
