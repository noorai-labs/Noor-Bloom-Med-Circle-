const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const ts = require("typescript");

function sosScreen(cloudMode, openURL) {
  const exports = {};
  const state = [];
  let cursor = 0;
  const named = new Proxy({}, { get: (_, name) => name });
  const React = {
    createElement: (type, props, ...children) => ({ type, props: props || {}, children }),
    useState: (initial) => {
      const i = cursor++;
      if (!(i in state)) state[i] = initial;
      return [state[i], (value) => (state[i] = value)];
    },
  };
  const modules = {
    react: { __esModule: true, default: React, ...React },
    "react-native": { Linking: { openURL }, Text: "Text", View: "View", Switch: "Switch" },
    "../cloud-config": { cloudMode },
    "../components": named,
  };
  const code = ts.transpileModule(fs.readFileSync("src/screens/account.tsx", "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React, esModuleInterop: true },
  }).outputText;
  vm.runInNewContext(code, { exports, require: (name) => modules[name] || {} });
  const inner = exports.SosScreen().type;
  return { name: inner.name, render: () => ((cursor = 0), inner()) };
}
const find = (node, type) =>
  !node || typeof node !== "object"
    ? undefined
    : node.type === type
      ? node
      : (Array.isArray(node) ? node : node.children || []).map((n) => find(n, type)).find(Boolean);

(async () => {
  const calls = [];
  const sos = sosScreen(true, async (url) => {
    calls.push(url);
    throw new Error("No phone app");
  });
  const page = sos.render();
  assert.equal(page.type, "Screen");
  assert.equal(page.props.anytime, true, "SOS must open signed out, while loading and without consent");
  assert.deepEqual(calls, [], "SOS must never dial by itself");
  find(page, "Button").props.onPress();
  assert.deepEqual(calls, ["tel:112"]);
  await new Promise((resolve) => setImmediate(resolve));
  assert.match(JSON.stringify(sos.render()), /could not start the call. Dial 112/);
  assert.match(JSON.stringify(page), /cannot request an ambulance or notify emergency contacts/);
  assert.equal(sosScreen(false).name, "DemoSosScreen");

  const screen = fs.readFileSync("src/components.tsx", "utf8");
  assert.match(screen, /if \(!ready && !anytime\) return null;\s+if \(\s+!noGuard &&\s+!anytime &&/);
  console.log("Passed: SOS page opens for everyone, calls 112 only on tap and shows the number if the call fails.");
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
