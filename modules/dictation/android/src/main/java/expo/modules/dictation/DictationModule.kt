package expo.modules.dictation

import android.annotation.SuppressLint
import android.app.ActivityManager
import android.content.Context
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaRecorder
import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import kotlin.concurrent.thread
import kotlin.math.sqrt

private const val RATE = 16_000
private const val PIECE = RATE / 25 // 40 ms

/**
 * Speech to text on the phone. Audio is held in memory only, and neither audio nor text is ever logged.
 * The speech thread owns the model and the session; the recorder thread only reads the microphone.
 */
class DictationModule : Module() {
  private val context: Context by lazy {
    appContext.reactContext?.applicationContext ?: throw Exceptions.ReactContextLost()
  }
  private val store by lazy { ModelStore(context) }
  private val downloads = Executors.newSingleThreadExecutor()
  private val speech = Executors.newSingleThreadExecutor()

  @Volatile private var recorder: Recorder? = null

  // Only on the speech thread.
  private var models = 0L
  private var loaded = ""
  private var session = 0L

  override fun definition() = ModuleDefinition {
    Name("Dictation")

    Events("onProgress", "onSpeech", "onProblem", "onLevel")

    Constant("available") {
      val memory = context.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager
      return@Constant Speech.loaded && !memory.isLowRamDevice
    }

    AsyncFunction("missing") { files: List<PackFile> ->
      return@AsyncFunction files.filterNot { store.fileOf(it).exists() }.map { it.name }
    }

    AsyncFunction("download") { file: PackFile, promise: Promise ->
      downloads.settle(promise) {
        store.download(file) { done -> sendEvent("onProgress", mapOf("done" to done.toDouble())) }
      }
    }

    Function("cancelDownload") { store.cancel() }

    AsyncFunction("start") { model: PackFile, vad: PackFile, language: String, promise: Promise ->
      speech.settle(promise) { start(model, vad, language) }
    }

    AsyncFunction("stop") { promise: Promise ->
      stopRecorder()
      speech.settle(promise) {
        if (session != 0L) send(Speech.finish(session))
        closeSession()
      }
    }

    AsyncFunction("cancel") { promise: Promise ->
      stopRecorder(drop = true)
      speech.settle(promise) { release() }
    }

    OnDestroy {
      store.cancel()
      downloads.shutdown()
      // On the speech thread, so that a start in progress is also undone.
      speech.execute {
        stopRecorder(drop = true)
        release()
        speech.shutdown()
      }
    }
  }

  private fun ExecutorService.settle(promise: Promise, work: () -> Unit) = execute {
    try {
      work()
      promise.resolve(null)
    } catch (e: CodedException) {
      promise.reject(e)
    } catch (e: Exception) {
      promise.reject(problem("failed", e))
    }
  }

  private fun start(model: PackFile, vad: PackFile, language: String) {
    closeSession()
    if (loaded != model.sha256) {
      release()
      val files = listOf(store.fileOf(model), store.fileOf(vad))
      models = Speech.load(files[0].path, files[1].path)
      if (models == 0L) {
        // A damaged file is downloaded again.
        files.forEach { it.delete() }
        throw problem("failed")
      }
      loaded = model.sha256
    }
    session = Speech.open(models, language)
    if (session == 0L) throw problem("failed")
    recorder = Recorder().also { it.start() }
  }

  private fun send(json: ByteArray?) {
    val text = json?.toString(Charsets.UTF_8) ?: return
    if (text != "[]") sendEvent("onSpeech", mapOf("json" to text))
  }

  private fun closeSession() {
    if (session != 0L) Speech.close(session)
    session = 0L
  }

  private fun release() {
    closeSession()
    if (models != 0L) Speech.unload(models)
    models = 0L
    loaded = ""
  }

  private fun stopRecorder(drop: Boolean = false) {
    recorder?.stop(drop)
    recorder = null
  }

  private inner class Recorder {
    @Volatile private var running = true
    @Volatile private var dropped = false
    private val audio = openMicrophone()
    private val reader = thread(start = false, name = "dictation-mic") { read() }

    fun start() = reader.start()

    /** Returns once the microphone is free. */
    fun stop(drop: Boolean) {
      dropped = drop
      running = false
      reader.join()
    }

    private fun read() {
      try {
        while (running) {
          val pcm = FloatArray(PIECE)
          val n = audio.read(pcm, 0, PIECE, AudioRecord.READ_BLOCKING)
          if (n < 0) {
            sendEvent("onProblem", mapOf("reason" to "mic"))
            break
          }
          if (n > 0) sendEvent("onLevel", mapOf("level" to levelOf(pcm, n)))
          speech.execute {
            if (!dropped && session != 0L) send(Speech.push(session, pcm, n))
          }
        }
      } finally {
        audio.release()
      }
    }
  }

  private fun levelOf(pcm: FloatArray, count: Int): Double {
    var power = 0.0
    for (i in 0 until count) power += pcm[i] * pcm[i]
    return minOf(1.0, sqrt(power / count))
  }

  @SuppressLint("MissingPermission") // The app asks before it calls start.
  private fun openMicrophone(): AudioRecord {
    val format = AudioFormat.ENCODING_PCM_FLOAT
    val channel = AudioFormat.CHANNEL_IN_MONO
    val smallest = AudioRecord.getMinBufferSize(RATE, channel, format)
    if (smallest <= 0) throw problem("mic")
    val audio = try {
      AudioRecord(
        MediaRecorder.AudioSource.VOICE_RECOGNITION, RATE, channel, format, maxOf(smallest, RATE * 4)
      )
    } catch (e: RuntimeException) {
      throw problem("mic", e)
    }
    try {
      if (audio.state != AudioRecord.STATE_INITIALIZED) throw problem("mic")
      audio.startRecording()
      if (audio.recordingState != AudioRecord.RECORDSTATE_RECORDING) throw problem("mic")
    } catch (e: Exception) {
      audio.release()
      throw problem("mic", e)
    }
    return audio
  }
}
