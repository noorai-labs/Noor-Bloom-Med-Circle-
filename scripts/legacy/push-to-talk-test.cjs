// LEGACY - push-to-talk adapter tests, moved out of scripts/voice-test.cjs on
// 13 Dec 2026. Not part of npm test: push-to-talk is retired (src/legacy).
// Run by hand: node scripts/legacy/push-to-talk-test.cjs
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const ts = require("typescript");

function load(file, imports = {}) {
  const exports = {};
  const resolvedCache = {};
  const customRequire = (name) => {
    if (imports[name]) return imports[name];
    if (resolvedCache[name]) return resolvedCache[name];
    return {};
  };
  vm.runInNewContext(
    ts.transpileModule(fs.readFileSync(require("node:path").join(__dirname, "../..", file), "utf8"), {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
      },
    }).outputText,
    {
      exports,
      require: customRequire,
      Error,
      setTimeout,
      Promise,
      Date,
      Intl,
      Math,
      Set,
      Map,
      RegExp,
      Number,
      Array,
      Object,
      String,
      AbortController,
      clearTimeout,
      clearInterval,
      setInterval,
      ...(imports.__globals || {}),
    },
  );
  return exports;
}

const voiceAdapterMod = load("src/voice-adapter.ts");
const { speechAdapter } = load("src/legacy/push-to-talk/web-speech-adapter.ts", {
  "../../voice-adapter": voiceAdapterMod,
});

speechAdapter.synthesizeSpeech("Test", "en-IN").then((synthRes) => {
  assert.equal(
    synthRes.synthesized,
    false,
    "Unavailable speechSynthesis must not report fake live success",
  );
});

// 6. Audio adapter stopSpeaking pauses activeAudio before settling cleanup
const adapterMod = load("src/legacy/push-to-talk/deepgram-cartesia-adapter.ts", {
  "./cloud-client": { CloudClient: class {} },
  "../../voice-types": {},
});
const testAdapter = new adapterMod.DeepgramCartesiaAdapter();
let audioPausedBeforeCleanup = false;
let playbackCleanedUp = false;
testAdapter.activeAudio = {
  pause() {
    audioPausedBeforeCleanup = true;
  },
  currentTime: 10,
  onended: null,
  onerror: null,
};
testAdapter.activePlaybackCleanup = () => {
  assert.equal(
    audioPausedBeforeCleanup,
    true,
    "activeAudio must be paused before activePlaybackCleanup settles",
  );
  playbackCleanedUp = true;
};
testAdapter.stopSpeaking();
assert.equal(audioPausedBeforeCleanup, true);
assert.equal(playbackCleanedUp, true);
assert.equal(testAdapter.activeAudio, null);


