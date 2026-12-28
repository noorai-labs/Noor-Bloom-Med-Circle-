package expo.modules.callbackground

import android.Manifest
import android.app.Activity
import android.app.ActivityManager
import android.app.Application
import android.app.ApplicationExitInfo
import android.app.PictureInPictureParams
import android.content.Context
import android.content.pm.PackageManager
import android.hardware.camera2.CameraManager
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.util.Rational
import android.view.View
import androidx.activity.ComponentActivity
import androidx.annotation.RequiresApi
import androidx.core.app.PictureInPictureModeChangedInfo
import androidx.core.content.ContextCompat
import androidx.core.util.Consumer
import androidx.lifecycle.Lifecycle
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.LifecycleEventListener
import com.facebook.react.bridge.ReactContext
import com.facebook.react.jstasks.HeadlessJsTaskConfig
import com.facebook.react.jstasks.HeadlessJsTaskContext
import com.facebook.react.uimanager.UIManagerHelper
import com.facebook.react.uimanager.common.UIManagerType
import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

private const val PLACE = "onPlace"
private const val HANG_UP = "onHangUp"
private const val CAMERA_FREED = "onCameraFreed"

/**
 * Lets one call go on while the app is not on screen: the call service, the floating window, and
 * telling JavaScript where the call is. Everything runs on the main thread.
 */
class CallBackgroundModule : Module() {
  private val main = Handler(Looper.getMainLooper())
  // Kept after first use: stop() must still work once React has dropped its context.
  private val context: Context by lazy {
    appContext.reactContext?.applicationContext ?: throw Exceptions.ReactContextLost()
  }

  private var activity: ComponentActivity? = null
  private var running = false
  private var visible = true
  private var floating = false
  private var mayFloat = false
  private var covered = false
  private var watchingCamera = false
  private var timers: Int? = null

  private val lifecycle = object : Application.ActivityLifecycleCallbacks {
    override fun onActivityStarted(started: Activity) = seen(started, true)
    override fun onActivityStopped(stopped: Activity) = seen(stopped, false)
    override fun onActivityPaused(paused: Activity) {
      // React Native handles the same pause after this callback.
      main.post { keepDrawing() }
    }
    override fun onActivityDestroyed(destroyed: Activity) {
      if (destroyed !== activity) return
      if (running) hungUp("destroyed")
      stop()
      unwatch()
    }
    override fun onActivityCreated(created: Activity, state: Bundle?) = Unit
    override fun onActivityResumed(resumed: Activity) = Unit
    override fun onActivitySaveInstanceState(saved: Activity, state: Bundle) = Unit
  }

  private val floatingChanged = Consumer<PictureInPictureModeChangedInfo> { info ->
    floating = info.isInPictureInPictureMode
    if (covered && !floating) {
      cover(false)
      unwatch()
    } else {
      moved()
    }
  }

  private val camerasInUse = mutableSetOf<String>()
  private val cameras = object : CameraManager.AvailabilityCallback() {
    override fun onCameraUnavailable(cameraId: String) {
      camerasInUse.add(cameraId)
    }
    // Losing the camera to another app is only logged by WebRTC, but the system reports it released.
    override fun onCameraAvailable(cameraId: String) {
      if (camerasInUse.remove(cameraId)) sendEvent(CAMERA_FREED)
    }
  }

  private val releaseTimers = Runnable {
    val task = timers ?: return@Runnable
    timers = null
    val react = appContext.reactContext as? ReactContext ?: return@Runnable
    HeadlessJsTaskContext.getInstance(react).finishTask(task)
  }

  override fun definition() = ModuleDefinition {
    Name("CallBackground")

    Events(PLACE, HANG_UP, CAMERA_FREED)

    // Safe to repeat: it also updates the time and adds the camera once it is allowed.
    AsyncFunction("start") { startedAt: Double?, promise: Promise ->
      start(startedAt?.toLong() ?: 0, promise)
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("allowFloating") { allowed: Boolean ->
      allowFloating(allowed)
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("wasKilled") { wasKilled() }

    AsyncFunction("stop") {
      stop()
    }.runOnQueue(Queues.MAIN)

    // Android 12 and later enter by themselves.
    OnUserLeavesActivity {
      if (mayFloat && Build.VERSION.SDK_INT in Build.VERSION_CODES.O until Build.VERSION_CODES.S) {
        runCatching { activity?.enterPictureInPictureMode(floatingParams()) }
      }
    }

    OnDestroy {
      main.post { stop() }
    }
  }

  private fun start(startedAt: Long, promise: Promise) {
    (appContext.currentActivity as? ComponentActivity)?.let { watch(it) }
    val microphone = ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO)
    if (activity == null || microphone != PackageManager.PERMISSION_GRANTED) {
      promise.resolve(false)
      return
    }
    CallService.onHangUp = { code -> hungUp(code) }
    CallService.onResult = { kept ->
      running = kept
      mark(kept)
      if (kept) keepTimers()
      promise.resolve(kept)
    }
    try {
      // Not startForegroundService: that one crashes the app if Android then refuses the service.
      context.startService(CallService.intent(context, startedAt))
    } catch (error: RuntimeException) {
      CallService.report(running)
    }
  }

  private fun hungUp(code: String) = sendEvent(HANG_UP, mapOf("code" to code))

  /** Android keeps this note with the record of how the process ended. */
  private fun mark(inCall: Boolean) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return
    runCatching {
      context.getSystemService(ActivityManager::class.java)
        .setProcessStateSummary(if (inCall) byteArrayOf(1) else null)
    }
  }

