package expo.modules.calltile

import android.content.Context
import android.graphics.SurfaceTexture
import android.util.Log
import android.view.TextureView
import com.facebook.react.bridge.ReactContext
import com.oney.WebRTCModule.EglUtils
import com.oney.WebRTCModule.WebRTCModule
import com.oney.WebRTCModule.onTrackThread
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.views.ExpoView
import livekit.org.webrtc.EglBase
import livekit.org.webrtc.EglRenderer
import livekit.org.webrtc.GlRectDrawer
import livekit.org.webrtc.VideoTrack
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/**
 * The small video of a call. The library draws in a SurfaceView, which lies behind the window, so
 * over another video its rounded corners stay square. A TextureView is clipped like any view.
 */
class CallTileView(context: Context, appContext: AppContext) :
  ExpoView(context, appContext), TextureView.SurfaceTextureListener {
  var trackId = ""
  var connection = -1
  var mirror = false

  private val texture = TextureView(context).also {
    // Until the first frame the tile's own colour shows instead of black.
    it.isOpaque = false
    it.surfaceTextureListener = this
    addView(it, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
  }

  private var renderer: EglRenderer? = null
  private var wanted: Pair<Int, String>? = null

  // Track thread only.
  private var track: VideoTrack? = null

  fun update() {
    renderer?.setMirror(mirror)
    show()
  }

  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    val next = EglRenderer("CallTile")
    try {
      next.init(EglUtils.getRootEglBaseContext(), EglBase.CONFIG_PLAIN, GlRectDrawer())
    } catch (error: RuntimeException) {
      Log.e("CallTile", "Could not start drawing", error)
      return
    }
    next.setMirror(mirror)
    renderer = next
    fit()
    texture.surfaceTexture?.let { next.createEglSurface(it) }
    show()
  }

  /** The texture is a child, so it has already let go of its surface here. */
  override fun onDetachedFromWindow() {
    super.onDetachedFromWindow()
    val last = renderer ?: return
    renderer = null
    wanted = null
    onTrackThread {
      follow(null, last)
      last.release()
    }
  }

  override fun onSizeChanged(width: Int, height: Int, oldWidth: Int, oldHeight: Int) {
    super.onSizeChanged(width, height, oldWidth, oldHeight)
    fit()
  }

  /** Nothing takes frames from a texture that is not on screen, and drawing into it would then block. */
  override fun onVisibilityAggregated(isVisible: Boolean) {
    super.onVisibilityAggregated(isVisible)
    if (isVisible) renderer?.disableFpsReduction() else renderer?.pauseVideo()
  }

  /** The renderer crops the video to this shape, like object-fit: cover. */
  private fun fit() {
    if (width > 0 && height > 0) renderer?.setLayoutAspectRatio(width / height.toFloat())
  }

  private fun show() {
    val target = renderer ?: return
    val next = connection to trackId
    if (next == wanted) return
    wanted = next
    val webrtc = (appContext.reactContext as? ReactContext)?.getNativeModule(WebRTCModule::class.java)
    onTrackThread { follow(webrtc?.getTrack(next.first, next.second) as? VideoTrack, target) }
  }

  private fun follow(next: VideoTrack?, target: EglRenderer) {
    // Both throw once the track itself has been released.
    runCatching { track?.removeSink(target) }
    track = next
    runCatching { next?.addSink(target) }
  }

  override fun onSurfaceTextureAvailable(surface: SurfaceTexture, width: Int, height: Int) {
    renderer?.createEglSurface(surface)
  }

  override fun onSurfaceTextureDestroyed(surface: SurfaceTexture): Boolean {
    val released = CountDownLatch(1)
    renderer?.releaseEglSurface(released::countDown) ?: return true
    released.await(1, TimeUnit.SECONDS)
    return true
  }

  override fun onSurfaceTextureSizeChanged(surface: SurfaceTexture, width: Int, height: Int) = Unit

  override fun onSurfaceTextureUpdated(surface: SurfaceTexture) = Unit
}
