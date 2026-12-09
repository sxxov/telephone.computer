import CoreClient
import Platform
import Testing

/// How the phone describes itself to the core: its model as the platform names it.
struct ThisPhoneTests {
    @Test func aPhoneIsDescribedByItsMachine() {
        let phone = DeviceDescription.describeThisPhone(environment: [:], machine: "iPhone18,1")

        #expect(phone == DeviceDescription(platform: .ios, model: "iPhone18,1"))
    }

    @Test func theSimulatorIsDescribedByTheModelItSimulates() {
        let phone = DeviceDescription.describeThisPhone(
            environment: ["SIMULATOR_MODEL_IDENTIFIER": "iPhone18,3"], machine: "arm64")

        #expect(phone == DeviceDescription(platform: .ios, model: "iPhone18,3"))
    }

    @Test func thisPhoneNamesAModel() {
        #expect(!DeviceDescription.describeThisPhone().model.isEmpty)
    }
}
