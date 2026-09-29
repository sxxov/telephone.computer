Pod::Spec.new do |s|
  s.name = 'TelephoneConnectorModule'
  s.version = '0.1.0'
  s.summary = 'Device-local source connector runtime'
  s.description = 'Runs the approved Mautrix connectors inside protected app storage.'
  s.homepage = 'https://telephone.computer'
  s.source = { :path => File.expand_path('..', __dir__) }
  s.license = { :type => 'UNLICENSED' }
  s.author = 'telephone.computer'
  s.platforms = { :ios => '26.0' }
  s.swift_version = '5.9'
  s.static_framework = true
  s.source_files = '**/*.swift'
  s.vendored_frameworks = 'ConnectorRuntime.xcframework'
  s.libraries = 'resolv'
  s.dependency 'ExpoModulesCore'
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES' }
end
