package expo.modules.callbackground

import android.Manifest
import android.app.Notification
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.net.wifi.WifiManager
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import android.util.Log
import androidx.core.app.NotificationChannelCompat
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.Person
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat

private const val CHANNEL = "ongoing-call"
private const val NOTIFICATION = 7301
private const val HANG_UP = "expo.modules.callbackground.HANG_UP"
private const val STARTED_AT = "startedAt"

/** Keeps the microphone and the process alive during a call, and shows the call notification. */
class CallService : Service() {
  private var types = 0
  private var shown = false
  private var ending = false
  private var wakeLock: PowerManager.WakeLock? = null
  private var wifiLock: WifiManager.WifiLock? = null

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    if (intent?.action == HANG_UP) hangUp("notification") else if (!ending) show(intent?.getLongExtra(STARTED_AT, 0) ?: 0)
    return START_NOT_STICKY
  }

  /** Swiped away from the recent apps. */
  override fun onTaskRemoved(rootIntent: Intent?) = hangUp("swiped")

  override fun onDestroy() {
    report(false)
    wakeLock?.release()
    wifiLock?.release()
    super.onDestroy()
  }

  private fun hangUp(code: String) {
    // An update may still be queued, and Android refuses a call notification without its service.
    ending = true
    ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
    stopSelf()
    onHangUp?.invoke(code)
  }

  private fun show(startedAt: Long) {
    val microphone = if (sdk30()) ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE else 0
    val camera = if (sdk30() && granted(Manifest.permission.CAMERA)) {
      ServiceInfo.FOREGROUND_SERVICE_TYPE_CAMERA
    } else {
      0
    }
    val wanted = microphone or camera
    val notification = notification(startedAt)
    if (shown && types == wanted) {
      // Starting again is only allowed while the app is visible; a new text always is.
      getSystemService(NotificationManager::class.java).notify(NOTIFICATION, notification)
    } else if (!enter(notification, wanted) && !shown) {
      enter(notification, microphone)
    }
    if (shown && wakeLock == null) {
      wakeLock = getSystemService(PowerManager::class.java)
        .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "medbloom:call")
        .also { it.acquire() }
      // Keeps Wi-Fi awake with the screen off up to Android 13. Later versions ignore it then, and offer nothing else.
      @Suppress("DEPRECATION")
      wifiLock = applicationContext.getSystemService(WifiManager::class.java)
        ?.createWifiLock(WifiManager.WIFI_MODE_FULL_HIGH_PERF, "medbloom:call")
        ?.also { it.acquire() }
    }
    report(shown)
    if (!shown) stopSelf()
  }

  private fun enter(notification: Notification, wanted: Int): Boolean {
    try {
      if (sdk30()) startForeground(NOTIFICATION, notification, wanted) else startForeground(NOTIFICATION, notification)
      types = wanted
      shown = true
      return true
    } catch (error: RuntimeException) {
      // Android refuses with a SecurityException or an IllegalStateException.
      Log.w("CallService", "Android refused the call service", error)
      return false
    }
  }

  private fun notification(startedAt: Long): Notification {
    NotificationManagerCompat.from(this).createNotificationChannel(
      NotificationChannelCompat.Builder(CHANNEL, NotificationManagerCompat.IMPORTANCE_LOW)
        .setName("Ongoing consultation")
        .setShowBadge(false)
        .build()
    )
    val flags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    // The launcher intent brings the one existing activity forward, with the call still in it.
    val open = packageManager.getLaunchIntentForPackage(packageName)
      ?.let { PendingIntent.getActivity(this, 0, it, flags) }
    val hangUp = PendingIntent.getService(this, 0, Intent(this, CallService::class.java).setAction(HANG_UP), flags)
    fun build(title: String) = NotificationCompat.Builder(this, CHANNEL)
      .setSmallIcon(android.R.drawable.stat_sys_phone_call)
      .setContentTitle(title)
      .setContentIntent(open)
      .setCategory(NotificationCompat.CATEGORY_CALL)
      .setPriority(NotificationCompat.PRIORITY_LOW)
      .setOngoing(true)
      .setShowWhen(startedAt > 0)
      .setWhen(startedAt)
      .setUsesChronometer(startedAt > 0)
    // Never names the other person: notifications are copied to watches, cars and lock screens.
    val title = "Consultation in progress"
    return build(title)
      // The call style is the only one that people cannot swipe away on Android 14 and later.
      .setStyle(NotificationCompat.CallStyle.forOngoingCall(Person.Builder().setName(title).build(), hangUp))
      .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
      .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
      .setPublicVersion(build("Call in progress").build())
      .build()
  }

  private fun sdk30() = Build.VERSION.SDK_INT >= Build.VERSION_CODES.R

  private fun granted(permission: String) =
    ContextCompat.checkSelfPermission(this, permission) == PackageManager.PERMISSION_GRANTED

  /** Same process, main thread only. */
  companion object {
    var onResult: ((Boolean) -> Unit)? = null
    var onHangUp: ((String) -> Unit)? = null

    fun report(kept: Boolean) {
      val listener = onResult
      onResult = null
      listener?.invoke(kept)
    }

    fun intent(context: Context, startedAt: Long): Intent =
      Intent(context, CallService::class.java).putExtra(STARTED_AT, startedAt)
  }
}
