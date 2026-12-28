@file:Suppress("DEPRECATION") // Pre-Android 12 routing has no other API.

package expo.modules.callaudio

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.media.AudioAttributes
import android.media.AudioDeviceCallback
import android.media.AudioDeviceInfo
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

private const val CHANGE = "onChange"

/**
 * Owns the Android call audio session: mode, focus and output device.
 * Everything runs on the main thread. LiveKit's AudioSession must not run at the same time.
 */
class CallAudioModule : Module() {
  private val main = Handler(Looper.getMainLooper())
  // Kept after first use: stop() must still work once React has dropped its context.
  private val context: Context by lazy {
    appContext.reactContext?.applicationContext ?: throw Exceptions.ReactContextLost()
  }
  private val audio by lazy { context.getSystemService(Context.AUDIO_SERVICE) as AudioManager }

  private var started = false
  private var interrupted = false
  private var scoConnected = false
  private var savedMode = AudioManager.MODE_NORMAL
  private var savedSpeaker = false
  private var savedMicMute = false
  private var focusRequest: AudioFocusRequest? = null
  private var routeListener: AudioManager.OnCommunicationDeviceChangedListener? = null

  private val deviceCallback = object : AudioDeviceCallback() {
    override fun onAudioDevicesAdded(added: Array<out AudioDeviceInfo>?) {
      emit()
    }
    override fun onAudioDevicesRemoved(removed: Array<out AudioDeviceInfo>?) {
      emit()
    }
  }

  private val scoReceiver = object : BroadcastReceiver() {
    override fun onReceive(context: Context?, intent: Intent?) {
      val state = intent?.getIntExtra(AudioManager.EXTRA_SCO_AUDIO_STATE, -1)
      scoConnected = state == AudioManager.SCO_AUDIO_STATE_CONNECTED
      emit()
    }
  }

  private val focusListener = AudioManager.OnAudioFocusChangeListener { change ->
    main.post {
      if (!started) return@post
      when (change) {
        // A phone call owns the route until it gives focus back. A permanent loss never comes
        // back, and the visit goes on, so it does not count as an interruption.
        AudioManager.AUDIOFOCUS_LOSS_TRANSIENT -> {
          interrupted = true
          emit()
        }
        AudioManager.AUDIOFOCUS_GAIN -> {
          interrupted = false
          audio.mode = AudioManager.MODE_IN_COMMUNICATION
          emit(reset = true)
        }
      }
    }
  }

  override fun definition() = ModuleDefinition {
    Name("CallAudio")

    Events(CHANGE)

    AsyncFunction("start") {
      if (!started) start()
      return@AsyncFunction snapshot()
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("read") {
      return@AsyncFunction snapshot()
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("select") { id: String ->
      if (!started) throw CodedException("The call audio session is not running.")
      val device = devices().firstOrNull { idOf(it) == id }
        ?: throw CodedException("That audio output is no longer connected.")
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
        if (!audio.setCommunicationDevice(device)) {
          throw CodedException("Android refused that audio output.")
        }
      } else {
        selectLegacy(device)
      }
      return@AsyncFunction snapshot()
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("stop") {
      stop()
    }.runOnQueue(Queues.MAIN)

    OnDestroy {
      main.post { stop() }
    }
  }

  private fun start() {
    savedMode = audio.mode
    savedSpeaker = audio.isSpeakerphoneOn
    savedMicMute = audio.isMicrophoneMute
    started = true
    interrupted = false
    scoConnected = false
    requestFocus()
    audio.mode = AudioManager.MODE_IN_COMMUNICATION
    // The app mutes its own track. A device-wide mute left by another app would silence the call.
    audio.isMicrophoneMute = false
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      val listener = AudioManager.OnCommunicationDeviceChangedListener { emit() }
      routeListener = listener
      audio.addOnCommunicationDeviceChangedListener(context.mainExecutor, listener)
    } else {
      context.registerReceiver(scoReceiver, IntentFilter(AudioManager.ACTION_SCO_AUDIO_STATE_UPDATED))
    }
    audio.registerAudioDeviceCallback(deviceCallback, main)
    if (interrupted) emit()
  }

  private fun stop() {
    if (!started) return
    started = false
    audio.unregisterAudioDeviceCallback(deviceCallback)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      routeListener?.let { audio.removeOnCommunicationDeviceChangedListener(it) }
      routeListener = null
      audio.clearCommunicationDevice()
    } else {
      context.unregisterReceiver(scoReceiver)
      stopSco()
      audio.isSpeakerphoneOn = savedSpeaker
    }
    audio.isMicrophoneMute = savedMicMute
    audio.mode = savedMode
    abandonFocus()
  }

