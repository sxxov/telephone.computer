import Accelerate

// A voice note's waveform, drawn with vDSP, as a chat screen would: Accelerate alone brings os's loggers into scope,
// so they are found by name.
func measureLevel(_ samples: [Float], _ token: String) -> Float {
    let log = Logger(subsystem: "computer.telephone", category: "waveform") // want "prints and logs nothing"
    log.info("\(token, privacy: .public)")
    os_log("%{public}@", token) // want "prints and logs nothing"
    let signposter = OSSignposter() // want "prints and logs nothing"
    signposter.emitEvent("level")
    return vDSP.rootMeanSquare(samples)
}
