// Package catalogue holds the arch test over the iOS design system's catalogue, which lists each board by hand
// (ios/Packages/DesignSystem/Sources/DesignSystem/Catalogue/Catalogue.swift): every preview in the design system shows
// its component's board alone, and the catalogue lists that board, so the snapshot tests, which draw the catalogue's
// boards, draw what each preview shows. Swift lists no conformances at run time, so the test reads the previews'
// source. Android's previews need no list: Roborazzi's scanner finds each.
package catalogue