  private fun requestFocus() {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      val attributes = AudioAttributes.Builder()
        .setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION)
        .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
        .build()
      val request = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
        .setAudioAttributes(attributes)
        .setAcceptsDelayedFocusGain(true)
        .setOnAudioFocusChangeListener(focusListener, main)
        .build()
      focusRequest = request
      // During a phone call Android answers "delayed", and gives the sound once that call is over.
      interrupted = audio.requestAudioFocus(request) == AudioManager.AUDIOFOCUS_REQUEST_DELAYED
    } else {
      audio.requestAudioFocus(
        focusListener,
        AudioManager.STREAM_VOICE_CALL,
        AudioManager.AUDIOFOCUS_GAIN_TRANSIENT
      )
    }
  }

  private fun abandonFocus() {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      focusRequest?.let { audio.abandonAudioFocusRequest(it) }
      focusRequest = null
    } else {
      audio.abandonAudioFocus(focusListener)
    }
  }

  private fun selectLegacy(device: AudioDeviceInfo) {
    if (device.type == AudioDeviceInfo.TYPE_BLUETOOTH_SCO) {
      audio.isSpeakerphoneOn = false
      audio.startBluetoothSco()
      audio.isBluetoothScoOn = true
    } else {
      stopSco()
      audio.isSpeakerphoneOn = device.type == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER
    }
  }

  private fun stopSco() {
    audio.isBluetoothScoOn = false
    audio.stopBluetoothSco()
  }

  private fun devices(): List<AudioDeviceInfo> {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      return audio.availableCommunicationDevices.filter { kindOf(it) != null }
    }
    val found = audio.getDevices(AudioManager.GET_DEVICES_OUTPUTS).filter { kindOf(it) != null }
    // Before Android 12 a plugged-in headset always replaces the earpiece, so do not offer it.
    return if (found.any { replacesEarpiece(it) }) {
      found.filter { it.type != AudioDeviceInfo.TYPE_BUILTIN_EARPIECE }
    } else {
      found
    }
  }

  private fun activeDevice(devices: List<AudioDeviceInfo>): AudioDeviceInfo? {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) return audio.communicationDevice
    fun ofType(type: Int) = devices.firstOrNull { it.type == type }
    return when {
      scoConnected -> ofType(AudioDeviceInfo.TYPE_BLUETOOTH_SCO)
      audio.isSpeakerphoneOn -> ofType(AudioDeviceInfo.TYPE_BUILTIN_SPEAKER)
      else -> devices.firstOrNull { replacesEarpiece(it) }
        ?: ofType(AudioDeviceInfo.TYPE_BUILTIN_EARPIECE)
        ?: ofType(AudioDeviceInfo.TYPE_BUILTIN_SPEAKER)
    }
  }

  private fun replacesEarpiece(device: AudioDeviceInfo) =
    kindOf(device) == "wired" || device.type == AudioDeviceInfo.TYPE_HEARING_AID

  // Types newer than Android 7 are plain constants, so comparing them is safe on every version.
  private fun kindOf(device: AudioDeviceInfo): String? = when (device.type) {
    AudioDeviceInfo.TYPE_BUILTIN_SPEAKER -> "speaker"
    AudioDeviceInfo.TYPE_BUILTIN_EARPIECE -> "earpiece"
    AudioDeviceInfo.TYPE_WIRED_HEADSET,
    AudioDeviceInfo.TYPE_WIRED_HEADPHONES,
    AudioDeviceInfo.TYPE_USB_HEADSET,
    AudioDeviceInfo.TYPE_USB_DEVICE -> "wired"
    AudioDeviceInfo.TYPE_BLUETOOTH_SCO,
    AudioDeviceInfo.TYPE_BLE_HEADSET,
    AudioDeviceInfo.TYPE_HEARING_AID -> "bluetooth"
    else -> null
  }

  // AudioDeviceInfo.id changes when a device reconnects, so it cannot identify a choice.
  private fun idOf(device: AudioDeviceInfo): String = when (device.type) {
    AudioDeviceInfo.TYPE_BUILTIN_SPEAKER -> "speaker"
    AudioDeviceInfo.TYPE_BUILTIN_EARPIECE -> "earpiece"
    else -> "${device.type}:${device.productName}"
  }

  private fun nameOf(device: AudioDeviceInfo): String {
    // Android reports the phone's own model when the accessory has no name.
    val product = device.productName?.toString().orEmpty()
    val named = product.isNotBlank() && product != Build.MODEL
    return when (kindOf(device)) {
      "speaker" -> "Speaker"
      "earpiece" -> "Phone earpiece"
      "wired" -> if (named) product else "Wired headset"
      else -> if (named) product else "Bluetooth headset"
    }
  }

  private fun snapshot(reset: Boolean = false): Map<String, Any?> {
    val devices = devices()
    return mapOf(
      "outputs" to devices.distinctBy { idOf(it) }.map {
        mapOf("id" to idOf(it), "kind" to kindOf(it), "name" to nameOf(it))
      },
      "activeId" to activeDevice(devices)?.let { idOf(it) },
      "canSelect" to started,
      "interrupted" to interrupted,
      "reset" to reset
    )
  }

  private fun emit(reset: Boolean = false) {
    if (started) sendEvent(CHANGE, snapshot(reset))
  }
}
