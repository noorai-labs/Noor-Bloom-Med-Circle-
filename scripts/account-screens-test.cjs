const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const ts = require("typescript");

function openScreen(file, name, extra) {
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
    "../components": named,
    ...extra,
  };
  const code = ts.transpileModule(fs.readFileSync(file, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React, esModuleInterop: true },
  }).outputText;
  vm.runInNewContext(code, { exports, require: (name) => modules[name] || {} });
  const inner = exports[name]().type;
  return { name: inner.name, render: () => ((cursor = 0), inner()) };
}
const sosScreen = (cloudMode, openURL) =>
  openScreen("src/screens/account.tsx", "SosScreen", {
    "react-native": { Linking: { openURL }, Text: "Text", View: "View", Switch: "Switch" },
    "../cloud-config": { cloudMode },
  });
class CloudError extends Error {}

/** Taps "Delete my account" and reports the calls made, in order, and the page shown afterwards. */
async function deleteAccount({ word = "DELETE", server, clerk } = {}) {
  const steps = [];
  const step = (name, failure) => async () => {
    steps.push(name);
    if (failure) throw failure;
  };
  const page = openScreen("src/screens/delete-account.tsx", "DeleteAccountScreen", {
    "react-native": { View: "View" },
    "expo-router": { Redirect: "Redirect", router: { replace: () => {} } },
    "@clerk/expo": { useUser: () => ({ user: { delete: step("clerk", clerk) } }) },
    "../cloud-api": { CloudError },
    "../cloud-config": { cloudMode: true },
    "../store": {
      useClinic: () => ({ notify: () => {}, cloud: { deleteAccount: step("server", server), signOut: step("signOut") } }),
    },
  });
  find(page.render(), "Field").props.onChange(word);
  const button = find(page.render(), "Button").props;
  if (!button.disabled) button.onPress();
  await new Promise((resolve) => setImmediate(resolve));
  return { steps: steps.join(), text: JSON.stringify(page.render()) };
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

  assert.equal((await deleteAccount()).steps, "server,clerk,signOut");
  assert.equal((await deleteAccount({ word: "delet" })).steps, "");
  const refused = await deleteAccount({ server: new CloudError("A visit is in progress.") });
  assert.equal(refused.steps, "server", "The sign-in must stay until the server data is gone");
  assert.match(refused.text, /A visit is in progress/);
  const offline = await deleteAccount({ server: new Error("Aborted") });
  assert.equal(offline.steps, "server");
  assert.match(offline.text, /could not confirm that your account was deleted/);
  const left = await deleteAccount({ clerk: new Error("Self deletion is off") });
  assert.equal(left.steps, "server,clerk");
  assert.match(left.text, /We could not remove your sign-in/);

  const screen = fs.readFileSync("src/components.tsx", "utf8");
  assert.match(screen, /if \(!ready && !anytime\) return null;\s+if \(\s+!noGuard &&\s+!anytime &&/);

  const home = fs.readFileSync("src/screens/home.tsx", "utf8").replaceAll("\r\n", "\n");
  const greet = new Function(
    ts.transpile(home.match(/function greetingPeriod[\s\S]+?\n}\n/)[0] + home.match(/function greetingWord[\s\S]+?\n}\n/)[0]) +
      "return (h, m) => greetingWord(new Date(2026, 11, 28, h, m)) + ' ' + greetingPeriod(new Date(2026, 11, 28, h, m));",
  )();
  for (const [h, m, expected] of [
    [0, 0, "evening night"], [3, 59, "evening night"], [4, 0, "morning night"], [6, 30, "morning morning"],
    [12, 0, "afternoon afternoon"], [16, 30, "evening evening"], [19, 44, "evening night"], [23, 59, "evening night"],
  ])
    assert.equal(greet(h, m), expected, `greeting and artwork at ${h}:${m}`);
  console.log("Passed: SOS page opens for everyone, calls 112 only on tap and shows the number if the call fails. Account deletion removes the sign-in only after the server data.");
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
