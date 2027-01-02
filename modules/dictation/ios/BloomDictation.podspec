engine = File.exist?(File.join(__dir__, 'vendor', 'TinyASR.xcframework', 'Info.plist'))

Pod::Spec.new do |s|
  s.name           = 'BloomDictation'
  s.version        = '1.0.0'
  s.summary        = 'On-device dictation for MedBloom'
  s.description    = s.summary
  s.license        = 'UNLICENSED'
  s.author         = 'MedBloom'
  s.homepage       = 'https://docs.expo.dev/modules/'
  s.platforms      = { :ios => '16.4' }
  s.swift_version  = '5.9'
  s.source         = { git: '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'

  s.source_files = '*.{h,m,swift}'
  s.library = 'z'
  xcconfig = { 'DEFINES_MODULE' => 'YES' }
  # build-tinyasr.sh makes the engine. Without it the module compiles and reports that it is unavailable.
  if engine
    s.vendored_frameworks = 'vendor/TinyASR.xcframework'
    s.resource_bundles = { 'BloomDictationLicenses' => ['vendor/tinyasr-LICENSE.txt'] }
    xcconfig['GCC_PREPROCESSOR_DEFINITIONS'] = '$(inherited) BLOOM_TINYASR=1'
    xcconfig['HEADER_SEARCH_PATHS'] = '$(inherited) "$(PODS_TARGET_SRCROOT)/vendor/include"'
  end
  s.pod_target_xcconfig = xcconfig
end
