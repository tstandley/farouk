// Storage for the coffee journal. Everything the app saves goes through CJ.store, so a synced
// backend can replace this file later: records have unique ids and an updatedAt, photos are
// referenced by id, and importBackup() already merges two copies of the journal.
(function () {
  const CJ = (window.CJ = window.CJ || {});
  const DB_NAME = "megan-coffee-journal";
  const STORES = ["places", "posts", "photos", "meta"];
  let opening = null;

  function open() {
    if (!opening) {
      opening = new Promise((resolve, reject) => {
        const req = indexedDB.open(DB_NAME, 1);
        req.onupgradeneeded = () => {
          for (const name of ["places", "posts", "photos"]) req.result.createObjectStore(name, { keyPath: "id" });
          req.result.createObjectStore("meta");
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error || new Error("This browser wouldn't open the journal's storage."));
      });
    }
    return opening;
  }

  // Runs fn inside one transaction and resolves, once it has committed, with the result of the request fn returns.
  async function run(stores, mode, fn) {
    const db = await open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(stores, mode);
      const req = fn(tx);
      tx.oncomplete = () => resolve(req ? req.result : undefined);
      tx.onerror = tx.onabort = () => reject(tx.error || new Error("Saving to the journal failed."));
    });
  }

  const all = name => run(name, "readonly", tx => tx.objectStore(name).getAll());
  const get = (name, id) => run(name, "readonly", tx => tx.objectStore(name).get(id));
  const getMeta = key => run("meta", "readonly", tx => tx.objectStore("meta").get(key));
  const setMeta = (key, value) => run("meta", "readwrite", tx => void tx.objectStore("meta").put(value, key));

  // ops: [["put", store, record] | ["del", store, id], ...] applied together or not at all.
  const batch = ops => run(STORES, "readwrite", tx => {
    for (const [op, name, value] of ops) {
      if (op === "put") tx.objectStore(name).put(value);
      else tx.objectStore(name).delete(value);
    }
  });

  // ── Backup: a plain .zip holding journal.json plus the photos as .jpg files ──

  const CRC_TABLE = (() => {
    const table = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      table[n] = c >>> 0;
    }
    return table;
  })();

  function crc32(bytes) {
    let c = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  }

  // files: [{ name, bytes: Uint8Array }]. Entries are stored uncompressed, since JPEGs don't shrink.
  function zip(files) {
    const encoder = new TextEncoder();
    const now = new Date();
    const time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
    const date = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
    const body = [], directory = [];
    let offset = 0;
    for (const file of files) {
      const name = encoder.encode(file.name), size = file.bytes.length, crc = crc32(file.bytes);
      const local = new DataView(new ArrayBuffer(30));
      local.setUint32(0, 0x04034b50, true);
      local.setUint16(4, 20, true);
      local.setUint16(6, 0x0800, true); // names are UTF-8
      local.setUint16(10, time, true);
      local.setUint16(12, date, true);
      local.setUint32(14, crc, true);
      local.setUint32(18, size, true);
      local.setUint32(22, size, true);
      local.setUint16(26, name.length, true);
      body.push(local, name, file.bytes);

      const entry = new DataView(new ArrayBuffer(46));
      entry.setUint32(0, 0x02014b50, true);
      entry.setUint16(4, 20, true);
      entry.setUint16(6, 20, true);
      entry.setUint16(8, 0x0800, true);
      entry.setUint16(12, time, true);
      entry.setUint16(14, date, true);
      entry.setUint32(16, crc, true);
      entry.setUint32(20, size, true);
      entry.setUint32(24, size, true);
      entry.setUint16(28, name.length, true);
      entry.setUint32(42, offset, true);
      directory.push(entry, name);
      offset += 30 + name.length + size;
    }
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true);
    end.setUint16(8, files.length, true);
    end.setUint16(10, files.length, true);
    end.setUint32(12, directory.reduce((n, part) => n + part.byteLength, 0), true);
    end.setUint32(16, offset, true);
    return new Blob([...body, ...directory, end], { type: "application/zip" });
  }

  async function unzip(blob) {
    const tailStart = Math.max(0, blob.size - 65557);
    const tail = new DataView(await blob.slice(tailStart).arrayBuffer());
    let end = -1;
    for (let i = tail.byteLength - 22; i >= 0; i--) {
      if (tail.getUint32(i, true) === 0x06054b50) { end = i; break; }
    }
    if (end < 0) throw new Error("That file isn't a zip.");
    const count = tail.getUint16(end + 10, true);
    const dirSize = tail.getUint32(end + 12, true), dirOffset = tail.getUint32(end + 16, true);
    const dir = new DataView(await blob.slice(dirOffset, dirOffset + dirSize).arrayBuffer());
    const decoder = new TextDecoder();
    const entries = new Map();
    let p = 0;
    for (let i = 0; i < count; i++) {
      if (dir.getUint32(p, true) !== 0x02014b50) throw new Error("That zip file is damaged.");
      const nameLength = dir.getUint16(p + 28, true);
      entries.set(decoder.decode(new Uint8Array(dir.buffer, p + 46, nameLength)), {
        method: dir.getUint16(p + 10, true),
        size: dir.getUint32(p + 20, true),
        offset: dir.getUint32(p + 42, true),
      });
      p += 46 + nameLength + dir.getUint16(p + 30, true) + dir.getUint16(p + 32, true);
    }

    async function read(name, type = "") {
      const entry = entries.get(name);
      if (!entry) return null;
      const local = new DataView(await blob.slice(entry.offset, entry.offset + 30).arrayBuffer());
      const start = entry.offset + 30 + local.getUint16(26, true) + local.getUint16(28, true);
      const raw = blob.slice(start, start + entry.size, type);
      if (entry.method === 0) return raw;
      // A backup that was unpacked and zipped again by the operating system is usually deflated.
      if (entry.method === 8 && window.DecompressionStream) {
        const inflated = await new Response(raw.stream().pipeThrough(new DecompressionStream("deflate-raw"))).blob();
        return new Blob([inflated], { type });
      }
      throw new Error("This backup was compressed in a way the journal can't read.");
    }
    return { names: [...entries.keys()], read };
  }

  async function exportBackup() {
    const [places, posts, photos, personEmoji, personPhoto, prices] = await Promise.all([all("places"), all("posts"), all("photos"),
      getMeta("personEmoji"), getMeta("personPhoto"), getMeta("prices")]);
    const index = photos.map(({ full, thumb, ...details }) => details);
    const journal = { app: DB_NAME, version: 1, exportedAt: new Date().toISOString(), places, posts, photos: index,
      personEmoji: personEmoji || {}, personPhoto: personPhoto || {}, prices: prices || null };
    const files = [{ name: "journal.json", bytes: new TextEncoder().encode(JSON.stringify(journal, null, 2)) }];
    for (const photo of photos) {
      files.push({ name: `photos/${photo.id}.jpg`, bytes: new Uint8Array(await photo.full.arrayBuffer()) });
      files.push({ name: `thumbs/${photo.id}.jpg`, bytes: new Uint8Array(await photo.thumb.arrayBuffer()) });
    }
    return zip(files);
  }

  // Merges a backup into the journal: adds what's missing and takes the newer copy of anything in both.
  async function importBackup(file) {
    const archive = await unzip(file);
    const journalName = archive.names.find(n => n === "journal.json" || n.endsWith("/journal.json"));
    if (!journalName) throw new Error("That zip isn't a coffee journal backup.");
    const prefix = journalName.slice(0, -"journal.json".length);
    const journal = JSON.parse(await (await archive.read(journalName)).text());
    if (journal.app !== DB_NAME) throw new Error("That zip isn't a coffee journal backup.");

    const ops = [];
    const counts = { added: 0, updated: 0, photos: 0 };
    for (const name of ["places", "posts"]) {
      const current = new Map((await all(name)).map(record => [record.id, record]));
      for (const record of journal[name] || []) {
        const mine = current.get(record.id);
        if (!mine) counts.added++;
        else if ((record.updatedAt || "") > (mine.updatedAt || "")) counts.updated++;
        else continue;
        ops.push(["put", name, record]);
      }
    }
    const havePhotos = new Set(await run("photos", "readonly", tx => tx.objectStore("photos").getAllKeys()));
    for (const details of journal.photos || []) {
      if (havePhotos.has(details.id)) continue;
      const full = await archive.read(`${prefix}photos/${details.id}.jpg`, "image/jpeg");
      if (!full) continue;
      const thumb = (await archive.read(`${prefix}thumbs/${details.id}.jpg`, "image/jpeg")) || full;
      ops.push(["put", "photos", { ...details, full, thumb }]);
      counts.photos++;
    }
    await batch(ops);
    // People's emojis and profile photos: keep the ones chosen here, and take the backup's for anyone who has none yet.
    if (journal.personEmoji) await setMeta("personEmoji", { ...journal.personEmoji, ...((await getMeta("personEmoji")) || {}) });
    if (journal.personPhoto) await setMeta("personPhoto", { ...journal.personPhoto, ...((await getMeta("personPhoto")) || {}) });
    // Prices changed in the app: keep this browser's, or take the backup's if none were set here.
    if (journal.prices && !(await getMeta("prices"))) await setMeta("prices", journal.prices);
    return counts;
  }

  CJ.store = { open, all, get, batch, getMeta, setMeta, exportBackup, importBackup };
})();
