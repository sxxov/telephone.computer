Pod::Spec.new do |s|
  s.name = 'ContextPreview'
  s.version = '0.1.0'
  s.summary = 'A long-press menu whose lifted preview draws no shadow and hides its source'
  s.description = 'Wraps a view in a UIContextMenuInteraction that lifts a still copy of it, shadowless, in its own corners, with a palette of emoji (UL-07b, UL-38).'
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
