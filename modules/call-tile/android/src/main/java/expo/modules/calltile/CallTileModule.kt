package expo.modules.calltile

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class CallTileModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("CallTile")

    View(CallTileView::class) {
      Prop("trackId") { view: CallTileView, trackId: String -> view.trackId = trackId }
      // -1 for this phone's own camera.
      Prop("connection") { view: CallTileView, connection: Int -> view.connection = connection }
      Prop("mirror") { view: CallTileView, mirror: Boolean -> view.mirror = mirror }

      OnViewDidUpdateProps { view: CallTileView -> view.update() }
    }
  }
}
