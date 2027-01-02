import AVFoundation
import ExpoModulesCore

/// The microphone as 16 kHz mono in 40 ms pieces. Audio is held in memory only.
/// It borrows the shared audio session and gives it back as it was, so that a call can use it next.
final class Microphone {
  var onPiece: ([Float]) -> Void = { _ in }
  var onLost: () -> Void = {}

  private let session = AVAudioSession.sharedInstance()
  private let control = DispatchQueue(label: "expo.modules.dictation.microphone")
  private var engine: AVAudioEngine?
  private var observers: [NSObjectProtocol] = []
  private var borrowed: (AVAudioSession.Category, AVAudioSession.Mode, AVAudioSession.CategoryOptions)?

  func start() throws {
    try control.sync {
      borrowed = (session.category, session.mode, session.categoryOptions)
      do {
        try session.setCategory(.record, mode: .default)
        try session.setActive(true)
        try openEngine()
      } catch {
        close()
        throw error
      }
      observe(AVAudioSession.interruptionNotification) { [weak self] notification in
        let raw = notification.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt
        if raw == AVAudioSession.InterruptionType.began.rawValue {
          self?.onLost()
        }
      }
      observe(AVAudioSession.mediaServicesWereResetNotification) { [weak self] _ in
        self?.onLost()
      }
      // A headset was connected or removed: the engine has stopped and the input format may differ.
      observe(.AVAudioEngineConfigurationChange) { [weak self] notification in
        let changed = notification.object as? AVAudioEngine
        self?.control.async {
          self?.reopen(changed)
        }
      }
    }
  }

  /// Returns once the microphone is free.
  func stop() {
    control.sync { close() }
  }

  private func observe(_ name: Notification.Name, _ handler: @escaping (Notification) -> Void) {
    observers.append(
      NotificationCenter.default.addObserver(forName: name, object: nil, queue: nil, using: handler)
    )
  }

  private func openEngine() throws {
    let engine = AVAudioEngine()
    let input = engine.inputNode
    let format = input.outputFormat(forBus: 0)
    // A missing microphone shows as an empty format, and a tap with it would crash.
    guard format.sampleRate > 0, format.channelCount > 0, let pieces = Pieces(from: format) else {
      throw problem("mic")
    }
    let length = AVAudioFrameCount(format.sampleRate / 10)
    input.installTap(onBus: 0, bufferSize: length, format: format) { [weak self] buffer, _ in
      pieces.add(buffer) { self?.onPiece($0) }
    }
    self.engine = engine
    engine.prepare()
    try engine.start()
  }

  private func closeEngine() {
    engine?.inputNode.removeTap(onBus: 0)
    engine?.stop()
    engine = nil
  }

  private func reopen(_ changed: AVAudioEngine?) {
    guard let engine, engine === changed else {
      return
    }
    closeEngine()
    do {
      try openEngine()
    } catch {
      closeEngine()
      onLost()
    }
  }

  private func close() {
    observers.forEach { NotificationCenter.default.removeObserver($0) }
    observers = []
    closeEngine()
    guard let (category, mode, options) = borrowed else {
      return
    }
    borrowed = nil
    try? session.setActive(false, options: .notifyOthersOnDeactivation)
    try? session.setCategory(category, mode: mode, options: options)
  }
}

/// Converts what the microphone delivers. Used only from the tap of one engine.
private final class Pieces {
  private static let length = 640
  private let output: AVAudioFormat
  private let converter: AVAudioConverter
  private let ratio: Double
  private var waiting: AVAudioPCMBuffer?
  private var samples: [Float] = []

  init?(from input: AVAudioFormat) {
    guard
      let output = AVAudioFormat(
        commonFormat: .pcmFormatFloat32, sampleRate: 16_000, channels: 1, interleaved: false),
      let converter = AVAudioConverter(from: input, to: output)
    else {
      return nil
    }
    // The first channel, instead of a mix that the converter cannot make for every microphone.
    converter.channelMap = [0]
    self.output = output
    self.converter = converter
    ratio = output.sampleRate / input.sampleRate
  }

  func add(_ buffer: AVAudioPCMBuffer, _ emit: ([Float]) -> Void) {
    let capacity = AVAudioFrameCount(Double(buffer.frameLength) * ratio) + 64
    guard let converted = AVAudioPCMBuffer(pcmFormat: output, frameCapacity: capacity) else {
      return
    }
    waiting = buffer
    var error: NSError?
    converter.convert(to: converted, error: &error) { [self] _, status in
      guard let next = waiting else {
        status.pointee = .noDataNow
        return nil
      }
      waiting = nil
      status.pointee = .haveData
      return next
    }
    guard error == nil, let channel = converted.floatChannelData else {
      return
    }
    samples.append(contentsOf: UnsafeBufferPointer(start: channel[0], count: Int(converted.frameLength)))
    while samples.count >= Self.length {
      emit(Array(samples.prefix(Self.length)))
      samples.removeFirst(Self.length)
    }
  }
}
