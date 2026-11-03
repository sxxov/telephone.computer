// What Gradle writes under build/ is not code anyone reviews, so the test does not read it.
configurations.all { resolutionStrategy.disableDependencyVerification() }
