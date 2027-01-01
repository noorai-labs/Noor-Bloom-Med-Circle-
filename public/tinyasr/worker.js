// Runs TinyASR (https://github.com/dkaraush/tinyasr, Apache 2.0, see LICENSE) away from the page.
// tinyasr.wasm is web/tinyasr.wasm from commit 82df8aaa266baacd80f54f80459028dd24e55b31.
// Audio and text stay in this browser. Never log them.

let x = null;
let models = 0;
let loaded = "";
let session = 0;

const problem = (reason) => Object.assign(new Error(reason), { reason });
const memory = () => new Uint8Array(x.memory.buffer);
function read(p) {
  const m = memory();
  let end = p;
  while (m[end]) end++;
  return new TextDecoder().decode(m.slice(p, end));
}
function withBytes(bytes, use) {
  const p = x.tinyasr_alloc(bytes.length);
  memory().set(bytes, p);
  try {
    return use(p, bytes.length);
  } finally {
    x.tinyasr_dealloc(p, bytes.length);
  }
}
const emit = (p) => {
  const events = p ? JSON.parse(read(p)) : [];
  if (events.length) postMessage({ events });
};

async function supported() {
  if (x) return true;
  const response = await fetch("/tinyasr/tinyasr.wasm").catch(() => null);
  if (!response?.ok) throw problem("network");
  const bytes = await response.arrayBuffer();
  // An old browser cannot compile the vector instructions.
  if (!WebAssembly.validate(bytes)) return false;
  const { instance } = await WebAssembly.instantiate(bytes, {
    env: { now: () => performance.now() / 1000 },
  });
  x = instance.exports;
  return true;
}

const folder = async () =>
  (await navigator.storage.getDirectory()).getDirectoryHandle("tinyasr", {
    create: true,
  });

async function missing(files) {
  const dir = await folder();
  const out = [];
  for (const file of files) {
    const saved = await dir.getFileHandle(file.name).then(
      (h) => h.getFile(),
      () => null,
    );
    if (saved?.size !== file.bytes) out.push(file);
  }
  return out;
}

async function matches(bytes, file) {
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return (
    Array.from(hash, (b) => b.toString(16).padStart(2, "0")).join("") ===
    file.sha256
  );
}

let downloading = null;

async function downloadFile(dir, file, progress, signal) {
  const name = file.name + ".part";
  const part = await dir.getFileHandle(name, { create: true });
  const out = await part.createSyncAccessHandle();
  let good = false;
  try {
    let at = out.getSize();
    if (at > file.bytes) at = 0;
    if (at < file.bytes) {
      const response = await fetch(file.url, {
        headers: at ? { Range: `bytes=${at}-` } : {},
        cache: "no-store",
        credentials: "omit",
        referrerPolicy: "no-referrer",
        signal,
      }).catch(() => null);
      if (!response?.ok) throw problem("network");
      if (response.status !== 206) at = 0;
      out.truncate(at);
      const reader = response.body.getReader();
      for (;;) {
        const { done, value } = await reader.read().catch(() => {
          throw problem("network");
        });
        if (done) break;
        if (at + value.length > file.bytes) throw problem("failed");
        out.write(value, { at });
        at += value.length;
        progress(at);
      }
      out.flush();
      if (at < file.bytes) throw problem("network");
    }
    const bytes = new Uint8Array(file.bytes);
    out.read(bytes, { at: 0 });
    good = await matches(bytes, file);
  } finally {
    out.close();
  }
  if (!good) {
    await dir.removeEntry(name);
    throw problem("failed");
  }
  await part.move(file.name);
}

async function download(files) {
  const dir = await folder();
  const { signal } = (downloading = new AbortController());
  let before = 0;
  for (const file of files) {
    await downloadFile(
      dir,
      file,
      (at) => postMessage({ progress: before + at }),
      signal,
    );
    before += file.bytes;
  }
}

async function open(file) {
  const dir = await folder();
  const saved = await (await dir.getFileHandle(file.name)).getFile();
  const bytes = await saved.arrayBuffer();
  if (!(await matches(bytes, file))) {
    await dir.removeEntry(file.name);
    throw problem("failed");
  }
  const raw = new Blob([bytes])
    .stream()
    .pipeThrough(new DecompressionStream("gzip"));
  return new Uint8Array(await new Response(raw).arrayBuffer());
}

function orThrow(make) {
  return withBytes(new Uint8Array(512), (error) => {
    const p = make(error, 512);
    if (!p) throw problem("failed");
    return p;
  });
}

function close() {
  if (session) x.tinyasr_session_free(session);
  session = 0;
}

async function start({ model, vad, language }) {
  close();
  if (loaded !== model.name) {
    const files = [await open(model), await open(vad)];
    if (models) x.tinyasr_free(models);
    models = 0;
    loaded = "";
    models = withBytes(files[0], (a, an) =>
      withBytes(files[1], (v, vn) =>
        orThrow((e, n) => x.tinyasr_load(a, an, v, vn, e, n)),
      ),
    );
    loaded = model.name;
  }
  session = withBytes(new TextEncoder().encode(language + "\0"), (lang) =>
    orThrow((e, n) =>
      // Greedy search and low CPU, so that one thread keeps up with speech.
      x.tinyasr_session_new(models, lang, x.tinyasr_clock(), 1, 1, e, n),
    ),
  );
}

function audio({ pcm }) {
  if (!session) return;
  withBytes(new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength), (p) =>
    emit(x.tinyasr_session_push(session, p, pcm.length)),
  );
}

function stop() {
  if (session) emit(x.tinyasr_session_finish(session));
  close();
}

const handlers = {
  supported,
  missing: (m) => missing(m.files),
  download: (m) => download(m.files),
  // What has arrived is kept, and the next download goes on from there.
  cancelDownload: () => downloading?.abort(),
  start,
  audio,
  stop,
};

onmessage = async ({ data }) => {
  try {
    const value = await handlers[data.type](data);
    postMessage({ id: data.id, value });
  } catch (e) {
    const reason =
      e.reason ?? (e.name === "QuotaExceededError" ? "storage" : "failed");
    postMessage({ id: data.id, reason });
  }
};
