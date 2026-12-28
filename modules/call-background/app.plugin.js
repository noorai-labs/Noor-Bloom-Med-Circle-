const { AndroidConfig, withAndroidManifest } = require("expo/config-plugins");

const service = "expo.modules.callbackground.CallService";

/** Lets a call go on while MedBloom is not on screen. Android only; iOS needs just the audio background mode. */
module.exports = (config) => {
  config = AndroidConfig.Permissions.withPermissions(config, [
    "android.permission.FOREGROUND_SERVICE",
    "android.permission.FOREGROUND_SERVICE_MICROPHONE",
    "android.permission.FOREGROUND_SERVICE_CAMERA",
    "android.permission.POST_NOTIFICATIONS",
    "android.permission.WAKE_LOCK",
  ]);
  return withAndroidManifest(config, (config) => {
    const { getMainActivityOrThrow, getMainApplicationOrThrow } =
      AndroidConfig.Manifest;
    const activity = getMainActivityOrThrow(config.modResults);
    activity.$["android:supportsPictureInPicture"] = "true";
    const application = getMainApplicationOrThrow(config.modResults);
    application.service = [
      ...(application.service ?? []).filter(
        (item) => item.$["android:name"] !== service,
      ),
      {
        $: {
          "android:name": service,
          "android:exported": "false",
          "android:foregroundServiceType": "microphone|camera",
        },
      },
    ];
    return config;
  });
};
