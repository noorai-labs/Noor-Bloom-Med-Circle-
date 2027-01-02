package expo.modules.dictation

/** The TinyASR library, built by build-tinyasr.sh. A build without it still runs, with [loaded] false. */
internal object Speech {
  val loaded = try {
    System.loadLibrary("bloomdictation")
    true
  } catch (e: UnsatisfiedLinkError) {
    false
  }

  // Zero means failure. Results are UTF-8 JSON.
  external fun load(model: String, vad: String): Long
  external fun open(models: Long, language: String): Long
  external fun push(session: Long, pcm: FloatArray, count: Int): ByteArray?
  external fun finish(session: Long): ByteArray?
  external fun close(session: Long)
  external fun unload(models: Long)
}
