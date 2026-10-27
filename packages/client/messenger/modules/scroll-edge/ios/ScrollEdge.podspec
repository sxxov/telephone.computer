Pod::Spec.new do |s|
  s.name = 'ScrollEdge'
  s.version = '0.1.0'
  s.summary = 'A container whose controls shape the page\'s scroll edge effect'
  s.description = 'Adds UIScrollEdgeElementContainerInteraction to a view over the page\'s scroll view, so content fades under it as under the system\'s own bars (UL-38).'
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
