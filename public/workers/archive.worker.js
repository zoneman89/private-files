// Create ZIP files (fflate). Extraction uses libarchive.js on the page, which runs its own worker.
importScripts("../vendor/fflate.js");

const ops = {
  async zip(files, { name = "archive.zip", level = 6 }) {
    const entries = {};
    for (const f of files) {
      let n = f.name, i = 1;
      while (entries[n]) n = f.name.replace(/(\.[^.]*)?$/, m => ` (${i++})${m}`);
      entries[n] = [new Uint8Array(f.data), { level: Number(level) }];
    }
    const data = self.fflate.zipSync(entries);
    return [{ name: name.endsWith(".zip") ? name : name + ".zip", type: "application/zip", data }];
  },
  async warm() { return []; },
};

onmessage = async ({ data: { id, op, files = [], opts = {} } }) => {
  try {
    const out = await ops[op](files, opts);
    postMessage({ id, ok: true, out }, out.map(o => o.data.buffer));
  } catch (e) { postMessage({ id, ok: false, error: e?.message || String(e) }); }
};
