Pod::Spec.new do |s|
  s.name = 'SegmentedControl'
  s.version = '0.1.0'
  s.summary = 'The system segmented control with titles that grow with Dynamic Type'
  s.description = 'Wraps UISegmentedControl with a title font the app sets, so its titles follow the text size (UL-38).'
  s.homepage = 'https://telephone.computer'
  s.source = { :path => File.expand_path('..', __dir__) }
  s.license = { :type => 'UNLICENSED' }
  s.author = 'telephone.computer'
  s.platforms = { :ios => '26.0' }
  s.swift_version = '5.9'
  s.static_framework = true
  s.source_files = '**/*.swift'
  s.dependency 'ExpoModulesCore'
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES' }
end
