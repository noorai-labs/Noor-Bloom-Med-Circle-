import AVFoundation
import ExpoModulesCore
import UIKit

private let changeEvent = "onChange"

/// Reads and changes the route of the session that LiveKit configures and activates.
/// It never sets the category, mode or active state itself.
public class CallAudioModule: Module {
  private struct Output {
    let id: String
    let kind: String
    let name: String
  }

  private let queue = DispatchQueue(label: "expo.modules.callaudio")
  private let session = AVAudioSession.sharedInstance()
  private var started = false
  private var interrupted = false
  // Headphones without a microphone only appear in the current route, so they
  // are remembered while the speaker override hides them.
  private var outputOnly: Output?

  public func definition() -> ModuleDefinition {
    Name("CallAudio")

    Events(changeEvent)

    AsyncFunction("start") { () -> [String: Any] in
      self.start()
      return self.snapshot()
    }.runOnQueue(queue)

    AsyncFunction("read") { () -> [String: Any] in
      return self.snapshot()
    }.runOnQueue(queue)

    AsyncFunction("select") { (id: String) -> [String: Any] in
      try self.select(id)
      return self.snapshot()
    }.runOnQueue(queue)

    AsyncFunction("stop") {
      self.stop()
    }.runOnQueue(queue)

    OnDestroy {
      self.queue.sync { self.stop() }
    }
  }

  private func start() {
    if started {
      return
    }
    started = true
    interrupted = false
    outputOnly = nil
    let center = NotificationCenter.default
    center.addObserver(
      self,
      selector: #selector(routeChanged(_:)),
      name: AVAudioSession.routeChangeNotification,
      object: session
    )
    center.addObserver(
      self,
      selector: #selector(sessionInterrupted(_:)),
      name: AVAudioSession.interruptionNotification,
      object: session
    )
  }

  private func stop() {
    if !started {
      return
    }
    started = false
    let center = NotificationCenter.default
    center.removeObserver(self, name: AVAudioSession.routeChangeNotification, object: session)
    center.removeObserver(self, name: AVAudioSession.interruptionNotification, object: session)
    // Both fail harmlessly when LiveKit has already released the session.
    try? session.overrideOutputAudioPort(.none)
    try? session.setPreferredInput(nil)
  }

  private func select(_ id: String) throws {
    guard started, session.category == .playAndRecord else {
      throw Exception(name: "CallAudioNotReady", description: "The call audio session is not running.")
    }
    guard outputs().contains(where: { $0.id == id }) else {
      throw Exception(name: "CallAudioGone", description: "That audio output is no longer connected.")
    }
    if id == "speaker" {
      try session.overrideOutputAudioPort(.speaker)
      return
    }
    let inputs = session.availableInputs ?? []
    let input = id == "earpiece"
      ? inputs.first { $0.portType == .builtInMic }
      : inputs.first { describe($0).id == id }
    try session.setPreferredInput(input)
    try session.overrideOutputAudioPort(.none)
  }

  @objc private func routeChanged(_ notification: Notification) {
    let raw = notification.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt
    let reason = raw.flatMap { AVAudioSession.RouteChangeReason(rawValue: $0) }
    queue.async {
      if reason == .oldDeviceUnavailable {
        self.outputOnly = nil
      }
      // WebRTC changing the category drops the speaker override.
      self.emit(reset: reason == .categoryChange)
    }
  }

  @objc private func sessionInterrupted(_ notification: Notification) {
    let raw = notification.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt
    let began = raw == AVAudioSession.InterruptionType.began.rawValue
    queue.async {
      self.interrupted = began
      self.emit(reset: !began)
    }
  }

  private func emit(reset: Bool) {
    if started {
      sendEvent(changeEvent, snapshot(reset: reset))
    }
  }

  private func describe(_ port: AVAudioSessionPortDescription) -> Output {
    switch port.portType {
    case .builtInSpeaker:
      return Output(id: "speaker", kind: "speaker", name: "Speaker")
    case .builtInReceiver:
      return Output(id: "earpiece", kind: "earpiece", name: "iPhone earpiece")
    case .headphones, .headsetMic, .lineOut, .lineIn:
      return Output(id: "wired", kind: "wired", name: "Wired headset")
    case .usbAudio:
      return Output(id: "usb", kind: "wired", name: port.portName)
    case .bluetoothHFP, .bluetoothA2DP, .bluetoothLE:
      // The same headset has one uid per profile, "address-profile".
      let address = port.uid.split(separator: "-").first.map(String.init) ?? port.uid
      return Output(id: "bluetooth:\(address)", kind: "bluetooth", name: port.portName)
    default:
      // CarPlay, AirPlay and HDMI. Input and output ports differ only in uid.
      return Output(id: port.portType.rawValue, kind: "default", name: port.portName)
    }
  }

  private func outputs() -> [Output] {
    var found = [Output(id: "speaker", kind: "speaker", name: "Speaker")]
    for input in session.availableInputs ?? [] where input.portType != .builtInMic {
      let output = describe(input)
      if !found.contains(where: { $0.id == output.id }) {
        found.append(output)
      }
    }
    if let current = session.currentRoute.outputs.first {
      let output = describe(current)
      if output.kind == "earpiece" {
        outputOnly = nil
      } else if !found.contains(where: { $0.id == output.id }) {
        outputOnly = output
      }
    }
    if let extra = outputOnly, !found.contains(where: { $0.id == extra.id }) {
      found.append(extra)
    }
    // iOS cannot use the receiver while headphones are plugged in, and iPads have none.
    if UIDevice.current.userInterfaceIdiom == .phone, !found.contains(where: { $0.kind == "wired" }) {
      found.insert(Output(id: "earpiece", kind: "earpiece", name: "iPhone earpiece"), at: 1)
    }
    return found
  }

  private func snapshot(reset: Bool = false) -> [String: Any] {
    let active = session.currentRoute.outputs.first.map { describe($0).id }
    return [
      "outputs": outputs().map { ["id": $0.id, "kind": $0.kind, "name": $0.name] },
      "activeId": active.map { $0 as Any } ?? NSNull(),
      // Routing calls are only legal once LiveKit has set the call category.
      "canSelect": started && session.category == .playAndRecord,
      "interrupted": interrupted,
      "reset": reset
    ]
  }
}
