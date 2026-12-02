@testable import CoreBinding // want "never the bound core"
@preconcurrency public import class Core.ApiCore // want "never the bound core"

// The bound core stays out however it is imported.
