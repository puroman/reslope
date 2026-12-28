Pod::Spec.new do |s|
  s.name = 'PhotoPicker'
  s.version = '1.0.0'
  s.summary = 'Lets a person choose photos and makes them anew'
  s.homepage = 'https://github.com/puroman/reslope'
  s.license = 'See the repository'
  s.author = 'Reslope'
  s.source = { :git => '' }
  s.platforms = { :ios => '16.4' }
  s.swift_version = '5.9'
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.source_files = '*.swift'
end
