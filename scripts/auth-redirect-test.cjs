const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const ts = require("typescript");

function load() {
  const listeners = { url: [], change: [] };
  const fake = {
    Platform: { OS: "android" },
    Linking: {
      addEventListener: (_e, fn) => {
        listeners.url.push(fn);
        return { remove: () => (listeners.url = listeners.url.filter((f) => f !== fn)) };
      },
    },
    AppState: {
      addEventListener: (_e, fn) => {
        listeners.change.push(fn);
        return { remove: () => (listeners.change = listeners.change.filter((f) => f !== fn)) };
      },
    },
  };
  const browser = { openBrowserAsync: async () => ({ type: "opened" }) };
  const code = ts.transpileModule(fs.readFileSync("src/auth-redirect.ts", "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const exports = {};
  vm.runInNewContext(code, {
    exports,
    require: (name) =>
      name === "react-native" ? fake : name === "expo-web-browser" ? browser : assert.fail(name),
    setTimeout,
    clearTimeout,
    Promise,
  });
  const emit = {
    app: (state) => listeners.change.forEach((fn) => fn(state)),
    url: (url) => listeners.url.forEach((fn) => fn({ url })),
  };
  return { wait: exports.waitForAuthRedirect, emit, listeners };
}
const tick = (ms) => new Promise((r) => setTimeout(r, ms));
const redirect = "bloommed://sso-callback";
const callback = redirect + "?rotating_token_nonce=abc";

(async () => {
  {
    const { wait, emit, listeners } = load();
    const result = wait("https://accounts.google.com/x", redirect);
    emit.app("background");
    emit.app("active");
    await tick(200);
    emit.url(callback);
    assert.equal(await result, callback, "redirect after 'active' still completes sign-in");
    assert.equal(listeners.url.length + listeners.change.length, 0, "listeners removed");
  }
  {
    const { wait, emit } = load();
    const result = wait("https://accounts.google.com/x", redirect);
    emit.app("background");
    emit.url(callback);
    emit.app("active");
    assert.equal(await result, callback);
  }
  {
    const { wait, emit } = load();
    const result = wait("https://accounts.google.com/x", redirect);
    emit.app("background");
    emit.app("active");
    assert.equal(await result, null, "closing the browser resolves null");
  }
  {
    const { wait, emit } = load();
    const result = wait("https://accounts.google.com/x", redirect);
    emit.app("active");
    await tick(1700);
    emit.app("background");
    emit.url(callback);
    assert.equal(await result, callback, "initial active echo is ignored");
  }
  {
    const { wait, emit } = load();
    const result = wait("https://accounts.google.com/x", redirect);
    emit.url("bloommed://visit/1");
    emit.url(callback);
    assert.equal(await result, callback);
  }
  console.log(
    "Passed: Android auth redirect survives the app-active-first race, real cancels, early active echoes and unrelated links.",
  );
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
