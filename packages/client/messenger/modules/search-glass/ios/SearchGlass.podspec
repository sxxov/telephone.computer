Pod::Spec.new do |s|
  s.name = 'SearchGlass'
  s.version = '0.1.0'
  s.summary = 'The system glass for the navigation bar\'s stacked search field'
  s.description = 'Draws the stacked search field under a large title as the system\'s Liquid Glass capsule, as the fields in sheets and pickers are (C147), keeping the system bar\'s collapse, Cancel and first paint (UL-72).'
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