  private fun wasKilled(): Boolean {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return false
    val last = runCatching {
      context.getSystemService(ActivityManager::class.java)
        .getHistoricalProcessExitReasons(context.packageName, 0, 5)
        .firstOrNull { it.processName == context.packageName }
    }.getOrNull() ?: return false
    // Not crashes, updates or permission changes: battery settings would not help there.
    val byPhone = last.reason in setOf(
      ApplicationExitInfo.REASON_SIGNALED,
      ApplicationExitInfo.REASON_LOW_MEMORY,
      ApplicationExitInfo.REASON_EXCESSIVE_RESOURCE_USAGE,
      ApplicationExitInfo.REASON_USER_REQUESTED,
      ApplicationExitInfo.REASON_OTHER,
      ApplicationExitInfo.REASON_FREEZER,
    )
    return byPhone && last.processStateSummary?.isNotEmpty() == true
  }

  private fun stop() {
    running = false
    mark(false)
    allowFloating(false)
    CallService.report(false)
    CallService.onHangUp = null
    context.stopService(CallService.intent(context, 0))
    // Leaving the room still needs a few JavaScript timers.
    main.removeCallbacks(releaseTimers)
    main.postDelayed(releaseTimers, 10_000)
    if (floating) {
      // The page behind the call must never be shown in the floating window.
      cover(true)
      activity?.moveTaskToBack(true)
    } else {
      unwatch()
    }
  }

  /** React Native stops every JavaScript timer while the activity is paused, unless a task is running. */
  private fun keepTimers() {
    main.removeCallbacks(releaseTimers)
    val react = appContext.reactContext as? ReactContext ?: return
    if (timers != null) return
    timers = HeadlessJsTaskContext.getInstance(react)
      .startTask(HeadlessJsTaskConfig("CallBackground", Arguments.createMap(), 0L, true))
  }

  /** A floating activity is always paused, and React Native does not draw changes while paused. */
  private fun keepDrawing() {
    val react = appContext.reactContext as? ReactContext ?: return
    if (!floating && visible) return
    val ui = UIManagerHelper.getUIManager(react, UIManagerType.FABRIC) as? LifecycleEventListener ?: return
    if (visible) ui.onHostResume() else ui.onHostPause()
  }

  private fun seen(changed: Activity, now: Boolean) {
    if (changed !== activity) return
    visible = now
    moved()
  }

  private fun moved() {
    keepDrawing()
    watchCamera(floating && visible)
    val place = if (!visible) "hidden" else if (floating) "floating" else "front"
    sendEvent(PLACE, mapOf("place" to place))
  }

  private fun watch(next: ComponentActivity) {
    if (activity === next) return
    unwatch()
    activity = next
    visible = next.lifecycle.currentState.isAtLeast(Lifecycle.State.STARTED)
    next.application.registerActivityLifecycleCallbacks(lifecycle)
    next.addOnPictureInPictureModeChangedListener(floatingChanged)
    moved()
  }

  private fun unwatch() {
    val last = activity ?: return
    activity = null
    floating = false
    covered = false
    watchCamera(false)
    last.application.unregisterActivityLifecycleCallbacks(lifecycle)
    last.removeOnPictureInPictureModeChangedListener(floatingChanged)
  }

  private fun watchCamera(on: Boolean) {
    if (on == watchingCamera) return
    watchingCamera = on
    camerasInUse.clear()
    val manager = context.getSystemService(Context.CAMERA_SERVICE) as CameraManager
    if (on) manager.registerAvailabilityCallback(cameras, main) else manager.unregisterAvailabilityCallback(cameras)
  }

  private fun cover(on: Boolean) {
    covered = on
    activity?.findViewById<View>(android.R.id.content)?.visibility = if (on) View.INVISIBLE else View.VISIBLE
  }

  private fun allowFloating(allowed: Boolean) {
    mayFloat = allowed
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      // Throws on devices without floating windows.
      runCatching { activity?.setPictureInPictureParams(floatingParams()) }
    }
  }

  @RequiresApi(Build.VERSION_CODES.O)
  private fun floatingParams(): PictureInPictureParams {
    val params = PictureInPictureParams.Builder().setAspectRatio(Rational(3, 4))
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) params.setAutoEnterEnabled(mayFloat)
    return params.build()
  }
}
