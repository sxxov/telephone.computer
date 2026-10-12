import { makeDevicesFixture } from "./devices-fixture";

export async function makeUploadLocksFixture() {
  const fixture = await makeDevicesFixture();
  try {
    const holders = await Promise.all(
      [
        { userIndex: 0, sessionIndex: 0 },
        { userIndex: 0, sessionIndex: 1 },
        { userIndex: 2, sessionIndex: 0 },
        { userIndex: 1, sessionIndex: 0 },
      ].map(async ({ userIndex, sessionIndex }) => {
        const userId = fixture.users[userIndex]!.userId;
        const sessionId = fixture.sessions[userIndex]![sessionIndex]!.id;
        const registered = await fixture.devices.register(
          userId,
          sessionId,
          {
            installationId: `installation-${userIndex}-${sessionIndex}`,
          },
          fixture.signal,
        );
        if (registered.kind !== "registered")
          throw new Error("Upload fixture device registration failed");
        return { userId, sessionId, deviceId: registered.deviceId };
      }),
    );
    return {
      ...fixture,
      owner: holders[0]!,
      second: holders[1]!,
      other: holders[2]!,
      member: holders[3]!,
    };
  } catch (error) {
    await fixture.cleanup();
    throw error;
  }
}
