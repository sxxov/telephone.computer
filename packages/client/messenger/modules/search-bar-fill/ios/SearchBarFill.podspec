Pod::Spec.new do |s|
  s.name = 'SearchBarFill'
  s.version = '0.1.0'
  s.summary = 'Keeps the navigation bar search field on the kit\'s flat fill'
  s.description = 'Watches the screen\'s UISearchController and gives its field the app\'s fill again whenever the system draws its own over it (UL-45).'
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