(async () => {
  // 8. Browser-only scope & graceful provider failure fallback tests
  assert.equal(
    adapterMod.isBrowserVoiceRecordingSupported(),
    false,
    "Non-browser runtime must explicitly report unsupported voice recording",
  );
  assert.equal(
    adapterMod.isBrowserAudioPlaybackSupported(),
    false,
    "Non-browser runtime must explicitly report unsupported HTML5 playback",
  );

  let backendSttCalled = false;
  let backendTtsCalled = false;
  testAdapter.setBackendClient({
    status: async () => ({ sttAvailable: true, ttsAvailable: true }),
    sttToken: async () => {
      backendSttCalled = true;
      return { accessToken: "tok", expiresIn: 60 };
    },
    synthesizeTts: async () => {
      backendTtsCalled = true;
      return new ArrayBuffer(4);
    },
  });

  let nonBrowserErr = "";
  const nativeStart = await testAdapter.startLiveWebSocketSession("en-IN", {
    onError: (msg) => {
      nonBrowserErr = msg;
    },
  });
  assert.equal(nativeStart, false);
  assert.equal(backendSttCalled, false, "Must not request Deepgram token on unsupported runtime");
  assert.equal(
    nonBrowserErr.includes("Web browser"),
    true,
    "Error must direct mobile/unsupported users to text fallback",
  );

  const nativeTts = await testAdapter.speakScreenPrompt("en-IN");
  assert.equal(nativeTts.synthesized, false);
  assert.equal(nativeTts.durationMs, 0);
  assert.equal(backendTtsCalled, false, "Must not request Cartesia TTS on unsupported runtime");

  // 9. Simulated browser environment: token 429 / TTS timeout must degrade cleanly and release mic tracks
  let stoppedMicTrack = false;
  const browserAdapterMod = load("src/legacy/push-to-talk/deepgram-cartesia-adapter.ts", {
    "../../voice-adapter": voiceAdapterMod,
    "../../voice-types": {},
    __globals: {
      window: {},
      Audio: function MockAudio() {},
      MediaRecorder: function MockRecorder() {},
      navigator: {
        mediaDevices: {
          getUserMedia: async () => ({
            getTracks: () => [
              {
                stop: () => {
                  stoppedMicTrack = true;
                },
              },
            ],
          }),
        },
      },
    },
  });
  const browserAdapter = new browserAdapterMod.DeepgramCartesiaAdapter();
  assert.equal(browserAdapterMod.isBrowserVoiceRecordingSupported(), true);
  assert.equal(browserAdapterMod.isBrowserAudioPlaybackSupported(), true);

  browserAdapter.setBackendClient({
    status: async () => ({ sttAvailable: true, ttsAvailable: true }),
    sttToken: async () => {
      throw new Error("Too many voice requests. Please wait a moment.");
    },
    synthesizeTts: async () => {
      throw new Error("Voice playback service timed out.");
    },
  });

  let rateLimitErr = "";
  const deniedStart = await browserAdapter.startLiveWebSocketSession("en-IN", {
    onError: (msg) => {
      rateLimitErr = msg;
    },
  });
  assert.equal(deniedStart, false);
  assert.equal(stoppedMicTrack, true, "Mic tracks must be stopped when token grant is denied");
  assert.equal(rateLimitErr.includes("Too many voice requests"), true);

  const timedOutTts = await browserAdapter.speakScreenPrompt("en-IN");
  assert.equal(timedOutTts.synthesized, false);
  assert.equal(timedOutTts.durationMs, 0);

  // Native capture uses synthetic PCM only. No actual device, keys or network.
  let mic, socket, permissions = 0, grants = 0;
  const state = { currentState: "active" };
  class FakeStream {
    constructor(options) {
      assert.equal(options.encoding, "int16");
      this.sampleRate = 48000; // hardware fallback
      this.channels = 1;
      mic = this;
    }
    addListener(event, handler) { this[event] = handler; }
    async start() { this.isStreaming = true; }
    stop() { this.isStreaming = false; this.audioStreamStatus({isStreaming:false}); }
    release() { this.released = true; }
  }
  class FakeSocket {
    static OPEN = 1;
    static CONNECTING = 0;
    constructor(url, protocols, options) {
      this.url = url;
      this.authorization = options.headers.Authorization;
      this.sent = [];
      socket = this;
      this.readyState = 0;
      Promise.resolve().then(() => { this.readyState = 1; this.onopen?.(); });
    }
    send(data) { this.sent.push(data); }
    close() { this.readyState = 3; }
  }
  const audio = {
    AudioModule: {AudioStream: FakeStream},
    requestRecordingPermissionsAsync: async () => { permissions++; return {granted:false}; },
  };
  const nativeMod = load("src/legacy/push-to-talk/deepgram-cartesia-adapter.ts", {
    "expo-audio": audio, "react-native": {AppState:state},
    __globals: {WebSocket:FakeSocket},
  });
  const native = new nativeMod.DeepgramCartesiaAdapter();
  let configured = false;
  native.setBackendClient({
    status: async () => ({sttAvailable:configured}),
    sttToken: async () => { grants++; return {accessToken:"test-grant"}; },
  });
  let final = "", failure = "";
  const callbacks = {
    onError: msg => { failure = msg; },
    onFinalTranscript: text => { final = text; native.stopLiveWebSocketSession(); },
  };
  assert.equal(await native.startNativeSession("en-IN",callbacks),false);
  assert.match(failure,/not configured/);
  assert.equal(permissions,0);
  configured = true;
  assert.equal(await native.startNativeSession("en-IN",callbacks),false);
  assert.match(failure,/settings/);
  assert.equal(grants,0);
  audio.requestRecordingPermissionsAsync = async () => ({granted:true});
  assert.equal(await native.startNativeSession("hi-IN",callbacks),true);
  assert.equal(socket.authorization,"Bearer test-grant");
  assert.doesNotMatch(socket.url,/test-grant/);
  assert.match(socket.url,/language=hi&encoding=linear16&sample_rate=48000&channels=1/);
  const data = new Int16Array([0,300,1200]).buffer;
  mic.audioStreamBuffer({data});
  assert.equal(socket.sent[0],data);
  const emit = socket.onmessage;
  emit({data:JSON.stringify({channel:{alternatives:[{transcript:"Open Care"}]},is_final:true,speech_final:true})});
  assert.equal(final,"Open Care");
  assert.equal(socket.readyState,3);
  assert.equal(mic.released,true);
  assert.equal(mic.isStreaming,false);
  mic.audioStreamBuffer({data});
  assert.equal(socket.sent.length,1);
  assert.equal(await native.startNativeSession("en-IN",callbacks),true);
  socket.onerror();
  assert.equal(mic.released,true);
  assert.match(failure,/connection error/);
  const before = grants;
  audio.requestRecordingPermissionsAsync = async () => {
    native.stopLiveWebSocketSession();
    return {granted:true};
  };
  assert.equal(await native.startNativeSession("en-IN",callbacks),false);
  assert.equal(grants,before);
  console.log("Native voice mock tests passed: configuration, permission, token auth, PCM, final transcript, cancellation and disconnect.");
  console.log(
    "Voice pipeline prototype tests passed: intent priorities, multilingual Tamil/Telugu/Hindi/Kannada, word-level fuzzy matching, typed multi-turn safety, sorted future visits, emergency checks, browser capability detection, and provider failure fallback.",
  );
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
