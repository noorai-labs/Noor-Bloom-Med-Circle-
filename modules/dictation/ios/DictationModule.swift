import ExpoModulesCore

/// Speech to text on the phone. Audio is held in memory only, and neither audio nor text is ever logged.
/// The speech queue owns the model and the session.
public class DictationModule: Module {
  private let speech = DispatchQueue(label: "expo.modules.dictation.speech", qos: .userInitiated)
  private let downloads = DispatchQueue(label: "expo.modules.dictation.downloads", qos: .utility)
  private let store = ModelStore()
  private let engine = BloomSpeech()
  // Only on the speech queue.
  private var loaded = ""

  private let lock = NSLock()
  private var current: Microphone?
  private var microphone: Microphone? {
    get {
      lock.lock()
      defer { lock.unlock() }
      return current
    }
    set {
      lock.lock()
      defer { lock.unlock() }
      current = newValue
    }
  }

  public func definition() -> ModuleDefinition {
    Name("Dictation")

    Events("onProgress", "onSpeech", "onProblem", "onLevel")

    Constant("available") { () -> Bool in
      BloomSpeech.isBuilt
    }

    AsyncFunction("missing") { (files: [PackFile]) -> [String] in
      files.filter { !self.store.has($0) }.map { $0.name }
    }

    AsyncFunction("download") { (file: PackFile, promise: Promise) in
      self.settle(promise, on: self.downloads) {
        try self.store.download(file) { done in
          self.sendEvent("onProgress", ["done": done])
        }
      }
    }

    Function("cancelDownload") {
      self.store.cancel()
    }

    AsyncFunction("start") { (model: PackFile, vad: PackFile, language: String, promise: Promise) in
      self.settle(promise, on: self.speech) {
        try self.start(model, vad, language)
      }
    }

    AsyncFunction("stop") { (promise: Promise) in
      // The microphone is free at once. The pieces already heard are still recognised.
      self.microphone?.stop()
      self.settle(promise, on: self.speech) {
        self.microphone = nil
        self.send(self.engine.finish())
        self.engine.closeSession()
      }
    }

    AsyncFunction("cancel") { (promise: Promise) in
      self.dropMicrophone()
      self.settle(promise, on: self.speech) {
        self.release()
      }
    }

    OnDestroy {
      self.store.cancel()
      // On the speech queue, so that a start in progress is also undone.
      self.speech.async {
        self.dropMicrophone()
        self.release()
      }
    }
  }

  private func settle(_ promise: Promise, on queue: DispatchQueue, _ work: @escaping () throws -> Void) {
    queue.async {
      do {
        try work()
        promise.resolve()
      } catch let error as Exception {
        promise.reject(error)
      } catch {
        promise.reject(problem("failed"))
      }
    }
  }

  private func start(_ model: PackFile, _ vad: PackFile, _ language: String) throws {
    if loaded != model.sha256 {
      release()
      guard engine.load(model: store.url(of: model).path, vad: store.url(of: vad).path) else {
        // A damaged file is downloaded again.
        store.remove(model)
        store.remove(vad)
        throw problem("failed")
      }
      loaded = model.sha256
    }
    guard engine.open(language: language) else {
      throw problem("failed")
    }
    let next = Microphone()
    next.onPiece = { [weak self, weak next] pcm in
      guard let self, let next else {
        return
      }
      let power = pcm.reduce(0) { $0 + $1 * $1 } / Float(pcm.count)
      self.sendEvent("onLevel", ["level": Double(min(1, power.squareRoot()))])
      self.speech.async {
        if self.microphone === next {
          self.send(self.engine.push(pcm, count: pcm.count))
        }
      }
    }
    next.onLost = { [weak self] in
      self?.sendEvent("onProblem", ["reason": "mic"])
    }
    microphone = next
    do {
      try next.start()
    } catch {
      microphone = nil
      throw problem("mic")
    }
  }

  private func send(_ json: String?) {
    if let json, json != "[]" {
      sendEvent("onSpeech", ["json": json])
    }
  }

  private func dropMicrophone() {
    let old = microphone
    microphone = nil
    old?.stop()
  }

  private func release() {
    engine.unload()
    loaded = ""
  }
}
