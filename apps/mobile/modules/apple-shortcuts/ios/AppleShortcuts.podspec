Pod::Spec.new do |s|
  s.name = 'AppleShortcuts'
  s.version = '1.0.0'
  s.summary = 'Local artifact choices and launch handoff for Apple shortcuts'
  s.homepage = 'https://github.com/puroman/reslope'
  s.license = 'See the repository'
  s.author = 'Reslope'
  s.source = { :git => '' }
  s.platforms = { :ios => '16.4' }
  s.swift_version = '5.9'
  s.static_framework = true
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES' }
  s.dependency 'ExpoModulesCore'
  s.source_files = '*.swift'
end
