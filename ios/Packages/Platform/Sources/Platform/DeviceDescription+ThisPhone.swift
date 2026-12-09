import CoreClient
import Foundation

extension DeviceDescription {
    /// This phone as the core describes it to the server at sign-in: its model as the platform names it, never the name
    /// the person gave it, which the server's device list would then hold. On the Simulator utsname names the Mac's
    /// chip, so the model it simulates is read from SIMULATOR_MODEL_IDENTIFIER.
    public static func describeThisPhone(
        environment: [String: String] = ProcessInfo.processInfo.environment, machine: String? = nil
    ) -> DeviceDescription {
        let simulated = environment["SIMULATOR_MODEL_IDENTIFIER"] ?? ""
        return DeviceDescription(platform: .ios, model: simulated.isEmpty ? (machine ?? readMachine()) : simulated)
    }

    private static func readMachine() -> String {
        var name = utsname()
        uname(&name)
        let capacity = MemoryLayout.size(ofValue: name.machine)
        return withUnsafePointer(to: &name.machine) { machine in
            machine.withMemoryRebound(to: CChar.self, capacity: capacity) { String(cString: $0) }
        }
    }
}
