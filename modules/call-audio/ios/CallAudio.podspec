Pod::Spec.new do |s|
  s.name           = 'CallAudio'
  s.version        = '1.0.0'
  s.summary        = 'Audio route control for MedBloom calls'
  s.description    = s.summary
  s.license        = 'UNLICENSED'
  s.author         = 'MedBloom'
  s.homepage       = 'https://docs.expo.dev/modules/'
  s.platforms      = { :ios => '16.4' }
  s.swift_version  = '5.9'
  s.source         = { git: '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'

  s.source_files = '**/*.{h,m,swift}'
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES' }
end
