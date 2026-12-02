// Turns a picked image file into what the journal stores: a resized JPEG, a thumbnail, and the
// date and GPS position the camera recorded. Reads JPEG and HEIC (iPhone) files.
(function () {
  const CJ = (window.CJ = window.CJ || {});
  const FULL_MAX = 1600, THUMB_MAX = 360;
  const FTYP = 0x66747970;

  // ── Photo metadata ──

  function readTiff(view, start) {
    const little = view.getUint16(start) === 0x4949;
    if (!little && view.getUint16(start) !== 0x4d4d) return {};
    if (view.getUint16(start + 2, little) !== 42) return {};
    const BYTES = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1, 9: 4, 10: 8 };

    function directory(offset) {
      const tags = new Map();
      const count = view.getUint16(start + offset, little);
      for (let i = 0; i < count; i++) {
        const entry = start + offset + 2 + i * 12;
        const type = view.getUint16(entry + 2, little), n = view.getUint32(entry + 4, little);
        const bytes = (BYTES[type] || 0) * n;
        if (!bytes) continue;
        // Values of four bytes or fewer sit in the entry itself; longer ones are pointed to.
        const at = bytes <= 4 ? entry + 8 : start + view.getUint32(entry + 8, little);
        tags.set(view.getUint16(entry, little), { type, n, at });
      }
      return tags;
    }
    const text = tag => {
      let s = "";
      for (let i = 0; i < tag.n; i++) {
        const code = view.getUint8(tag.at + i);
        if (!code) break;
        s += String.fromCharCode(code);
      }
      return s.trim();
    };
    const pointer = tag => (tag.type === 3 ? view.getUint16(tag.at, little) : view.getUint32(tag.at, little));
    const rational = (tag, i) => {
      const bottom = view.getUint32(tag.at + i * 8 + 4, little);
      return bottom ? view.getUint32(tag.at + i * 8, little) / bottom : 0;
    };

    const out = {};
    const main = directory(view.getUint32(start + 4, little));
    let date = main.has(0x0132) ? text(main.get(0x0132)) : "";
    if (main.has(0x8769)) {
      const exif = directory(pointer(main.get(0x8769)));
      const taken = [0x9003, 0x9004].map(id => exif.has(id) && text(exif.get(id))).find(Boolean);
      if (taken) date = taken;
    }
    const parts = /^(\d{4}):(\d\d):(\d\d) (\d\d):(\d\d)/.exec(date);
    if (parts && parts[1] !== "0000") out.takenAt = `${parts[1]}-${parts[2]}-${parts[3]}T${parts[4]}:${parts[5]}`;

    if (main.has(0x8825)) {
      const gps = directory(pointer(main.get(0x8825)));
      const degrees = (valueId, refId, negative) => {
        const value = gps.get(valueId);
        if (!value || value.type !== 5 || value.n < 3) return NaN;
        const d = rational(value, 0) + rational(value, 1) / 60 + rational(value, 2) / 3600;
        return gps.has(refId) && text(gps.get(refId)).toUpperCase() === negative ? -d : d;
      };
      const lat = degrees(2, 1, "S"), lng = degrees(4, 3, "W");
      if (isFinite(lat) && isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && (lat || lng)) {
        out.lat = lat;
        out.lng = lng;
      }
    }
    return out;
  }

  function jpegTiffStart(view) {
    let p = 2;
    while (p + 10 <= view.byteLength && view.getUint8(p) === 0xff) {
      const marker = view.getUint8(p + 1);
      if (marker === 0xda || marker === 0xd9) break;
      const length = view.getUint16(p + 2);
      // APP1 segment starting "Exif\0\0"
      if (marker === 0xe1 && view.getUint32(p + 4) === 0x45786966 && view.getUint16(p + 8) === 0) return p + 10;
      p += 2 + length;
    }
    return -1;
  }

  const fourcc = (view, at) => String.fromCharCode(view.getUint8(at), view.getUint8(at + 1), view.getUint8(at + 2), view.getUint8(at + 3));

  function* boxes(view, from, to) {
    let p = from;
    while (p + 8 <= to) {
      let size = view.getUint32(p), header = 8;
      if (size === 1) {
        if (p + 16 > to) return;
        size = Number(view.getBigUint64(p + 8));
        header = 16;
      } else if (size === 0) size = to - p;
      if (size < header) return;
      yield { type: fourcc(view, p + 4), start: p + header, end: Math.min(p + size, to) };
      p += size;
    }
  }

  // Finds where a HEIC file keeps its Exif block: the item of type "Exif" in the item list (iinf),
  // looked up in the item location table (iloc).
  function heifExifLocation(view) {
    for (const top of boxes(view, 0, view.byteLength)) {
      if (top.type !== "meta") continue;
      let exifId = null;
      const locations = new Map();
      for (const box of boxes(view, top.start + 4, top.end)) {
        if (box.type === "iinf") {
          const first = box.start + 4 + (view.getUint8(box.start) === 0 ? 2 : 4);
          for (const item of boxes(view, first, box.end)) {
            if (item.type !== "infe") continue;
            const version = view.getUint8(item.start);
            if (version < 2) continue;
            const idBytes = version === 2 ? 2 : 4;
            const id = idBytes === 2 ? view.getUint16(item.start + 4) : view.getUint32(item.start + 4);
            if (fourcc(view, item.start + 4 + idBytes + 2) === "Exif") exifId = id;
          }
        } else if (box.type === "iloc") {
          const version = view.getUint8(box.start);
          let p = box.start + 4;
          const number = bytes => {
            let value = 0;
            for (let i = 0; i < bytes; i++) value = value * 256 + view.getUint8(p++);
            return value;
          };
          const sizes = number(2);
          const offsetBytes = sizes >> 12, lengthBytes = (sizes >> 8) & 15, baseBytes = (sizes >> 4) & 15;
          const indexBytes = version > 0 ? sizes & 15 : 0;
          const count = number(version < 2 ? 2 : 4);
          for (let i = 0; i < count; i++) {
            const id = number(version < 2 ? 2 : 4);
            const method = version > 0 ? number(2) & 15 : 0;
            p += 2;
            const base = number(baseBytes), extents = number(2);
            for (let k = 0; k < extents; k++) {
              p += indexBytes;
              const offset = number(offsetBytes), length = number(lengthBytes);
              if (k === 0) locations.set(id, { offset: base + offset, length, method });
            }
          }
        }
      }
      const found = exifId != null && locations.get(exifId);
      // method 0 means the offset counts from the start of the file
      return found && found.method === 0 && found.length > 12 ? found : null;
    }
    return null;
  }

  // Resolves with { takenAt: "YYYY-MM-DDTHH:mm", lat, lng }, leaving out whatever the file doesn't have.
  async function readMeta(file) {
    try {
      const head = new DataView(await file.slice(0, 1 << 20).arrayBuffer());
      if (head.byteLength < 12) return {};
      if (head.getUint16(0) === 0xffd8) {
        const start = jpegTiffStart(head);
        return start < 0 ? {} : readTiff(head, start);
      }
      if (head.getUint32(4) === FTYP) {
        const where = heifExifLocation(head);
        if (!where) return {};
        const block = new DataView(await file.slice(where.offset, where.offset + Math.min(where.length, 1 << 20)).arrayBuffer());
        return readTiff(block, 4 + block.getUint32(0));
      }
    } catch (err) {
      console.warn("Couldn't read photo details", err);
    }
    return {};
  }

  // ── Decoding and resizing ──

  let heicLoading = null;
  function loadHeicConverter() {
    if (!heicLoading) {
      heicLoading = new Promise((resolve, reject) => {
        const script = document.createElement("script");
        script.src = "megan/vendor/heic-to.js";
        script.onload = () => resolve(window.HeicTo);
        script.onerror = () => { heicLoading = null; reject(new Error("the HEIC converter didn't load")); };
        document.head.appendChild(script);
      });
    }
    return heicLoading;
  }

  async function decode(blob) {
    if (window.createImageBitmap) {
      try { return await createImageBitmap(blob, { imageOrientation: "from-image" }); } catch (err) { /* try an <img> */ }
    }
    const url = URL.createObjectURL(blob);
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      return img;
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  async function toDrawable(file) {
    try {
      return await decode(file);
    } catch (err) {
      const head = new DataView(await file.slice(0, 12).arrayBuffer());
      if (head.byteLength < 12 || head.getUint32(4) !== FTYP) throw new Error("this browser can't read that image");
      // Chrome and Firefox can't show iPhone HEIC photos, so convert them first. Safari reads them directly.
      try {
        const HeicTo = await loadHeicConverter();
        return await decode(await HeicTo({ blob: file, type: "image/jpeg", quality: 0.92 }));
      } catch (heicErr) {
        throw new Error("couldn't convert that HEIC photo");
      }
    }
  }

  function scale(source, max) {
    const w = source.naturalWidth || source.width, h = source.naturalHeight || source.height;
    const k = Math.min(1, max / Math.max(w, h));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(w * k));
    canvas.height = Math.max(1, Math.round(h * k));
    const g = canvas.getContext("2d");
    g.fillStyle = "#fff";
    g.fillRect(0, 0, canvas.width, canvas.height);
    g.imageSmoothingQuality = "high";
    g.drawImage(source, 0, 0, canvas.width, canvas.height);
    return canvas;
  }

  const toJpeg = canvas => new Promise((resolve, reject) =>
    canvas.toBlob(blob => (blob ? resolve(blob) : reject(new Error("couldn't save that image"))), "image/jpeg", 0.85));

  // Resolves with a photo record ready for CJ.store ("photos"); nothing is saved here.
  async function ingest(file) {
    const [meta, source] = await Promise.all([readMeta(file), toDrawable(file)]);
    const full = scale(source, FULL_MAX), thumb = scale(full, THUMB_MAX);
    if (source.close) source.close();
    return {
      id: CJ.uid(),
      full: await toJpeg(full),
      thumb: await toJpeg(thumb),
      w: full.width,
      h: full.height,
      takenAt: meta.takenAt || null,
      lat: meta.lat ?? null,
      lng: meta.lng ?? null,
      createdAt: new Date().toISOString(),
    };
  }

  CJ.uid = () => (crypto.randomUUID ? crypto.randomUUID()
    : "10000000-1000-4000-8000-100000000000".replace(/[018]/g, c => (c ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (c / 4)))).toString(16)));
  CJ.photos = { ingest, readMeta };
})();
