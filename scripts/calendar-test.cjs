const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const ts = require("typescript");

function load(path, imports = {}) {
  const exports = {};
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(path, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, {
    exports, require: name => imports[name] || {}, Request, Response, Headers, URL, URLSearchParams, console,
    fetch: (...args) => mockFetch(...args),
  });
  return exports;
}

let mockFetch;
const { calendarEvent, addGoogleEvent } = load("src/appointment-calendar.ts");
const worker = load("backend/worker.ts", {
  "./http-error": load("backend/http-error.ts"),
  "@clerk/backend": { verifyToken: async () => ({ iss: "mock", sub: "mock", sid: "mock" }) },
}).default;
const env = {
  ALLOWED_ORIGINS: "", AUTHORIZED_PARTIES: "", CLERK_JWT_KEY: "mock", CLERK_ISSUER: "mock",
  GOOGLE_CALENDAR_CLIENT_ID: "mock", GOOGLE_CALENDAR_CLIENT_SECRET: "mock",
};
const callback = "https://mock.invalid/v1/calendar/callback";
const exchange = (redirect_uri, auth = true) => worker.fetch(new Request("https://mock.invalid/v1/calendar/exchange", {
  method: "POST", headers: auth ? { Authorization: "Bearer mock" } : {},
  body: JSON.stringify({ code: "mock", code_verifier: "a".repeat(43), redirect_uri }),
}), env, {});

async function test() {
  const visit = { id: "v1", date: "2026-12-20", status: "Requested", notes: "sensitive", name: "sensitive" };
  const { contents, event } = calendarEvent(visit, "09:30");
  assert.match(contents, /DTSTART:20261220T040000Z\r\nDTEND:20261220T043000Z/);
  assert.match(contents, /STATUS:TENTATIVE/);
  assert.doesNotMatch(contents + JSON.stringify(event), /sensitive/);
  assert.equal(event.start.dateTime, "2026-12-20T04:00:00.000Z");
  assert.equal(calendarEvent({ ...visit, status: "Confirmed" }, "09:30").event.status, "confirmed");
  const redirect = await worker.fetch(new Request(callback + "?state=x&code=y&redirect_uri=evil"), env, {});
  assert.equal(redirect.headers.get("location"), "bloommed://calendar-callback?code=y&state=x");
  assert.equal((await exchange(callback, false)).status, 401);
  assert.equal((await exchange("https://other.invalid")).status, 400);
  mockFetch = async () => Response.json({ access_token: "mock", expires_in: 300, scope: "" });
  assert.equal((await exchange(callback)).status, 403);
  mockFetch = async (url, init) => {
    assert.equal(url, "https://oauth2.googleapis.com/token");
    assert.equal(init.body.get("redirect_uri"), callback);
    return Response.json({ access_token: "mock", expires_in: 300, refresh_token: "ignore",
      scope: "https://www.googleapis.com/auth/calendar.events.owned" });
  };
  const response = await exchange(callback);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.deepEqual(await response.json(), { token: "mock", expiresIn: 300 });
  mockFetch = async (url, init) => {
    assert.ok(url.endsWith("/calendars/primary/events"));
    assert.equal(init.headers.Authorization, "Bearer mock");
    assert.equal(init.body, JSON.stringify(event));
    return Response.json({});
  };
  assert.equal(await addGoogleEvent("mock", event), "added");
  mockFetch = async () => new Response(null, { status: 401 });
  assert.equal(await addGoogleEvent("mock", event), "expired");
  mockFetch = async () => new Response(null, { status: 403 });
  await assert.rejects(addGoogleEvent("mock", event));
  console.log("Passed calendar export, mock OAuth exchange and event insertion.");
}
test().catch(error => { console.error(error); process.exitCode = 1; });
