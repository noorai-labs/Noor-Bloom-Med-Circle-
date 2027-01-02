import CryptoKit
import ExpoModulesCore
import Foundation

struct PackFile: Record {
  @Field var name: String = ""
  @Field var url: String = ""
  @Field var bytes: Int = 0
  @Field var sha256: String = ""
}

func problem(_ reason: String) -> Exception {
  Exception(name: "DictationException", description: "Dictation: \(reason)", code: reason)
}

private func isFull(_ error: Error) -> Bool {
  let error = error as NSError
  if error.domain == NSCocoaErrorDomain && error.code == NSFileWriteOutOfSpaceError {
    return true
  }
  if error.domain == NSPOSIXErrorDomain && error.code == Int(ENOSPC) {
    return true
  }
  return (error.userInfo[NSUnderlyingErrorKey] as? Error).map(isFull) ?? false
}

private func size(of file: URL) -> Int {
  guard let handle = try? FileHandle(forReadingFrom: file) else {
    return 0
  }
  defer { try? handle.close() }
  return Int((try? handle.seekToEnd()) ?? 0)
}

/// Speech models on this device, unpacked. They are large and can be downloaded again, so they are not backed up.
final class ModelStore {
  private let files = FileManager.default
  private let lock = NSLock()
  private var fetch: Fetch?

  private var folder: URL {
    files.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
      .appendingPathComponent("dictation", isDirectory: true)
  }

  // The hash in the name makes a newer model a different file.
  func url(of file: PackFile) -> URL {
    folder.appendingPathComponent("\(file.sha256.prefix(12))-\(file.name)")
  }

  func has(_ file: PackFile) -> Bool {
    files.fileExists(atPath: url(of: file).path)
  }

  func remove(_ file: PackFile) {
    try? files.removeItem(at: url(of: file))
  }

  func cancel() {
    lock.lock()
    defer { lock.unlock() }
    fetch?.cancel()
  }

  /// Blocks until the file is checked and in place. A broken download resumes on the next call.
  func download(_ file: PackFile, onProgress: @escaping (Int) -> Void) throws {
    if has(file) {
      return
    }
    let target = url(of: file)
    let part = target.appendingPathExtension("part")
    let unpacked = target.appendingPathExtension("tmp")
    do {
      try files.createDirectory(at: folder, withIntermediateDirectories: true)
      var values = URLResourceValues()
      values.isExcludedFromBackup = true
      var directory = folder
      try directory.setResourceValues(values)

      if size(of: part) > file.bytes {
        try files.removeItem(at: part)
      }
      if size(of: part) < file.bytes {
        try run(Fetch(file, into: part, onProgress: onProgress))
      }
      guard try sha256(part) == file.sha256 else {
        try? files.removeItem(at: part)
        throw problem("failed")
      }
      switch BloomSpeech.unpack(part.path, to: unpacked.path) {
      case .done:
        break
      case .noSpace:
        throw problem("storage")
      default:
        throw problem("failed")
      }
      for old in try files.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil)
      where old.lastPathComponent.hasSuffix("-" + file.name) {
        try files.removeItem(at: old)
      }
      try files.moveItem(at: unpacked, to: target)
      try? files.removeItem(at: part)
    } catch {
      try? files.removeItem(at: unpacked)
      throw (error as? Exception) ?? problem(isFull(error) ? "storage" : "failed")
    }
  }

  private func run(_ next: Fetch) throws {
    lock.lock()
    fetch = next
    lock.unlock()
    defer {
      lock.lock()
      fetch = nil
      lock.unlock()
    }
    try next.run()
  }

  private func sha256(_ file: URL) throws -> String {
    let handle = try FileHandle(forReadingFrom: file)
    defer { try? handle.close() }
    var hash = SHA256()
    while try autoreleasepool(invoking: { () -> Bool in
      guard let data = try handle.read(upToCount: 1 << 20), !data.isEmpty else {
        return false
      }
      hash.update(data: data)
      return true
    }) {}
    return hash.finalize().map { String(format: "%02x", $0) }.joined()
  }
}

/// One download, added to what an earlier try left in the part file. Any network will do, mobile data included.
private final class Fetch: NSObject, URLSessionDataDelegate {
  private let file: PackFile
  private let part: URL
  private let onProgress: (Int) -> Void
  private let finished = DispatchSemaphore(value: 0)
  private var session: URLSession?
  private var task: URLSessionDataTask?
  // Only on the serial delegate queue until the download has finished.
  private var handle: FileHandle?
  private var done = 0
  private var reported = 0
  private var failure: Exception?

  init(_ file: PackFile, into part: URL, onProgress: @escaping (Int) -> Void) throws {
    self.file = file
    self.part = part
    self.onProgress = onProgress
    super.init()
    guard let url = URL(string: file.url) else {
      throw problem("failed")
    }
    let configuration = URLSessionConfiguration.ephemeral
    configuration.urlCache = nil
    configuration.timeoutIntervalForRequest = 30
    let queue = OperationQueue()
    queue.maxConcurrentOperationCount = 1
    var request = URLRequest(url: url)
    request.setValue("identity", forHTTPHeaderField: "Accept-Encoding")
    let saved = size(of: part)
    if saved > 0 {
      request.setValue("bytes=\(saved)-", forHTTPHeaderField: "Range")
    }
    let session = URLSession(configuration: configuration, delegate: self, delegateQueue: queue)
    self.session = session
    task = session.dataTask(with: request)
  }

  func run() throws {
    task?.resume()
    finished.wait()
    // The session keeps its delegate until it is invalidated.
    session?.finishTasksAndInvalidate()
    if let failure {
      throw failure
    }
  }

  func cancel() {
    task?.cancel()
  }

  func urlSession(
    _ session: URLSession,
    dataTask: URLSessionDataTask,
    didReceive response: URLResponse,
    completionHandler: @escaping (URLSession.ResponseDisposition) -> Void
  ) {
    let status = (response as? HTTPURLResponse)?.statusCode
    guard status == 200 || status == 206 else {
      failure = problem("network")
      return completionHandler(.cancel)
    }
    do {
      if status == 200 {
        try Data().write(to: part)
      }
      let handle = try FileHandle(forWritingTo: part)
      done = Int(try handle.seekToEnd())
      self.handle = handle
      completionHandler(.allow)
    } catch {
      failure = problem(isFull(error) ? "storage" : "failed")
      completionHandler(.cancel)
    }
  }

  func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
    guard failure == nil, let handle else {
      return
    }
    do {
      guard done + data.count <= file.bytes else {
        try handle.truncate(atOffset: 0)
        throw problem("failed")
      }
      try handle.write(contentsOf: data)
      done += data.count
      if done - reported >= 500_000 || done == file.bytes {
        reported = done
        onProgress(done)
      }
    } catch {
      failure = error as? Exception ?? problem(isFull(error) ? "storage" : "failed")
      dataTask.cancel()
    }
  }

  func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
    try? handle?.close()
    handle = nil
    if failure == nil, error != nil || done < file.bytes {
      failure = problem("network")
    }
    finished.signal()
  }
}
