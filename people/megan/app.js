// The coffee journal's interface: three tabs (coffee shops, beans, pours) over one shared set of
// places and posts. A post is a visit to a shop, a bag of beans, or a pour; each carries photos,
// a rating, notes, a date and the people it was shared with.
(function () {
  const { store, photos, maps, uid } = window.CJ;
  const config = window.MEGAN_CONFIG || {};
  const $ = selector => document.querySelector(selector);

  const TABS = [["home", "Home"], ["feed", "Feed"], ["shops", "Coffee Shops"], ["beans", "Beans"], ["pours", "Pours"]];
  const ROASTS = ["Light", "Medium-light", "Medium", "Medium-dark", "Dark"];
  const AMOUNTS = { little: "a little", some: "some", lot: "a lot" };
  const BEAN_ICON = '<svg viewBox="0 0 24 24" width="16" height="16"><ellipse cx="12" cy="12" rx="7" ry="10" fill="currentColor" transform="rotate(30 12 12)"/><path d="M15.5 4.5c-4 4-1 8-3.5 10.5s-2 3.5-3.5 4.5" fill="none" stroke="var(--crease)" stroke-width="1.8"/></svg>';
  // A bag of coffee: a pouch with a folded top and a bean on the front.
  const BAG_ICON = '<svg viewBox="0 0 24 24" width="16" height="16"><path d="M6.4 7 7.3 2.5h9.4l.9 4.5 1.4 13.2a1.6 1.6 0 0 1-1.6 1.8H6.6a1.6 1.6 0 0 1-1.6-1.8z" fill="currentColor"/><path d="M6.4 7h11.2" stroke="var(--crease)" stroke-width="1.3"/><ellipse cx="12" cy="14.6" rx="2.5" ry="3.6" transform="rotate(25 12 14.6)" fill="var(--crease)"/><path d="M13.1 11.5c-1.5 1.3-.5 2.9-1.3 3.9s-.8 1.4-1.4 1.8" fill="none" stroke="currentColor" stroke-width=".9"/></svg>';

  const S = {
    places: new Map(), posts: new Map(),
    tab: "home", q: "", person: "",
    shop: null,      // place open in the Coffee Shops panel
    bean: null,      // beans open in the Beans panel
    beanFrom: null,  // Beans list narrowed to one place id, or "online"
    pourMachine: "", // machine shown on the Pours tab (lower-cased name, or "none" for pours with no machine); "" = none selected
    nearbyOn: false, nearby: [], nearbyNote: "", moved: false, candidate: null,
    lastBackup: null, nudgeOff: false, noticeOff: false, storageProblem: "",
    emoji: {},       // a person's chosen emoji, by lower-cased name
    personPhoto: {}, // a person's profile photo id, by lower-cased name
    prices: {},      // { cafeCup, homeSaving } if changed in the app; otherwise config.js's defaults apply
  };
  const mapOf = {}, mapStarting = {};
  let openPicker = null;

  // ── Small helpers ──

  const clean = kids => kids.flat(Infinity).filter(k => k != null && k !== false && k !== "");

  // h("div.card.big", { onclick }, child, [children]) builds an element; text is never parsed as HTML.
  function h(spec, ...rest) {
    const [tag, ...classes] = spec.split(".");
    const el = document.createElement(tag || "div");
    if (classes.length) el.className = classes.join(" ");
    let kids = rest;
    const first = rest[0];
    if (first && typeof first === "object" && !(first instanceof Node) && !Array.isArray(first)) {
      kids = rest.slice(1);
      for (const [key, value] of Object.entries(first)) {
        if (value == null || value === false) continue;
        if (key.startsWith("on")) el.addEventListener(key.slice(2), value);
        else if (key in el && key !== "list") el[key] = value;
        else el.setAttribute(key, value === true ? "" : value);
      }
    }
    el.append(...clean(kids));
    return el;
  }
  const fill = (el, ...kids) => el.replaceChildren(...clean(kids));
  const button = (cls, label, onclick, more) => h("button" + cls, { type: "button", onclick, ...more }, label);

  const toastEl = $("#toast");
  let toastTimer;
  // A modal dialog covers the page, so the toast has to live inside the topmost open one.
  const toastHome = () => [...document.querySelectorAll("dialog[open]")].pop() || document.body;
  function toast(message) {
    toastHome().appendChild(toastEl);
    toastEl.textContent = message;
    toastEl.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove("show"), 5000);
  }

  const nowIso = () => new Date().toISOString();
  const nowLocal = () => {
    const d = new Date();
    return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  };
  // Dates are kept as the wall-clock time where the coffee was, "YYYY-MM-DD" or "YYYY-MM-DDTHH:mm".
  function fmtDate(value, dayOnly) {
    if (!value) return "No date";
    const [day, time] = value.split("T");
    const [y, m, d] = day.split("-").map(Number);
    const [hh, mm] = time ? time.split(":").map(Number) : [0, 0];
    const date = new Date(y, m - 1, d, hh, mm);
    const text = date.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
    return time && !dayOnly ? text + ", " + date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }) : text;
  }
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many || one + "s"}`;
  const numberOrNull = input => (input.value === "" || isNaN(Number(input.value)) ? null : Number(input.value));

  // ── Reading the journal ──

  const postsOf = type => [...S.posts.values()].filter(p => p.type === type)
    .sort((a, b) => (b.date || "").localeCompare(a.date || "") || b.createdAt.localeCompare(a.createdAt));
  const visitsAt = placeId => postsOf("visit").filter(v => v.placeId === placeId);
  const poursWith = beanId => postsOf("pour").filter(p => p.beanId === beanId);
  const beansFrom = placeId => postsOf("bean").filter(b => b.placeId === placeId);
  const avg = posts => {
    const rated = posts.map(p => p.rating).filter(r => r != null);
    return rated.length ? rated.reduce((a, b) => a + b, 0) / rated.length : null;
  };

  function searchText(p) {
    const place = S.places.get(p.placeId), bean = S.posts.get(p.beanId);
    return [p.notes, p.had, p.name, p.roaster, p.origin, p.process, p.roast, p.onlineShop, p.drink, p.machine, p.grind,
      p.nextTime, p.milk && p.milk.type, ...(p.tastingNotes || []), ...(p.additions || []).map(a => a.name),
      ...(p.people || []), place && place.name, place && place.address, bean && bean.name]
      .filter(Boolean).join(" ").toLowerCase();
  }
  const matches = p => (!S.person || (p.people || []).some(n => n.toLowerCase() === S.person.toLowerCase())) &&
    (!S.q || searchText(p).includes(S.q.toLowerCase()));
  const filtering = () => !!(S.q || S.person);

  function allPeople() {
    const seen = new Map();
    for (const p of S.posts.values()) {
      for (const name of p.people || []) {
        const entry = seen.get(name.toLowerCase()) || { name, n: 0 };
        entry.n++;
        seen.set(name.toLowerCase(), entry);
      }
    }
    return [...seen.values()].sort((a, b) => b.n - a.n || a.name.localeCompare(b.name));
  }
  // Values already used for a field, so the form can suggest them again.
  const used = (type, get, starters = []) => [...new Set([...postsOf(type).flatMap(get), ...starters].filter(Boolean))];

  const simple = text => (text || "").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
  const samePlace = (a, b) => !!(a.sourceId && a.sourceId === b.sourceId) ||
    (a.lat != null && b.lat != null && simple(a.name) === simple(b.name) && maps.metres(a, b) < 60);
  const findSaved = result => [...S.places.values()].find(p => samePlace(p, result));
  const mapsLink = place => `https://www.google.com/maps/search/?api=1&query=${place.lat},${place.lng}` +
    (place.source === "google" && place.sourceId ? "&query_place_id=" + encodeURIComponent(place.sourceId) : "");

  // ── Saving ──

  function mirror(ops) {
    for (const [op, name, value] of ops) {
      if (name !== "places" && name !== "posts") continue;
      if (op === "put") S[name].set(value.id, value);
      else S[name].delete(value);
    }
  }

  let askedToPersist = false;
  async function commit(ops) {
    await store.batch(ops);
    mirror(ops);
    // A place stays only while something points at it: a visit, a bag of beans, or the want-to-try list.
    const orphans = [...S.places.values()]
      .filter(p => !p.wishlist && !visitsAt(p.id).length && !beansFrom(p.id).length)
      .map(p => ["del", "places", p.id]);
    if (orphans.length) {
      await store.batch(orphans);
      mirror(orphans);
    }
    // Ask the browser not to clear the journal when disk space runs low. Firefox shows a prompt and
    // never answers if it's ignored, so this must not be awaited.
    if (!askedToPersist && navigator.storage && navigator.storage.persist) {
      askedToPersist = true;
      navigator.storage.persist().catch(() => {});
    }
    render();
  }

  // The place record a picker's value should be saved as: the saved place it refers to, or a new one.
  function placeRecord(value, extra) {
    const existing = (value.id && S.places.get(value.id)) || findSaved(value);
    const { example, ...base } = existing || { id: uid(), createdAt: nowIso(), wishlist: false };
    return {
      ...base, name: value.name, address: value.address, lat: value.lat, lng: value.lng,
      source: value.source, sourceId: value.sourceId, ...extra, updatedAt: nowIso(),
    };
  }

  const photoDeletes = post => post.photoIds.map(id => ["del", "photos", id]);

  async function deletePost(post) {
    const what = { visit: "this visit", bean: "these beans", pour: "this pour" }[post.type];
    const pours = post.type === "bean" ? poursWith(post.id) : [];
    const note = pours.length ? ` The ${plural(pours.length, "pour")} made with them stay in the diary.` : "";
    if (!confirm(`Delete ${what}?${note} This can't be undone.`)) return false;
    if (S.bean === post.id) S.bean = null;
    await commit([["del", "posts", post.id], ...photoDeletes(post),
      ...pours.map(p => ["put", "posts", { ...p, beanId: null, updatedAt: nowIso() }])]);
    return true;
  }

  async function deletePlace(place) {
    const visits = visitsAt(place.id);
    const note = visits.length ? ` Its ${plural(visits.length, "visit")} will be deleted too.` : "";
    if (!confirm(`Remove ${place.name} from the journal?${note} This can't be undone.`)) return false;
    if (S.shop === place.id) S.shop = null;
    await commit([["del", "places", place.id],
      ...visits.flatMap(v => [["del", "posts", v.id], ...photoDeletes(v)]),
      ...beansFrom(place.id).map(b => ["put", "posts", { ...b, placeId: null, bought: "", updatedAt: nowIso() }])]);
    return true;
  }

  // The writes that clear out example entries (all of them, or those `only` picks), keeping anything
  // of the writer's own that points at one.
  function exampleOps(only = () => true) {
    const posts = [...S.posts.values()];
    const gone = new Set(posts.filter(p => p.example && only(p)).map(p => p.id));
    const ops = [...gone].map(id => ["del", "posts", id]);
    for (const p of posts) {
      if (!gone.has(p.id) && gone.has(p.beanId)) ops.push(["put", "posts", { ...p, beanId: null, updatedAt: nowIso() }]);
    }
    for (const place of S.places.values()) {
      if (!place.example || !only(place)) continue;
      const { example, ...kept } = place;
      const inUse = posts.some(p => !gone.has(p.id) && p.placeId === place.id);
      ops.push(inUse ? ["put", "places", { ...kept, updatedAt: nowIso() }] : ["del", "places", place.id]);
    }
    return ops;
  }

  async function removeExamples() {
    await commit(exampleOps());
    toast("Examples removed.");
  }

  // ── Photos on screen ──

  const urls = new Map();
  function photoUrl(id, size) {
    const key = id + size;
    if (!urls.has(key)) {
      urls.set(key, store.get("photos", id).then(p => (p ? URL.createObjectURL(p[size]) : null)).catch(() => null));
    }
    return urls.get(key);
  }
  function photoImg(id, cls = "", size = "thumb") {
    const img = h("img" + cls, { alt: "" });
    photoUrl(id, size).then(url => { if (url) img.src = url; });
    return img;
  }
  const gallery = ids => ids.length > 0 && h("div.gallery", ids.map((id, i) =>
    button("", photoImg(id), () => lightbox(ids, i), { "aria-label": "Open photo" })));

  function lightbox(ids, start) {
    const dlg = $("#lightbox");
    let i = start;
    const img = h("img", { alt: "" });
    const count = h("span");
    const show = async () => {
      count.textContent = `${i + 1} of ${ids.length}`;
      const url = await photoUrl(ids[i], "full");
      if (url) img.src = url;
    };
    const step = by => { i = (i + by + ids.length) % ids.length; show(); };
    fill(dlg, img, h("div.bar",
      ids.length > 1 && button(".btn.small", "‹ Previous", () => step(-1)),
      ids.length > 1 && count,
      ids.length > 1 && button(".btn.small", "Next ›", () => step(1)),
      button(".btn.small", "Close", () => dlg.close())));
    dlg.onkeydown = e => {
      if (e.key === "ArrowLeft") step(-1);
      if (e.key === "ArrowRight") step(1);
    };
    dlg.onclick = e => { if (e.target === dlg) dlg.close(); };
    dlg.showModal();
    show();
  }

  // ── People's emojis ──
  // Everyone gets one from this set until an emoji is picked for them; the same name always gets the same one.
  const PERSON_EMOJI = ["🦊", "🐻", "🐼", "🐨", "🐯", "🦁", "🐸", "🐵", "🐰", "🦉", "🐙", "🦄", "🐝", "🐢", "🦋", "🐳",
    "🌻", "🍩", "🌵", "🍓", "🎧", "🌈", "⭐", "🔥"];
  function emojiOf(name) {
    const key = name.toLowerCase();
    if (S.emoji[key]) return S.emoji[key];
    let hash = 0;
    for (const ch of key) hash = (hash * 31 + ch.codePointAt(0)) >>> 0;
    return PERSON_EMOJI[hash % 16];
  }
  // The first character as a person sees it, so a typed flag or skin-toned emoji stays whole.
  const firstSymbol = text => {
    const value = text.trim();
    if (!value) return "";
    return window.Intl && Intl.Segmenter ? [...new Intl.Segmenter().segment(value)][0].segment : [...value][0];
  };
  // Who a place's visits were most often shared with; a tie goes to whoever was there most recently.
  function topCompanion(visits) {
    const seen = new Map();
    visits.forEach((v, order) => (v.people || []).forEach(name => {
      const entry = seen.get(name.toLowerCase()) || { name, n: 0, order };
      entry.n++;
      seen.set(name.toLowerCase(), entry);
    }));
    return [...seen.values()].sort((a, b) => b.n - a.n || a.order - b.order)[0] || null;
  }

  // A person's picture: their profile photo if one was uploaded, otherwise their emoji.
  const personIcon = name => {
    const photoId = S.personPhoto[name.toLowerCase()];
    return photoId ? photoImg(photoId, ".pp") : h("span.pe", emojiOf(name));
  };
  const withIcon = name => [personIcon(name), " ", name];

  function editEmojis() {
    let reading = 0;
    const rows = allPeople().map(({ name }) => {
      const key = name.toLowerCase();
      // photo: undefined = unchanged, null = removed, or a new photo record waiting to be saved
      const row = { name, photo: undefined };
      const hasPhoto = () => (row.photo === undefined ? !!S.personPhoto[key] : !!row.photo);
      const input = h("input.emoji-input", { type: "text", value: emojiOf(name), "aria-label": `Emoji for ${name}` });
      const preview = h("span.emoji-big");
      const removeBtn = button(".btn.small.ghost", "Remove photo", () => { row.photo = null; draw(); changed(); });
      const file = h("input", {
        type: "file", accept: "image/*,.heic,.heif", hidden: true, "aria-label": `Profile photo for ${name}`,
        onchange: async () => {
          const picked = file.files[0];
          file.value = "";
          if (!picked) return;
          reading++;
          fill(preview, h("span.muted", "…"));
          try {
            row.photo = await photos.ingest(picked);
            row.url = URL.createObjectURL(row.photo.thumb);
            changed();
          } catch (err) {
            toast(`${picked.name}: ${err.message}.`);
          }
          reading--;
          draw();
        },
      });
      const changed = () => input.dispatchEvent(new Event("input", { bubbles: true }));
      function draw() {
        const emoji = firstSymbol(input.value) || emojiOf(name);
        if (row.photo) fill(preview, h("img", { src: row.url, alt: "" }));
        else if (row.photo === undefined && S.personPhoto[key]) fill(preview, photoImg(S.personPhoto[key]));
        else fill(preview, emoji);
        removeBtn.hidden = !hasPhoto();
      }
      input.addEventListener("input", draw);
      draw();
      row.input = input;
      row.el = h("div.emoji-row",
        button(".emoji-pick", preview, () => file.click(), { title: "Upload a profile photo", "aria-label": `Upload a profile photo for ${name}` }),
        h("div.body",
          h("div.emoji-name", h("strong", name), input),
          h("div.emoji-choices", PERSON_EMOJI.map(e =>
            button(".emoji-choice", e, () => { input.value = e; changed(); }, { "aria-label": `Use ${e} for ${name}` }))),
          h("div.actions", button(".btn.small", hasPhoto() ? "Change photo" : "Upload photo", () => file.click()), removeBtn, file)));
      return row;
    });
    openEditor({
      title: "People",
      body: [
        h("p.muted", "Give everyone an emoji, or upload a photo to use as their profile picture (a photo is shown instead of the emoji). On the Coffee Shops map, a café's pin shows whoever you've been there with most."),
        rows.length ? rows.map(r => r.el) : h("div.empty", "Nobody yet. Add who a coffee was shared with, and they'll show up here."),
      ],
      async save() {
        if (reading) throw new Error("A photo is still being read. Try again in a moment.");
        const emoji = { ...S.emoji }, personPhoto = { ...S.personPhoto }, ops = [];
        for (const row of rows) {
          const key = row.name.toLowerCase();
          const chosen = firstSymbol(row.input.value);
          if (chosen) emoji[key] = chosen;
          if (row.photo === undefined) continue;
          if (personPhoto[key]) ops.push(["del", "photos", personPhoto[key]]);
          if (row.photo) {
            ops.push(["put", "photos", row.photo]);
            personPhoto[key] = row.photo.id;
          } else delete personPhoto[key];
        }
        await store.batch(ops);
        await store.setMeta("personEmoji", emoji);
        await store.setMeta("personPhoto", personPhoto);
        S.emoji = emoji;
        S.personPhoto = personPhoto;
        render();
      },
    });
  }

  // ── Form widgets ──

  const stars = value => value != null && h("span.stars", {
    style: `--v:${value}`, role: "img", title: `${value} out of 5`, "aria-label": `${value} out of 5 stars`,
  });
  const peopleChips = people => people && people.length > 0 && h("div.chips", people.map(name => h("span.chip", "with ", withIcon(name))));
  const pin = (kind, glyph, title, onclick, selected) =>
    button(".pin." + kind + (selected ? ".selected" : ""), glyph && h("span", glyph), onclick, { title, "aria-label": title });
  const beanGlyph = () => h("span", { innerHTML: BEAN_ICON }).firstChild;

  function field(label, control, hint) {
    const tag = /^(INPUT|SELECT|TEXTAREA)$/.test(control.tagName) ? "label" : "div";
    return h(tag + ".field", h("span.label", label), control, control.suggestions,
      hint && (hint instanceof Node ? hint : h("span.hint", hint)));
  }
  // options, if given, are offered as suggestions while typing.
  function textInput(value, placeholder, options) {
    const id = options && "dl" + uid().slice(0, 8);
    const input = h("input", { type: "text", value: value || "", placeholder, list: id });
    if (options) input.suggestions = h("datalist", { id }, options.map(o => h("option", { value: o })));
    return input;
  }

  function ratingInput(initial) {
    let value = initial ?? null;
    const face = h("span.stars");
    const label = h("span.muted");
    const clear = button(".btn.ghost.small", "Clear", () => set(null));
    const slider = h("div.rating", { tabIndex: 0, role: "slider", "aria-label": "Rating", "aria-valuemin": 0, "aria-valuemax": 5 }, face, label);
    function set(next) {
      value = next;
      face.style.setProperty("--v", next ?? 0);
      label.textContent = next == null ? "Not rated" : `${next} out of 5`;
      slider.setAttribute("aria-valuenow", next ?? 0);
      clear.hidden = next == null;
    }
    face.addEventListener("click", e => {
      const box = face.getBoundingClientRect();
      set(Math.min(5, Math.max(0.5, Math.ceil(((e.clientX - box.left) / box.width) * 10) / 2)));
    });
    slider.addEventListener("keydown", e => {
      const step = { ArrowRight: 0.5, ArrowUp: 0.5, ArrowLeft: -0.5, ArrowDown: -0.5 }[e.key];
      if (!step) return;
      e.preventDefault();
      set(Math.min(5, Math.max(0, (value ?? 0) + step)) || null);
    });
    set(value);
    return { el: h("div.rating-row", slider, clear), get: () => value };
  }

  // Free-text tags: people, tasting notes. Enter or a comma finishes one.
  function tagInput(initial, suggestions, placeholder) {
    const values = [...(initial || [])];
    const id = "dl" + uid().slice(0, 8);
    const chips = h("span.tag-chips");
    const input = h("input", {
      type: "text", placeholder, list: id, onblur: commit, onchange: commit,
      onkeydown: e => {
        if (e.key === "Enter" || e.key === ",") { e.preventDefault(); commit(); }
        else if (e.key === "Backspace" && !input.value && values.length) { values.pop(); draw(); }
      },
    });
    function commit() {
      for (const part of input.value.split(",")) {
        const text = part.trim();
        if (!text || values.some(v => v.toLowerCase() === text.toLowerCase())) continue;
        values.push(suggestions.find(s => s.toLowerCase() === text.toLowerCase()) || text);
      }
      input.value = "";
      draw();
    }
    function draw() {
      fill(chips, values.map((value, i) => h("span.chip", value,
        button("", "×", () => { values.splice(i, 1); draw(); }, { "aria-label": "Remove " + value }))));
    }
    draw();
    const el = h("div.tag-input", chips, input, h("datalist", { id }, suggestions.map(s => h("option", { value: s }))));
    return { el, get: () => { commit(); return [...values]; } };
  }

  const amountSelect = (value, onchange, blank, label) => h("select", { "aria-label": label, onchange: e => onchange(e.target.value) },
    blank && h("option", { value: "" }, blank),
    Object.entries(AMOUNTS).map(([key, label]) => h("option", { value: key, selected: key === value }, label)));

  function additionsInput(initial, names) {
    const rows = (initial || []).map(a => ({ ...a }));
    const id = "dl" + uid().slice(0, 8);
    const list = h("div");
    function draw() {
      fill(list, rows.map((row, i) => h("div.addition",
        h("input", { type: "text", value: row.name, placeholder: "Honey, vanilla syrup…", list: id, "aria-label": "Flavour", oninput: e => { row.name = e.target.value; } }),
        amountSelect(row.amount, v => { row.amount = v; }, "", "How much"),
        button(".btn.ghost.small", "×", () => { rows.splice(i, 1); draw(); }, { "aria-label": "Remove flavour" }))));
    }
    draw();
    const el = h("div", list, h("datalist", { id }, names.map(n => h("option", { value: n }))),
      button(".btn.small", "+ Add a syrup or flavour", () => {
        rows.push({ name: "", amount: "some" });
        draw();
        list.lastChild.querySelector("input").focus();
      }));
    return { el, get: () => rows.map(r => ({ name: r.name.trim(), amount: r.amount })).filter(r => r.name) };
  }

  function photoField(initialIds, onNew) {
    const items = (initialIds || []).map(id => ({ id }));
    const removed = [];
    let working = 0;
    const input = h("input", {
      type: "file", accept: "image/*,.heic,.heif", multiple: true, hidden: true, "aria-label": "Add photos",
      onchange: () => { add([...input.files]); input.value = ""; },
    });
    const grid = h("div.photo-grid", {
      ondragover: e => { e.preventDefault(); grid.classList.add("over"); },
      ondragleave: () => grid.classList.remove("over"),
      ondrop: e => { e.preventDefault(); grid.classList.remove("over"); add([...e.dataTransfer.files]); },
    });
    function draw() {
      fill(grid,
        items.map((item, i) => h("div.photo-tile",
          item.photo ? h("img", { src: item.url, alt: "" }) : photoImg(item.id),
          button(".remove", "×", () => {
            if (!item.photo) removed.push(item.id);
            items.splice(i, 1);
            draw();
          }, { "aria-label": "Remove photo" }))),
        Array.from({ length: working }, () => h("div.photo-tile.loading", "Reading…")),
        button(".photo-tile.add", "+ Add photos", () => input.click()));
    }
    async function add(files) {
      working += files.length;
      draw();
      for (const file of files) {
        let photo = null;
        try {
          photo = await photos.ingest(file);
          items.push({ id: photo.id, photo, url: URL.createObjectURL(photo.thumb) });
        } catch (err) {
          toast(`${file.name}: ${err.message}.`);
        }
        working--;
        draw();
        if (photo && onNew) onNew(photo);
      }
    }
    draw();
    return {
      el: h("div", grid, input),
      ids: () => items.map(item => item.id),
      busy: () => working > 0,
      ops: () => [...items.filter(item => item.photo).map(item => ["put", "photos", item.photo]), ...removed.map(id => ["del", "photos", id])],
    };
  }

  // Chooses where something happened: search, a pin on a small map, or the position stored in a
  // photo. Name, address and pin can all be overridden by hand.
  function placePicker(initial) {
    const asValue = p => ({
      id: p.id || null, name: p.name || "", address: p.address || "", lat: p.lat ?? null, lng: p.lng ?? null,
      source: p.source || null, sourceId: p.sourceId || null,
    });
    const WHERE_FROM = {
      google: "Location from Google Maps.", osm: "Location from OpenStreetMap.",
      photo: "Location read from the photo.", manual: "Pin placed by hand.",
    };
    let v = asValue(initial || {});
    let map = null, mounted = false, alive = true;

    const name = h("input", { type: "text", value: v.name, placeholder: "Name of the place", "aria-label": "Place name", oninput: () => { v.name = name.value; } });
    const address = h("input", { type: "text", value: v.address, placeholder: "Address (optional)", "aria-label": "Place address", oninput: () => { v.address = address.value; } });
    const query = h("input", {
      type: "search", placeholder: "Search for a café, roaster or shop…", "aria-label": "Search for a place",
      onkeydown: e => { if (e.key === "Enter") { e.preventDefault(); search(); } },
    });
    const results = h("div.results");
    const status = h("div.hint");
    const savedNote = h("div.hint", "This is a saved place, so a new name, address or pin applies to everything logged there. To pick a different place, search for it.");
    const mapWrap = h("div.map-wrap", h("div.map"));
    const el = h("div.picker", h("div.search", query, button(".btn", "Search", search)), results, mapWrap, status,
      h("div.chosen", name, address), savedNote);

    function sync(recentre = true, note = "") {
      name.value = v.name;
      address.value = v.address;
      savedNote.hidden = !(v.id && (visitsAt(v.id).length || beansFrom(v.id).length));
      status.textContent = v.lat == null
        ? "No location yet. Search above, or click the map to drop a pin."
        : `${note || WHERE_FROM[v.source] || "Location saved."} ${v.lat.toFixed(5)}, ${v.lng.toFixed(5)}. Click the map to move the pin.`;
      if (!map) return;
      map.layer("pin", v.lat == null ? [] : [{ lat: v.lat, lng: v.lng, z: 5, el: pin("draft", "☕", v.name || "This place") }]);
      if (recentre && v.lat != null) map.setView(v.lat, v.lng, Math.max(map.view().zoom, 16));
    }

    function choose(result) {
      v = asValue((result.id && result) || findSaved(result) || result);
      query.value = "";
      fill(results);
      sync();
    }
    function list(heading, items, whenEmpty) {
      fill(results, heading && h("div.hint", heading),
        items.map(item => button("", [item.name, item.id && h("span.badge", "Saved"),
          h("small", item.address || (item.lat != null ? `${item.lat.toFixed(4)}, ${item.lng.toFixed(4)}` : ""))], () => choose(item))),
        !items.length && whenEmpty && h("div.hint", whenEmpty));
    }

    async function search() {
      const text = query.value.trim();
      if (!text) return;
      list("Searching…", []);
      const saved = [...S.places.values()].filter(p => `${p.name} ${p.address}`.toLowerCase().includes(text.toLowerCase())).slice(0, 4);
      const view = map && map.view();
      const near = v.lat != null ? v : view && view.zoom >= 8 ? view : null;
      let found = [], failed = false;
      try {
        found = await maps.search(text, near);
      } catch (err) {
        failed = true;
      }
      if (!alive) return;
      list("", [...saved, ...found.filter(r => !saved.some(p => samePlace(p, r)))],
        (failed ? "Place search isn't answering." : "Nothing found.") + " Type the name below and click the map to place the pin.");
    }

    // A new photo knows where it was taken: use that if there's no location yet, and offer what's there.
    async function fromPhoto(photo) {
      if (v.lat != null) return;
      const here = { lat: photo.lat, lng: photo.lng };
      const byDistance = (a, b) => maps.metres(a, here) - maps.metres(b, here);
      if (!v.name) {
        const saved = [...S.places.values()].filter(p => p.lat != null && maps.metres(p, here) < 150).sort(byDistance)[0];
        if (saved) {
          v = asValue(saved);
          return sync(true, "Matched to a saved place where the photo was taken.");
        }
      }
      v = { ...v, ...here, source: "photo" };
      sync();
      if (v.name) return;
      try {
        const around = await maps.nearby(here.lat, here.lng, 150);
        if (alive && !v.name && around.length) list("Near where the photo was taken:", around.sort(byDistance).slice(0, 6));
      } catch (err) { /* the pin is set; naming the place is up to the writer */ }
    }

    // Builds the map. Call once the picker is on screen, since a map can't measure a hidden box.
    async function show() {
      if (mounted) {
        if (map) map.resize();
        return;
      }
      mounted = true;
      const kind = await maps.ready();
      if (!alive) return;
      // With no location yet, start from wherever the tab's own map is looking.
      const behind = mapOf[S.tab] || mapOf.shops;
      const start = v.lat != null ? { lat: v.lat, lng: v.lng, zoom: 16 } : behind ? behind.view() : { lat: 20, lng: 0, zoom: 2 };
      map = kind === "none" ? null : maps.create(mapWrap.firstChild, start);
      if (!map) {
        fill(mapWrap, h("div.map-off", "The map couldn't start here. Search still works, and you can type the place's name."));
        return;
      }
      map.on("click", ({ lat, lng }) => {
        v = { ...v, lat, lng, source: "manual" };
        sync(false);
      });
      sync(false);
    }
    function rebuild() {
      if (map) map.destroy();
      map = null;
      mounted = false;
      fill(mapWrap, h("div.map"));
      show();
    }
    function destroy() {
      alive = false;
      if (map) map.destroy();
      map = null;
    }

    sync();
    return { el, show, rebuild, destroy, fromPhoto, get: () => ({ ...v, name: v.name.trim(), address: v.address.trim() }) };
  }

  // ── Editors ──

  // Shows a form in the dialog. save() may throw an Error whose message is shown to the writer.
  // dlg is #editor, or #editor2 for a form opened on top of another (adding beans from the pour form).
  function openEditor({ title, body, save, remove, picker, dlg = $("#editor") }) {
    let dirty = false;
    const error = h("p.error", { hidden: true });
    const saveButton = button(".btn.primary", "Save", async () => {
      saveButton.disabled = true;
      error.hidden = true;
      try {
        await save();
        dlg.close();
      } catch (err) {
        error.textContent = err.message;
        error.hidden = false;
      }
      saveButton.disabled = false;
    });
    const leave = () => { if (!dirty || confirm("Close without saving?")) dlg.close(); };
    fill(dlg,
      h("header", h("h2", title), button(".btn.ghost", "×", leave, { "aria-label": "Close" })),
      h("div.sheet-body", body),
      h("footer", remove && button(".btn.danger", "Delete", async () => { if (await remove()) dlg.close(); }), error, h("span.spacer"),
        button(".btn", "Cancel", leave), saveButton));
    dlg.oninput = dlg.onchange = () => { dirty = true; };
    dlg.oncancel = e => { if (dirty && !confirm("Close without saving?")) e.preventDefault(); };
    dlg.onclose = () => {
      if (picker) picker.destroy();
      openPicker = null;
      toastHome().appendChild(toastEl);
      fill(dlg);
    };
    openPicker = picker || null;
    dlg.showModal();
  }

  function sharedFields(post, firstDate, dateType) {
    let dateSet = !!post;
    const dateHint = h("span.hint");
    const date = h("input", { type: dateType, value: post ? post.date : firstDate, oninput: () => { dateSet = true; dateHint.textContent = ""; } });
    return {
      date, dateHint,
      // The first photo that knows when it was taken sets the date, unless one was already chosen.
      dateFromPhoto(photo) {
        if (!photo.takenAt || dateSet) return;
        date.value = dateType === "date" ? photo.takenAt.slice(0, 10) : photo.takenAt;
        dateHint.textContent = "Date taken from the photo. Change it if it's wrong.";
        dateSet = true;
      },
      rating: ratingInput(post && post.rating),
      people: tagInput(post && post.people, allPeople().map(p => p.name), "Add a name, then Enter"),
      notes: h("textarea", { value: (post && post.notes) || "" }),
    };
  }
  const checkPhotos = pics => { if (pics.busy()) throw new Error("A photo is still being read. Try again in a moment."); };

  function editVisit(visit, prefill) {
    // Logging a new visit from a café already in the journal: the visit just belongs to it, no map or search.
    const fixed = !visit && prefill && prefill.id ? S.places.get(prefill.id) : null;
    const picker = fixed ? null : placePicker(visit ? S.places.get(visit.placeId) : prefill);
    const f = sharedFields(visit, nowLocal(), "datetime-local");
    const pics = photoField(visit && visit.photoIds, photo => {
      f.dateFromPhoto(photo);
      if (picker && photo.lat != null) picker.fromPhoto(photo);
    });
    const had = textInput(visit && visit.had, "Flat white, cardamom bun…");
    f.notes.placeholder = "The coffee, the room, the music, whether you'd go back…";
    const where = fixed
      ? h("div.card.place-fixed", h("span.thumb", "📍"), h("div.body", h("div.name", fixed.name), fixed.address && h("div.line", fixed.address)))
      : picker.el;
    openEditor({
      title: visit ? "Edit visit" : fixed ? `Log a visit to ${fixed.name}` : "Log a visit",
      picker,
      body: [
        field("Photos", pics.el, fixed ? "The date is read from the first photo that has one. iPhone HEIC photos work."
          : "The date and place are read from the first photo that has them. iPhone HEIC photos work."),
        field("Where", where),
        h("div.cols", field("When", f.date, f.dateHint), field("What I had", had)),
        field("Rating", f.rating.el),
        field("Who with", f.people.el),
        field("Notes", f.notes),
      ],
      remove: visit && (() => deletePost(visit)),
      async save() {
        checkPhotos(pics);
        const chosen = fixed || picker.get();
        if (!chosen.name) throw new Error("Give the place a name: search for it, or type one under the map.");
        const place = placeRecord(chosen, { wishlist: false });
        const { example, ...base } = visit || { id: uid(), type: "visit", createdAt: nowIso() };
        S.shop = place.id;
        S.candidate = null;
        await commit([["put", "places", place], ...pics.ops(), ["put", "posts", {
          ...base, placeId: place.id, date: f.date.value, rating: f.rating.get(), had: had.value.trim(),
          notes: f.notes.value.trim(), people: f.people.get(), photoIds: pics.ids(), updatedAt: nowIso(),
        }]]);
        focusOn("shops", place);
      },
    });
    if (picker) picker.show();
  }

  // A place on its own: something for the want-to-try list, or fixing a saved place's name or pin.
  function editPlace(place, prefill) {
    const picker = placePicker(place || prefill);
    const visited = place && visitsAt(place.id).length > 0;
    const wish = h("input", { type: "checkbox", checked: place ? !!place.wishlist : true });
    const why = h("textarea", { value: (place && place.wishNote) || "", placeholder: "Who recommended it, what to order…" });
    openEditor({
      title: place ? "Edit place" : "Add a place to try",
      picker,
      body: [
        field("Where", picker.el),
        !visited && h("label.field", h("span", wish, " On my want-to-try list")),
        !visited && field("Why I want to go", why),
      ],
      remove: place && (() => deletePlace(place)),
      async save() {
        const where = picker.get();
        if (!where.name) throw new Error("Give the place a name: search for it, or type one under the map.");
        // Editing a saved place changes that place, even when a different search result was picked for it.
        const record = placeRecord(place ? { ...where, id: place.id } : where,
          visited ? {} : { wishlist: wish.checked, wishNote: why.value.trim() });
        S.shop = record.id;
        S.candidate = null;
        await commit([["put", "places", record]]);
        focusOn("shops", record);
      },
    });
    picker.show();
  }

  function editBean(bean, onSaved, onTop) {
    const b = bean || {};
    const picker = placePicker(b.placeId && S.places.get(b.placeId));
    const f = sharedFields(bean, nowLocal().slice(0, 10), "date");
    let where = b.bought || "shop";
    const pics = photoField(b.photoIds, photo => {
      f.dateFromPhoto(photo);
      if (photo.lat != null && where === "shop") picker.fromPhoto(photo);
    });
    const name = textInput(b.name, "What's on the bag");
    const roaster = textInput(b.roaster, "Who roasted them", used("bean", x => x.roaster));
    const origin = textInput(b.origin, "Country, region, farm");
    const process = textInput(b.process, "Washed, natural…", used("bean", x => x.process, ["Washed", "Natural", "Honey", "Anaerobic"]));
    const roast = h("select", h("option", { value: "" }, "Not sure"), ROASTS.map(r => h("option", { value: r, selected: r === b.roast }, r)));
    const tasting = tagInput(b.tastingNotes, used("bean", x => x.tastingNotes), "Blueberry, jasmine… then Enter");
    const online = textInput(b.onlineShop, "Website or roaster you ordered from", used("bean", x => x.onlineShop));
    f.notes.placeholder = "How they smell, what they're best for, whether to buy again…";

    const shopBox = field("Which shop", picker.el);
    const onlineBox = field("Ordered from", online, "Beans bought online float in the cloud above the map.");
    const pickWhere = kind => {
      where = kind;
      shopBox.hidden = kind !== "shop";
      onlineBox.hidden = kind !== "online";
      if (kind === "shop") picker.show();
    };
    const choice = h("div.choice", [["shop", "In a shop"], ["online", "Online"]].map(([kind, label]) =>
      h("label", h("input", { type: "radio", name: "bought", checked: where === kind, onchange: () => pickWhere(kind) }), " " + label)));

    openEditor({
      title: bean ? "Edit beans" : "Add beans",
      dlg: onTop ? $("#editor2") : undefined,
      picker,
      body: [
        h("div.cols", field("Beans", name), field("Roaster", roaster)),
        h("div.cols", field("Origin", origin), field("Process", process), field("Roast", roast)),
        field("Tasting notes", tasting.el),
        field("Photos", pics.el),
        field("Bought", choice), shopBox, onlineBox,
        h("div.cols", field("Date bought", f.date, f.dateHint)),
        field("Rating", f.rating.el),
        field("Who with", f.people.el),
        field("Notes", f.notes),
      ],
      remove: bean && (() => deletePost(bean)),
      async save() {
        checkPhotos(pics);
        if (!name.value.trim()) throw new Error("Give the beans a name.");
        const ops = pics.ops();
        let placeId = null, bought = where;
        if (where === "shop") {
          const shop = picker.get();
          if (shop.name) {
            const place = placeRecord(shop);
            ops.push(["put", "places", place]);
            placeId = place.id;
          } else bought = "";
        }
        const { example, ...base } = bean || { id: uid(), type: "bean", createdAt: nowIso() };
        S.bean = base.id;
        S.beanFrom = null;
        await commit([...ops, ["put", "posts", {
          ...base, name: name.value.trim(), roaster: roaster.value.trim(), origin: origin.value.trim(),
          process: process.value.trim(), roast: roast.value, tastingNotes: tasting.get(), bought, placeId,
          onlineShop: where === "online" ? online.value.trim() : "", date: f.date.value, rating: f.rating.get(),
          notes: f.notes.value.trim(), people: f.people.get(), photoIds: pics.ids(), updatedAt: nowIso(),
        }]]);
        focusOn("beans", S.places.get(placeId));
        if (onSaved) onSaved(S.posts.get(base.id));
      },
    });
    pickWhere(where);
  }

  function editPour(pour, beanId, machineName) {
    const p = pour || { beanId: beanId || "", machine: machineName || "" };
    const f = sharedFields(pour, nowLocal(), "datetime-local");
    const pics = photoField(p.photoIds, f.dateFromPhoto);
    const beans = postsOf("bean");
    const drink = textInput(p.drink, "Latte, pour-over, cortado…", used("pour", x => x.drink, ["Espresso", "Latte", "Flat white", "Cappuccino", "Cortado", "Pour-over", "Iced latte"]));
    const beanLabel = x => x.roaster ? `${x.name} (${x.roaster})` : x.name;
    const addBeans = h("option", { value: "+new" }, "+ Add new beans…");
    const beanSelect = h("select", h("option", { value: "" }, "Not recorded"),
      beans.map(x => h("option", { value: x.id, selected: x.id === p.beanId }, beanLabel(x))), addBeans);
    // "+ Add new beans…" opens the bean form over this one; once saved, the new beans are picked here.
    let chosenBean = beanSelect.value;
    beanSelect.addEventListener("change", () => {
      if (beanSelect.value !== "+new") {
        chosenBean = beanSelect.value;
        return;
      }
      beanSelect.value = chosenBean;
      editBean(null, added => {
        addBeans.before(h("option", { value: added.id }, beanLabel(added)));
        beanSelect.value = chosenBean = added.id;
        toast(`${added.name} added to Beans.`);
      }, true);
    });
    const number = (value, placeholder) => h("input", { type: "number", min: 0, step: "any", value: value ?? "", placeholder });
    const dose = number(p.doseG, "18"), time = number(p.timeS, "28");
    const grind = textInput(p.grind, "Setting or description", used("pour", x => x.grind));
    const machine = textInput(p.machine, "Machine or brewer", used("pour", x => x.machine));
    const milk = { ...(p.milk || { type: "", amount: "" }) };
    const milkType = textInput(milk.type, "Whole, oat, none…", used("pour", x => x.milk && x.milk.type, ["Whole", "Oat", "Almond", "Soy", "None"]));
    const milkAmount = amountSelect(milk.amount, v => { milk.amount = v; }, "Not noted");
    const additions = additionsInput(p.additions, used("pour", x => (x.additions || []).map(a => a.name), ["Honey", "Vanilla syrup", "Caramel", "Cinnamon", "Sugar"]));
    const nextTime = h("textarea", { value: p.nextTime || "", placeholder: "Grind finer, less milk, pull it shorter…", style: "min-height:3.2rem" });
    f.notes.placeholder = "What you liked, what you didn't, how the milk frothed…";

    openEditor({
      title: pour ? "Edit pour" : "Log a pour",
      body: [
        field("Photos", pics.el),
        h("div.cols", field("Drink", drink), field("Beans", beanSelect), field("When", f.date, f.dateHint)),
        h("div.cols", field("Dose (g)", dose), field("Time (s)", time)),
        h("div.cols", field("Grind size", grind), field("Machine", machine)),
        h("div.cols", field("Milk", milkType), field("How much milk", milkAmount)),
        field("Syrups and flavours", additions.el),
        field("Rating", f.rating.el),
        field("Notes", f.notes),
        field("Next time I'd", nextTime),
        field("Who with", f.people.el),
      ],
      remove: pour && (() => deletePost(pour)),
      async save() {
        checkPhotos(pics);
        // yieldG is no longer recorded; drop it from pours saved before the field was removed.
        const { example, yieldG, ...base } = pour || { id: uid(), type: "pour", createdAt: nowIso() };
        await commit([...pics.ops(), ["put", "posts", {
          ...base, beanId: beanSelect.value || null, date: f.date.value, drink: drink.value.trim(),
          doseG: numberOrNull(dose), timeS: numberOrNull(time),
          grind: grind.value.trim(), machine: machine.value.trim(),
          milk: { type: milkType.value.trim(), amount: milkType.value.trim() ? milk.amount : "" },
          additions: additions.get(), rating: f.rating.get(), notes: f.notes.value.trim(), nextTime: nextTime.value.trim(),
          people: f.people.get(), photoIds: pics.ids(), updatedAt: nowIso(),
        }]]);
      },
    });
  }

  // ── Coffee Shops tab ──

  function shopRows() {
    const q = S.q.toLowerCase();
    const rows = [];
    for (const place of S.places.values()) {
      const visits = visitsAt(place.id);
      if (visits.length) {
        const shown = visits.filter(matches);
        if (shown.length) rows.push({ place, visits: shown });
      } else if (place.wishlist && !S.person && (!q || `${place.name} ${place.address} ${place.wishNote || ""}`.toLowerCase().includes(q))) {
        rows.push({ place, visits: [] });
      }
    }
    return rows.sort((a, b) => (b.visits[0] ? b.visits[0].date : "").localeCompare(a.visits[0] ? a.visits[0].date : "") ||
      a.place.name.localeCompare(b.place.name));
  }

  function shopList() {
    const rows = shopRows();
    const visited = rows.filter(r => r.visits.length), wishes = rows.filter(r => !r.visits.length);
    const row = ({ place, visits }) => {
      const photoId = visits.flatMap(v => v.photoIds)[0];
      const top = topCompanion(visits);
      return button(".card", [
        photoId ? photoImg(photoId, ".thumb") : h("span.thumb", visits.length ? (top ? personIcon(top.name) : "☕") : "★"),
        h("div.body",
          h("div.name", place.name, place.example && h("span.badge", "Example")),
          h("div.line", place.address || (place.lat == null ? "No map location yet" : "")),
          visits.length
            ? h("div.line", stars(avg(visits)), ` ${plural(visits.length, "visit")} · last ${fmtDate(visits[0].date, true)}`)
            : place.wishNote && h("div.line", place.wishNote)),
      ], () => openShop(place.id));
    };
    return [
      h("div.toolbar",
        button(".btn.primary", "+ Log a visit", () => editVisit()),
        button(".btn", "+ Want to try", () => editPlace())),
      !rows.length && h("div.empty", filtering() ? "Nothing matches that." :
        "No coffee shops yet. Log a visit and add a photo: the journal reads the date and place from it."),
      visited.length > 0 && h("div.section-title", `Visited · ${visited.length}`), visited.length > 0 && h("div.shop-grid", visited.map(row)),
      wishes.length > 0 && h("div.section-title", `Want to try · ${wishes.length}`), wishes.length > 0 && h("div.shop-grid", wishes.map(row)),
    ];
  }

  function shopDetail(place) {
    const visits = visitsAt(place.id), rating = avg(visits);
    return [
      button(".link", "← All coffee shops", () => { S.shop = null; renderShops(); }),
      h("h2", { style: "margin-top:.6rem" }, place.name,
        place.example && h("span.badge", "Example"),
        !visits.length && place.wishlist && h("span.badge.wish", "Want to try")),
      place.address && h("p.muted", place.address),
      h("p.muted", place.lat == null ? "No map location yet. Edit the place to add one." : [
        `${place.lat.toFixed(5)}, ${place.lng.toFixed(5)} · `,
        h("a", { href: mapsLink(place), target: "_blank", rel: "noopener" }, "Open in Google Maps"),
      ]),
      rating != null && h("p", stars(rating), ` ${rating.toFixed(1)} average`),
      !visits.length && place.wishNote && h("p.notes", place.wishNote),
      h("div.actions",
        button(".btn.primary", "+ Log a visit", () => editVisit(null, place)),
        button(".btn", "Edit place", () => editPlace(place))),
      h("div.section-title", visits.length ? plural(visits.length, "visit") : "No visits yet"),
      visits.map(v => h("div.card",
        h("div", h("strong", fmtDate(v.date)), " ", stars(v.rating), v.example && h("span.badge", "Example")),
        v.had && h("div.muted", "Had: " + v.had),
        peopleChips(v.people),
        v.notes && h("p.notes", v.notes),
        gallery(v.photoIds),
        h("div.actions", button(".btn.small", "Edit", () => editVisit(v))))),
    ];
  }

  function drawShopPins() {
    const map = mapOf.shops;
    if (!map) return;
    map.layer("saved", shopRows().filter(r => r.place.lat != null).map(({ place, visits }) => {
      // A visited café's pin shows who it's most often shared with.
      const top = topCompanion(visits);
      const title = top ? `${place.name} · most often with ${top.name} (${plural(top.n, "visit")})` : place.name;
      return {
        lat: place.lat, lng: place.lng, z: visits.length ? 3 : 2,
        el: pin(visits.length ? "visited" : "wish", visits.length ? (top ? personIcon(top.name) : "☕") : "★", title, () => openShop(place.id), place.id === S.shop && !S.candidate),
      };
    }));
    const saved = [...S.places.values()];
    const fresh = S.nearbyOn ? S.nearby.filter(c => !saved.some(p => samePlace(p, c))) : [];
    const isPicked = c => !!S.candidate && (c === S.candidate || samePlace(c, S.candidate));
    map.layer("nearby", fresh.map(c => ({
      lat: c.lat, lng: c.lng, z: isPicked(c) ? 4 : 1,
      el: pin("nearby", "", c.name, () => pickCandidate(c), isPicked(c)),
    })));
  }

  // A café not in the journal yet, picked on the map: its dot is highlighted while its card is open.
  function pickCandidate(c) {
    S.candidate = c;
    drawShopPins();
    renderCandidate();
  }

  function renderCandidate() {
    const c = S.candidate, el = $("#candidate");
    el.hidden = !c;
    if (!c) return;
    fill(el,
      h("div", h("strong", c.name), h("div.muted", c.address || "Not in the journal yet")),
      button(".btn.primary.small", "Log a visit", () => editVisit(null, c)),
      button(".btn.small", "Want to try", async () => {
        const place = placeRecord(c, { wishlist: true });
        S.candidate = null;
        S.shop = place.id;
        await commit([["put", "places", place]]);
      }),
      button(".btn.ghost.small", "×", () => pickCandidate(null), { "aria-label": "Dismiss" }));
  }

  function renderMapTools() {
    fill($("#shopsMapTools"),
      h("label.toggle", h("input", {
        type: "checkbox", checked: S.nearbyOn,
        onchange: e => {
          S.nearbyOn = e.target.checked;
          S.candidate = null;
          if (S.nearbyOn) loadNearby();
          else renderShops();
        },
      }), " Show cafés I haven't tried"),
      S.nearbyOn && S.moved && button(".btn.small", "Search this area", loadNearby),
      S.nearbyOn && S.nearbyNote && h("span.note", S.nearbyNote),
      button(".btn.small", "📍 Near me", nearMe, { title: "Centre the map on where you are" }));
  }

  async function loadNearby() {
    const map = mapOf.shops;
    if (!map) return;
    const view = map.view();
    S.moved = false;
    if (view.radius > 20000) {
      S.nearby = [];
      S.nearbyNote = "Zoom in to look for cafés";
      return renderShops();
    }
    S.nearbyNote = "Looking…";
    renderMapTools();
    try {
      S.nearby = await maps.nearby(view.lat, view.lng, Math.min(view.radius, 5000));
      S.nearbyNote = S.nearby.length ? "" : "No cafés found here";
    } catch (err) {
      S.nearby = [];
      S.nearbyNote = "Café search isn't answering. Try again in a minute";
    }
    renderShops();
  }

  function nearMe() {
    const map = mapOf.shops;
    if (!map || !navigator.geolocation) return toast("This browser can't share your location.");
    navigator.geolocation.getCurrentPosition(
      pos => {
        map.setView(pos.coords.latitude, pos.coords.longitude, 15);
        if (S.nearbyOn) loadNearby();
      },
      () => toast("Couldn't get your location. The browser may have blocked it."),
      { timeout: 10000 });
  }

  function openShop(id) {
    S.shop = id;
    S.candidate = null;
    if (S.tab !== "shops") showTab("shops");
    else renderShops();
    focusOn("shops", S.places.get(id));
  }

  function renderShops() {
    const place = S.shop && S.places.get(S.shop);
    if (!place) S.shop = null;
    fill($("#shopsSide"), place ? shopDetail(place) : shopList());
    drawShopPins();
    renderMapTools();
    renderCandidate();
  }

  // ── Beans tab ──

  const beanRows = () => postsOf("bean").filter(b => matches(b) &&
    (!S.beanFrom || (S.beanFrom === "online" ? b.bought === "online" : b.placeId === S.beanFrom)));

  function boughtText(bean) {
    const place = bean.placeId && S.places.get(bean.placeId);
    if (bean.bought === "online") return "☁️ Online" + (bean.onlineShop ? ` · ${bean.onlineShop}` : "");
    return place ? place.name : "";
  }

  function beanList() {
    const rows = beanRows();
    const from = S.beanFrom === "online" ? "Bought online" : S.beanFrom && S.places.get(S.beanFrom) ? "From " + S.places.get(S.beanFrom).name : "";
    return [
      h("div.toolbar",
        button(".btn.primary", "+ Add beans", () => editBean()),
        from && h("span.chip.on", from, button("", "×", () => { S.beanFrom = null; renderBeans(); }, { "aria-label": "Show all beans", style: "color:#fff" }))),
      !rows.length && h("div.empty", filtering() || S.beanFrom ? "Nothing matches that." :
        "No beans yet. Add a bag, then link your pours to it to see which beans you really like."),
      rows.map(bean => {
        const pours = poursWith(bean.id), pourAvg = avg(pours);
        return button(".card", [
          bean.photoIds[0] ? photoImg(bean.photoIds[0], ".thumb") : h("span.thumb", beanGlyph()),
          h("div.body",
            h("div.name", bean.name, bean.example && h("span.badge", "Example")),
            h("div.line", [bean.roaster, bean.origin, bean.roast && bean.roast + " roast"].filter(Boolean).join(" · ")),
            h("div.line", stars(bean.rating), ` ${plural(pours.length, "pour")}`, pourAvg != null && ` averaging ${pourAvg.toFixed(1)}`,
              boughtText(bean) && ` · ${boughtText(bean)}`)),
        ], () => openBean(bean.id));
      }),
    ];
  }

  function beanDetail(bean) {
    const place = bean.placeId && S.places.get(bean.placeId);
    const pours = poursWith(bean.id), pourAvg = avg(pours);
    const fact = (label, value) => value && [h("dt", label), h("dd", value)];
    const bought = [boughtText(bean), bean.date && fmtDate(bean.date)].filter(Boolean).join(" · ");
    return [
      button(".link", "← All beans", () => { S.bean = null; renderBeans(); }),
      h("h2", { style: "margin-top:.6rem" }, bean.name, bean.example && h("span.badge", "Example")),
      bean.roaster && h("p.muted", bean.roaster),
      h("dl.facts",
        fact("Origin", bean.origin), fact("Process", bean.process), fact("Roast", bean.roast), fact("Bought", bought),
        fact("My rating", bean.rating != null && [stars(bean.rating), ` ${bean.rating}`])),
      bean.tastingNotes.length > 0 && h("div.chips", bean.tastingNotes.map(t => h("span.chip.tone", t))),
      peopleChips(bean.people),
      bean.notes && h("p.notes", bean.notes),
      gallery(bean.photoIds),
      h("div.actions",
        button(".btn.primary", "+ Log a pour with these", () => editPour(null, bean.id)),
        button(".btn", "Edit beans", () => editBean(bean)),
        place && place.lat != null && button(".btn", "Show shop on map", () => focusOn("beans", place))),
      h("div.section-title", pours.length
        ? `Pour diary · ${plural(pours.length, "pour")}` + (pourAvg != null ? ` · average ${pourAvg.toFixed(1)}` : "")
        : "No pours with these beans yet"),
      pours.map(p => pourCard(p, true)),
    ];
  }

  function drawBeanPins() {
    const beans = postsOf("bean").filter(matches);
    fill($("#cloud"), h("span.puff", "☁️"), h("span.label", `Online · ${beans.filter(b => b.bought === "online").length}`));
    const map = mapOf.beans;
    if (!map) return;
    const byPlace = new Map();
    for (const bean of beans) {
      const place = bean.placeId && S.places.get(bean.placeId);
      if (place && place.lat != null) byPlace.set(place, [...(byPlace.get(place) || []), bean]);
    }
    map.layer("beans", [...byPlace].map(([place, list]) => ({
      lat: place.lat, lng: place.lng, z: 2,
      el: pin("bean", beanGlyph(), `${place.name}: ${plural(list.length, "bag")} of beans`, () => {
        S.bean = list.length === 1 ? list[0].id : null;
        S.beanFrom = list.length === 1 ? null : place.id;
        renderBeans();
      }, list.some(b => b.id === S.bean)),
    })));
  }

  function openBean(id) {
    S.bean = id;
    if (S.tab !== "beans") showTab("beans");
    else renderBeans();
    const bean = S.posts.get(id);
    focusOn("beans", bean && S.places.get(bean.placeId));
  }

  function renderBeans() {
    const bean = S.bean && S.posts.get(S.bean);
    if (!bean) S.bean = null;
    fill($("#beansSide"), bean ? beanDetail(bean) : beanList());
    drawBeanPins();
  }

  // ── Pours tab ──

  // A pour's recipe line ("18 g in · 28 s · grind: 12 · machine") and its milk and flavour chips.
  function pourDetails(p) {
    const recipe = [p.doseG != null && `${p.doseG} g in`, p.timeS != null && `${p.timeS} s`,
      p.grind && `grind: ${p.grind}`, p.machine].filter(Boolean).join(" · ");
    const amount = (label, key) => h("span.chip.tone", label + (key ? ` · ${AMOUNTS[key]}` : ""));
    const extras = [p.milk && p.milk.type && amount(p.milk.type + " milk", p.milk.amount), ...(p.additions || []).map(a => amount(a.name, a.amount))].filter(Boolean);
    return [recipe && h("div", recipe), extras.length > 0 && h("div.chips", extras)];
  }

  function pourCard(p, inBeanDiary) {
    const bean = p.beanId && S.posts.get(p.beanId);
    return h("div.card" + (inBeanDiary ? "" : ".pour"),
      !inBeanDiary && p.photoIds.length > 0 && button(".cover", [
        photoImg(p.photoIds[0], "", "full"),
        p.photoIds.length > 1 && h("span.more", `+${p.photoIds.length - 1}`),
      ], () => lightbox(p.photoIds, 0), { "aria-label": "Open photos" }),
      h("div" + (inBeanDiary ? "" : ".inner"),
        h("h3", p.drink || "Pour", p.example && h("span.badge", "Example")),
        h("div.muted", fmtDate(p.date), " ", stars(p.rating)),
        !inBeanDiary && bean && h("div", "Beans: ", button(".link", bean.name, () => openBean(bean.id))),
        pourDetails(p),
        peopleChips(p.people),
        p.notes && h("p.notes", p.notes),
        p.nextTime && h("p.notes", h("strong", "Next time: "), p.nextTime),
        inBeanDiary && gallery(p.photoIds),
        h("div.actions", button(".btn.small", "Edit", () => editPour(p)))));
  }

  // ── Feed tab: every café visit and pour, newest first ──

  // Full-width photos that swipe sideways, with a counter and arrows when there's more than one.
  function feedGallery(ids) {
    if (!ids.length) return null;
    const many = ids.length > 1;
    const count = many && h("span.count", `1/${ids.length}`);
    const track = h("div.post-track", {
      onscroll: () => { if (count) count.textContent = `${Math.round(track.scrollLeft / track.clientWidth) + 1}/${ids.length}`; },
    }, ids.map((id, i) => button(".post-photo", photoImg(id, "", "full"), () => lightbox(ids, i), { "aria-label": `Open photo ${i + 1}` })));
    const step = by => track.scrollBy({ left: by * track.clientWidth, behavior: "smooth" });
    return h("div.post-gallery", track, count,
      many && button(".nav.prev", "‹", () => step(-1), { "aria-label": "Previous photo" }),
      many && button(".nav.next", "›", () => step(1), { "aria-label": "Next photo" }));
  }

  function feedPost(p) {
    const visit = p.type === "visit";
    const place = visit && S.places.get(p.placeId);
    const bean = !visit && p.beanId && S.posts.get(p.beanId);
    const where = visit
      ? (place ? [button(".link", place.name, () => openShop(place.id)), place.address && h("span.muted", " · " + place.address)] : "Café not saved")
      : ["At home", p.machine && h("span.muted", " · " + p.machine)];
    return h("article.card.post",
      h("header.post-head",
        h("span.avatar", { style: `--c:var(${visit ? "--visited" : "--accent"})`, title: visit ? "Café visit" : "Pour" }, visit ? "📍" : "☕"),
        h("div.body",
          h("div.who", visit ? (place ? place.name : "Café visit") : p.drink || "Pour", p.example && h("span.badge", "Example")),
          h("div.muted", (visit ? "Café visit" : "Made at home") + " · " + fmtDate(p.date))),
        p.rating != null && stars(p.rating)),
      feedGallery(p.photoIds),
      h("div.post-body",
        h("div.post-tag", h("span.icon", "📍"), h("span", where)),
        p.people && p.people.length > 0 && h("div.post-tag", h("span.icon", "👥"),
          h("span", "with ", p.people.map((name, i) => [i ? (i === p.people.length - 1 ? " and " : ", ") : "",
            button(".link", withIcon(name), () => { S.person = name; render(); })]))),
        visit && p.had && h("div", h("strong", "Had: "), p.had),
        bean && h("div", h("strong", "Beans: "), button(".link", bean.name, () => openBean(bean.id))),
        !visit && pourDetails(p),
        p.notes && h("p.notes", p.notes),
        !visit && p.nextTime && h("p.notes", h("strong", "Next time: "), p.nextTime),
        h("div.actions", button(".btn.small", "Edit", () => (visit ? editVisit(p) : editPour(p))))));
  }

  function renderFeed() {
    const posts = [...postsOf("visit"), ...postsOf("pour")].filter(matches)
      .sort((a, b) => (b.date || "").localeCompare(a.date || "") || b.createdAt.localeCompare(a.createdAt));
    fill($("#tab-feed"), h("div.feed",
      h("div.toolbar",
        button(".btn.primary", "+ Log a visit", () => editVisit()),
        button(".btn", "+ Log a pour", () => editPour()),
        h("span.spacer"), h("span.muted", plural(posts.length, "post"))),
      posts.length ? posts.map(feedPost) : h("div.empty", filtering() ? "Nothing matches that." :
        "Nothing here yet. Café visits and pours show up here, newest first.")));
  }

  // ── Machines: the best settings found on each one ──

  const machineKey = p => (p.machine || "").trim().toLowerCase() || "none";
  // Every machine pours were made on, most used first; pours with no machine noted are grouped last.
  function allMachines() {
    const seen = new Map();
    for (const p of postsOf("pour")) {
      const key = machineKey(p);
      const entry = seen.get(key) || { key, name: key === "none" ? "No machine noted" : p.machine.trim(), pours: [] };
      entry.pours.push(p);
      seen.set(key, entry);
    }
    return [...seen.values()].sort((a, b) => (a.key === "none") - (b.key === "none") ||
      b.pours.length - a.pours.length || a.name.localeCompare(b.name));
  }
  // The highest-rated pour for each bean (the newest one on a tie), best first.
  function topPourPerBean(pours) {
    const best = new Map();
    for (const p of pours) {
      if (p.rating == null || !S.posts.has(p.beanId)) continue;
      const current = best.get(p.beanId);
      if (!current || p.rating > current.rating) best.set(p.beanId, p);
    }
    return [...best.values()].sort((a, b) => b.rating - a.rating);
  }
  const round1 = n => Math.round(n * 10) / 10;
  // Grind is free text: averaged when every setting is a number, otherwise the most common one.
  function averageSettings(pours) {
    const mean = key => {
      const values = pours.map(p => p[key]).filter(v => v != null);
      return values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;
    };
    const grinds = pours.map(p => (p.grind || "").trim()).filter(Boolean);
    const numeric = grinds.length > 0 && grinds.every(g => /^-?\d+(\.\d+)?$/.test(g));
    return {
      doseG: mean("doseG"), timeS: mean("timeS"),
      grind: numeric ? String(round1(grinds.reduce((a, g) => a + Number(g), 0) / grinds.length)) : (mostCommon(grinds) || {}).value || "",
    };
  }
  function settingsView(s) {
    const item = (value, label) => value != null && value !== "" && h("span.setting", h("b", value), h("small", label));
    const items = [
      item(s.doseG != null ? round1(s.doseG) + " g" : null, "dose"),
      item(s.timeS != null ? Math.round(s.timeS) + " s" : null, "time"),
      item(s.grind, "grind"),
    ].filter(Boolean);
    return items.length ? h("div.settings", items) : h("div.muted", "No settings recorded.");
  }

  // The selected machine's best settings, averaged over the top pour of each bean made on it.
  function machineSummary(m) {
    const tops = topPourPerBean(m.pours);
    return h("div.machine-summary",
      h("div.muted", plural(m.pours.length, "pour") + (tops.length ? ` · best settings, from the top pour of ${plural(tops.length, "bean")}` : "")),
      tops.length ? settingsView(averageSettings(tops)) : h("div.muted", "Rate pours made with logged beans to see the best settings."));
  }

  // ── Pours tab: machine, then each bean's best pour on the left; a notepad of every other pour on the right ──

  // A machine's pours grouped by bean. Each group's best pour is its highest rated (the newest on a tie),
  // or simply the newest while none are rated. Best-rated beans come first; pours with no beans go last.
  function beanGroups(pours) {
    const groups = new Map();
    for (const p of pours) {
      const key = S.posts.has(p.beanId) ? p.beanId : "none";
      if (!groups.has(key)) groups.set(key, { key, bean: S.posts.get(p.beanId) || null, pours: [] });
      groups.get(key).pours.push(p);
    }
    for (const g of groups.values()) {
      g.best = g.pours.reduce((best, p) => (p.rating != null && (best.rating == null || p.rating > best.rating) ? p : best), g.pours[0]);
    }
    return [...groups.values()].sort((a, b) => (a.key === "none") - (b.key === "none") ||
      (b.best.rating ?? -1) - (a.best.rating ?? -1) || a.bean.name.localeCompare(b.bean.name));
  }

  const amountText = (name, key) => name + (key ? ` (${AMOUNTS[key]})` : "");
  const pourExtrasText = p => [p.milk && p.milk.type && amountText(p.milk.type + " milk", p.milk.amount),
    ...(p.additions || []).map(a => amountText(a.name, a.amount))].filter(Boolean).join(", ");

  const machineLabel = p => (p.machine || "").trim() || "no noted machine";

  // machine is null when none is selected: the bean's best pour is then its best on any machine.
  function bestPourCard(g, machine) {
    const p = g.best, rated = p.rating != null;
    const where = machine ? " on " + (machine.key === "none" ? "no noted machine" : machine.name) : "";
    return h("div.card.best-pour",
      h("div.best-head",
        g.bean ? h("span.thumb", { innerHTML: BEAN_ICON }) : h("span.thumb", "☕"),
        h("div.body",
          h("div.name", g.bean ? button(".link", g.bean.name, () => openBean(g.bean.id)) : "Beans not recorded",
            g.bean && g.bean.example && h("span.badge", "Example")),
          h("div.line", [g.bean && g.bean.roaster, plural(g.pours.length, "pour") + where].filter(Boolean).join(" · "))),
        p.photoIds.length > 0 && button(".best-photo", photoImg(p.photoIds[0]), () => lightbox(p.photoIds, 0), { "aria-label": "Open photos" })),
      h("div.best-label", rated ? "Best pour" : "Latest pour · not rated yet"),
      h("div.best-meta", rated && stars(p.rating), " ", [p.drink, fmtDate(p.date), !machine && "on " + machineLabel(p)].filter(Boolean).join(" · ")),
      settingsView(p),
      pourExtrasText(p) && h("div.muted", pourExtrasText(p)),
      p.notes && h("p.notes", p.notes),
      p.nextTime && h("p.notes", h("strong", "Next time: "), p.nextTime),
      peopleChips(p.people),
      h("div.actions", button(".btn.small", "Edit", () => editPour(p))));
  }

  // One pour in the brew log: when, how it was brewed, and who with. No photos, ratings or notes here.
  // With no machine selected, the details also say which machine it was made on.
  function noteEntry(p, showMachine) {
    const details = [p.drink, p.doseG != null && `${p.doseG} g`, p.timeS != null && `${p.timeS} s`, p.grind && `grind ${p.grind}`,
      pourExtrasText(p), showMachine && "on " + machineLabel(p)].filter(Boolean).join(" · ");
    return h("li.note-entry",
      h("span.note-bean", { innerHTML: BEAN_ICON, "aria-hidden": "true" }),
      h("div.note-line", h("strong", fmtDate(p.date)), p.example && h("span.badge", "Example"),
        button(".link.note-edit", "edit", () => editPour(p))),
      details && h("div.note-detail", details),
      p.people && p.people.length > 0 && h("div.note-detail", "with ", p.people.map((name, i) => [i ? ", " : "", withIcon(name)])));
  }

  function renderPours() {
    const machines = allMachines();
    if (S.pourMachine && !machines.some(m => m.key === S.pourMachine)) S.pourMachine = "";
    const machine = machines.find(m => m.key === S.pourMachine) || null;
    const pours = (machine ? machine.pours : postsOf("pour")).filter(matches);
    const groups = beanGroups(pours);
    const picker = h("select.machine-title", {
      "aria-label": "Machine", onchange: e => { S.pourMachine = e.target.value; renderPours(); },
    },
    h("option", { value: "" }, "None selected"),
    machines.map(m => h("option", { value: m.key, selected: m.key === S.pourMachine }, m.name)));
    fill($("#tab-pours"),
      h("div.pours-left",
        h("div.machine-bar", picker,
          button(".btn.primary", "+ Log a pour", () => editPour(null, "", machine && machine.key !== "none" ? machine.name : ""))),
        machine ? machineSummary(machine) : h("p.muted.machine-hint", "Showing every machine. Pick one to see its best settings and its own brew log."),
        h("div.section-title", (machine ? `Beans on ${machine.name}` : "Beans on every machine") + ` · ${groups.length}`),
        groups.length ? groups.map(g => bestPourCard(g, machine))
          : h("div.empty", filtering() ? "Nothing matches that." : "No pours yet. Log one with the beans, dose, grind and milk, and what you'd change next time.")),
      h("div.pours-right",
        h("div.notepad",
          h("div.notepad-head", h("h3", "Brew log"), h("span.muted", machine ? machine.name : "All machines")),
          groups.length
            ? groups.map(g => h("section.note-group",
              h("h4", h("span.note-bag", { innerHTML: BAG_ICON, "aria-hidden": "true" }),
                g.bean ? g.bean.name : "Beans not recorded", h("span.muted", " · " + plural(g.pours.length, "pour"))),
              h("ul", g.pours.map(p => noteEntry(p, !machine)))))
            : h("p.note-empty", filtering() ? "Nothing matches that." : "No pours logged yet."))));
  }

  // ── Home tab ──
  // Statistics leave out the example entries, so they only count what Farouk logged himself.

  const realPosts = type => postsOf(type).filter(p => !p.example);
  function dayOf(value) {
    const [y, m, d] = (value || "").slice(0, 10).split("-").map(Number);
    return y ? new Date(y, m - 1, d) : null;
  }
  function mondayOf(date) {
    const d = new Date(date.getFullYear(), date.getMonth(), date.getDate());
    d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
    return d;
  }
  // Calendar weeks start on Monday; 0 is this week. Rounded, because a daylight-saving change makes a week an hour short or long.
  function weeksAgo(value) {
    const day = dayOf(value);
    return day ? Math.round((mondayOf(new Date()) - mondayOf(day)) / (7 * 864e5)) : null;
  }
  // The most common value (compared ignoring case), shown as first written, with how often it came up.
  function mostCommon(values) {
    const seen = new Map();
    for (const value of values) {
      const key = (value || "").trim().toLowerCase();
      if (!key) continue;
      const entry = seen.get(key) || { value: value.trim(), n: 0 };
      entry.n++;
      seen.set(key, entry);
    }
    return [...seen.values()].sort((a, b) => b.n - a.n)[0] || null;
  }
  const dotSize = n => Math.min(28, Math.round(9 + 4 * Math.sqrt(n - 1)));

  function homeStats() {
    const visits = realPosts("visit"), pours = realPosts("pour"), beans = realPosts("bean");
    const byPlace = new Map();
    for (const v of visits) byPlace.set(v.placeId, [...(byPlace.get(v.placeId) || []), v]);
    const shops = [...byPlace].map(([id, list]) => ({ place: S.places.get(id), visits: list, rating: avg(list) }))
      .filter(s => s.place);
    const people = new Map();
    for (const p of [...visits, ...pours, ...beans]) {
      for (const name of p.people || []) {
        const entry = people.get(name.toLowerCase()) || { name, n: 0 };
        entry.n++;
        people.set(name.toLowerCase(), entry);
      }
    }
    return {
      visits, pours, beans,
      mostVisited: [...shops].sort((a, b) => b.visits.length - a.visits.length)[0] || null,
      topRated: shops.filter(s => s.rating != null)
        .sort((a, b) => b.rating - a.rating || b.visits.length - a.visits.length)[0] || null,
      drink: mostCommon(pours.map(p => p.drink)),
      bestPour: pours.filter(p => p.rating != null)
        .sort((a, b) => b.rating - a.rating || (b.date || "").localeCompare(a.date || ""))[0] || null,
      buddies: [...people.values()].sort((a, b) => b.n - a.n || a.name.localeCompare(b.name)).slice(0, 8),
    };
  }

  function weekChart(visits, pours) {
    const WEEKS = 12;
    const weeks = Array.from({ length: WEEKS }, () => ({ pours: 0, visits: 0 }));
    const add = (list, key) => list.forEach(p => {
      const ago = weeksAgo(p.date);
      if (ago != null && ago >= 0 && ago < WEEKS) weeks[WEEKS - 1 - ago][key]++;
    });
    add(pours, "pours");
    add(visits, "visits");
    const most = Math.max(1, ...weeks.map(w => w.pours + w.visits));
    const monday = mondayOf(new Date());
    const startOf = i => new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() - 7 * (WEEKS - 1 - i));
    const short = d => d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
    return h("div",
      h("div.bars", weeks.map((w, i) => {
        const total = w.pours + w.visits;
        return h("div.col" + (i === WEEKS - 1 ? ".now" : ""), {
          title: `Week of ${short(startOf(i))}: ${plural(w.pours, "cup")} made, ${plural(w.visits, "café visit")}`,
        },
        h("span.num", total || ""),
        w.visits > 0 && h("div.seg", { style: `height:${(w.visits / most) * 100}%;background:var(--visited)` }),
        w.pours > 0 && h("div.seg", { style: `height:${(w.pours / most) * 100}%;background:var(--accent)` }));
      })),
      h("div.bar-labels", weeks.map((w, i) => h("span", i === WEEKS - 1 ? "This wk" : i % 3 === 2 ? short(startOf(i)) : ""))),
      h("div.key",
        h("span", h("i", { style: "background:var(--accent)" }), "Made at home"),
        h("span", h("i", { style: "background:var(--visited)" }), "Café visits")));
  }

  // ── Money: what a café cup costs, and what each cup made at home saves ──
  // Defaults come from megan/config.js; prices changed in the app are kept in the browser and win over them.
  const prices = () => ({
    cafeCup: S.prices.cafeCup ?? config.cafeCupPrice ?? 7,
    homeSaving: S.prices.homeSaving ?? config.homeCupSaving ?? 4,
  });
  const money = n => "$" + n.toLocaleString(undefined, Number.isInteger(n) ? {} : { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  function editPrices() {
    const p = prices();
    const amount = value => h("input", { type: "number", min: 0, step: "0.25", value });
    const cafe = amount(p.cafeCup), home = amount(p.homeSaving);
    openEditor({
      title: "Coffee prices",
      body: [
        h("p.muted", "Used for the estimates on the home page: money spent is café visits times the price of a café cup, money saved is cups made at home times the saving per cup."),
        h("div.cols",
          field("Price of a café cup ($)", cafe, `Default ${money(config.cafeCupPrice ?? 7)}`),
          field("Saved per cup made at home ($)", home, `Default ${money(config.homeCupSaving ?? 4)}`)),
      ],
      async save() {
        const cafeCup = numberOrNull(cafe), homeSaving = numberOrNull(home);
        if (cafeCup == null || homeSaving == null || cafeCup < 0 || homeSaving < 0) throw new Error("Enter both amounts as numbers, 0 or more.");
        S.prices = { cafeCup, homeSaving };
        await store.setMeta("prices", S.prices);
        render();
      },
    });
  }

  function renderHome() {
    const st = homeStats();
    const visitedPlaces = new Set(st.visits.map(v => v.placeId)).size;
    const thisWeek = list => list.filter(p => weeksAgo(p.date) === 0).length;

    const link = (tab, icon, color, title, sub) => button(".home-link", [
      h("span.icon", { style: `--c:${color}` }, icon), h("span", h("strong", title), h("span.muted", sub)), h("span.go", "›"),
    ], () => showTab(tab));
    fill($("#homeNav"),
      link("shops", "📍", "var(--visited)", "Coffee Shops", plural(visitedPlaces, "café") + " visited"),
      link("beans", beanGlyph(), "var(--bean)", "Beans", plural(st.beans.length, "bag") + " logged"),
      link("pours", "☕", "var(--accent)", "Pours", plural(st.pours.length, "pour") + " made"),
      link("feed", "📸", "var(--gold)", "Feed", "Every visit and pour, newest first"));

    const tile = (value, label, sub, edit) => h("div.card.tile", h("div.value", value), h("div.label", label),
      sub && h("div.muted", sub), edit && button(".link.tile-edit", "Edit", edit, { title: "Change the price per cup" }));
    const p = prices();
    fill($("#homeTiles"),
      tile(money(st.visits.length * p.cafeCup), "Estimated spent", `${plural(st.visits.length, "café cup")} × ${money(p.cafeCup)}`, editPrices),
      tile(thisWeek(st.pours), "Cups made this week", "Since Monday"),
      tile(thisWeek(st.visits), "Café visits this week", "Since Monday"),
      tile(money(st.pours.length * p.homeSaving), "Estimated saved", `${plural(st.pours.length, "cup")} made at home × ${money(p.homeSaving)}`, editPrices));

    const none = text => h("span.muted", text);
    const shopLink = s => [button(".link", s.place.name, () => openShop(s.place.id))];
    const allRated = [...st.visits, ...st.pours];
    const average = avg(allRated);
    const best = st.bestPour;
    fill($("#homeMore"),
      h("div.card", h("h3", "Cups per week"), h("p.muted", "The last 12 weeks."), weekChart(st.visits, st.pours)),
      h("div.card", h("h3", "Favourites"), h("dl.fav",
        h("dt", "Favourite drink"),
        h("dd", st.drink ? [st.drink.value, h("span.muted", ` · ${plural(st.drink.n, "pour")}`)] : none("Log a pour to see this")),
        h("dt", "Most visited café"),
        h("dd", st.mostVisited ? [shopLink(st.mostVisited), h("span.muted", ` · ${plural(st.mostVisited.visits.length, "visit")}`)] : none("Log a visit to see this")),
        h("dt", "Top-rated café"),
        h("dd", st.topRated ? [shopLink(st.topRated), " ", stars(Math.round(st.topRated.rating * 2) / 2)] : none("Rate a visit to see this")))),
      h("div.card", h("h3", "Ratings"), h("dl.fav",
        h("dt", "Average rating"),
        h("dd", average != null ? [stars(Math.round(average * 2) / 2), h("span.muted",
          ` ${average.toFixed(1)} from ${plural(allRated.filter(p => p.rating != null).length, "rated cup")}`)] : none("Nothing rated yet")),
        h("dt", "Best pour"),
        h("dd", best ? [button(".link", best.drink || "Pour", () => showTab("pours")), " ", stars(best.rating),
          h("div.muted", fmtDate(best.date, true))] : none("Rate a pour to see this")))),
      h("div.card", h("h3", "Coffee buddies"), st.buddies.length
        ? h("div.chips", st.buddies.map(b => h("span.chip", withIcon(b.name), h("span.muted", " · " + b.n))))
        : h("p.muted", "Add who a coffee was shared with, and they'll show up here.")));
    drawHomeDots(st);
  }

  // Places with something worth a dot on the home map: visits and beans bought there.
  function homePlaces(st = homeStats()) {
    const count = list => {
      const byPlace = new Map();
      for (const p of list) {
        const place = p.placeId && S.places.get(p.placeId);
        if (place && place.lat != null) byPlace.set(place, [...(byPlace.get(place) || []), p]);
      }
      return byPlace;
    };
    return { visits: count(st.visits), beans: count(st.beans) };
  }

  function drawHomeDots(st) {
    const map = mapOf.home;
    if (!map) return;
    const { visits, beans } = homePlaces(st);
    const dot = (kind, n, title, onclick) => button(".dot." + kind, null, onclick, { title, "aria-label": title, style: `--s:${dotSize(n)}px` });
    map.layer("visits", [...visits].map(([place, list]) => ({
      lat: place.lat, lng: place.lng, z: 1,
      el: dot("visit", list.length, `${place.name}: ${plural(list.length, "visit")}`, () => openShop(place.id)),
    })));
    map.layer("beans", [...beans].map(([place, list]) => ({
      lat: place.lat, lng: place.lng, z: 2,
      el: dot("bean", list.length, `${place.name}: ${plural(list.length, "bag")} of beans`, () => {
        if (list.length === 1) return openBean(list[0].id);
        S.bean = null;
        S.beanFrom = place.id;
        showTab("beans");
      }),
    })));
  }

  // ── Page furniture ──

  function renderTabs() {
    const counts = {
      shops: [...S.places.values()].filter(p => visitsAt(p.id).length).length,
      beans: postsOf("bean").length, pours: postsOf("pour").length,
      feed: postsOf("visit").length + postsOf("pour").length,
    };
    fill($("#tabs"), TABS.map(([id, label]) =>
      button("", [label, counts[id] != null && h("span.n", counts[id])], () => showTab(id), { role: "tab", "aria-selected": String(S.tab === id) })));
  }

  function renderPeople() {
    const people = allPeople();
    if (S.person && !people.some(p => p.name.toLowerCase() === S.person.toLowerCase())) S.person = "";
    const bar = $("#peopleBar");
    // The home page's statistics ignore the search and people filters, so they're hidden there.
    bar.hidden = !people.length || S.tab === "home";
    const chip = (label, name, n) => button(".chip" + (S.person.toLowerCase() === name.toLowerCase() ? ".on" : ""),
      [label, n != null && h("span.n", n)], () => { S.person = name; render(); });
    fill(bar, "With:", chip("Anyone", ""), people.map(p => chip(withIcon(p.name), p.name, p.n)),
      button(".chip.ghost", "Edit people", editEmojis, { title: "Pick each person's emoji or profile photo" }));
  }

  function renderBanners() {
    const examples = [...S.posts.values(), ...S.places.values()].filter(r => r.example).length;
    const mine = [...S.posts.values()].filter(p => !p.example).length;
    const overdue = mine >= 5 && !S.nudgeOff && (!S.lastBackup || Date.now() - new Date(S.lastBackup) > 30 * 864e5);
    fill($("#banners"),
      S.storageProblem && h("div.banner.problem", h("span", S.storageProblem)),
      maps.notice() && !S.noticeOff && h("div.banner", h("span", maps.notice()),
        button(".btn.ghost.small", "×", () => { S.noticeOff = true; renderBanners(); }, { "aria-label": "Dismiss" })),
      examples > 0 && h("div.banner",
        h("span", `${plural(examples, "example entry shows", "example entries show")} how the journal works. Edit them, or clear them out.`),
        button(".btn.small", "Remove examples", removeExamples)),
      overdue && h("div.banner",
        h("span", "The journal is saved only in this browser. Download a backup now and then so it can't be lost."),
        button(".btn.small", "Download backup", downloadBackup),
        button(".btn.ghost.small", "×", () => { S.nudgeOff = true; renderBanners(); }, { "aria-label": "Dismiss" })));
  }

  function render() {
    renderTabs();
    renderPeople();
    renderBanners();
    if (S.tab === "home") renderHome();
    else if (S.tab === "feed") renderFeed();
    else if (S.tab === "shops") renderShops();
    else if (S.tab === "beans") renderBeans();
    else renderPours();
  }

  function showTab(tab) {
    S.tab = tab;
    for (const [id] of TABS) $("#tab-" + id).hidden = id !== tab;
    $("#q").hidden = tab === "home";
    render();
    ensureMap(tab);
  }

  // ── Maps ──

  function pinPoints(tab) {
    if (tab === "home") {
      const { visits, beans } = homePlaces();
      return [...new Set([...visits.keys(), ...beans.keys()])];
    }
    if (tab === "shops") return shopRows().map(r => r.place).filter(p => p.lat != null);
    return [...new Set(postsOf("bean").map(b => S.places.get(b.placeId)))].filter(p => p && p.lat != null);
  }

  // Makes the tab's map the first time the tab is shown; a map can't size itself while hidden.
  async function ensureMap(tab) {
    if (!$(`#${tab}Map`)) return;
    if (!mapStarting[tab]) {
      mapStarting[tab] = maps.ready().then(kind => {
        const el = $(`#${tab}Map`);
        const map = kind === "none" ? null : maps.create(el, { lat: 20, lng: 0, zoom: 2 });
        if (!map) {
          fill(el, h("div.map-off", "The map couldn't start here (it needs an internet connection and a browser that can draw it). Everything else in the journal still works."));
          return;
        }
        mapOf[tab] = map;
        if (tab === "shops") {
          map.on("move", () => {
            if (S.nearbyOn && !S.moved) {
              S.moved = true;
              renderMapTools();
            }
          });
        }
        map.fit(pinPoints(tab), tab === "home" ? 13 : undefined);
        render();
      });
    }
    await mapStarting[tab];
    if (mapOf[tab]) mapOf[tab].resize();
  }

  function focusOn(tab, place) {
    const map = mapOf[tab];
    if (map && place && place.lat != null) map.setView(place.lat, place.lng, Math.max(map.view().zoom, 15));
  }

  // Google refused the key after its map was already on screen: rebuild every map with OpenStreetMap.
  maps.onSwitch(() => {
    for (const tab of Object.keys(mapOf)) {
      mapOf[tab].destroy();
      delete mapOf[tab];
    }
    for (const tab of Object.keys(mapStarting)) delete mapStarting[tab];
    if (openPicker) openPicker.rebuild();
    ensureMap(S.tab);
    renderBanners();
  });

  // ── Backup ──

  async function downloadBackup() {
    try {
      const blob = await store.exportBackup();
      const link = h("a", { href: URL.createObjectURL(blob), download: `coffee-journal-${nowLocal().slice(0, 10)}.zip` });
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(link.href), 60000);
      S.lastBackup = nowIso();
      await store.setMeta("lastBackup", S.lastBackup);
      renderBanners();
      toast("Backup downloaded. Keep it somewhere safe.");
    } catch (err) {
      toast("The backup couldn't be made: " + err.message);
    }
  }

  function openBackup() {
    const dlg = $("#editor");
    const file = h("input", {
      type: "file", accept: ".zip,application/zip", hidden: true, "aria-label": "Backup file",
      onchange: async () => {
        try {
          // Restoring into a journal that holds nothing but the starter examples: the restored journal replaces them.
          const mine = [...S.places.values(), ...S.posts.values()];
          const starters = mine.every(r => r.example) ? new Set(mine.map(r => r.id)) : new Set();
          const counts = await store.importBackup(file.files[0]);
          await load();
          if (counts.added) await commit(exampleOps(r => starters.has(r.id)));
          else render();
          toast(`Restored ${plural(counts.added, "new entry", "new entries")}, ${plural(counts.updated, "newer version")} and ${plural(counts.photos, "photo")}.`);
        } catch (err) {
          toast("That backup couldn't be restored: " + err.message);
        }
        file.value = "";
      },
    });
    const mapLine = {
      google: "The map is Google Maps.",
      osm: maps.notice() || "The map is OpenStreetMap. To use Google Maps, put a key in people/megan/config.js.",
      none: "The map couldn't load. It needs an internet connection.",
    }[maps.provider()] || "";
    fill(dlg,
      h("header", h("h2", "Backup"), button(".btn.ghost", "×", () => dlg.close(), { "aria-label": "Close" })),
      h("div.sheet-body",
        h("p", "Everything in this journal is saved inside this browser, on this computer. Nothing is uploaded."),
        h("p", "That means clearing the browser's site data, or opening the card in another browser or on another computer, leaves the journal behind. A backup is a zip file holding every entry and photo. Restoring one adds its entries to whatever is already here."),
        h("div.actions",
          button(".btn.primary", "Download backup", downloadBackup),
          button(".btn", "Restore from a backup…", () => file.click()), file),
        h("p.muted", S.lastBackup ? "Last backup: " + new Date(S.lastBackup).toLocaleString() : "No backup downloaded yet."),
        h("p.muted", `${plural(S.posts.size, "entry", "entries")} · ${plural(S.places.size, "place")}`),
        h("p.muted", mapLine)),
      h("footer", h("span.spacer"), button(".btn", "Close", () => dlg.close())));
    dlg.oninput = dlg.onchange = dlg.oncancel = null;
    dlg.onclose = () => {
      document.body.appendChild(toastEl);
      fill(dlg);
    };
    dlg.showModal();
  }

  // ── Start-up ──

  async function load() {
    const [places, posts, lastBackup, emoji, personPhoto, savedPrices] = await Promise.all([store.all("places"), store.all("posts"),
      store.getMeta("lastBackup"), store.getMeta("personEmoji"), store.getMeta("personPhoto"), store.getMeta("prices")]);
    S.places = new Map(places.map(p => [p.id, p]));
    S.posts = new Map(posts.map(p => [p.id, p]));
    S.lastBackup = lastBackup || null;
    S.emoji = emoji || {};
    S.personPhoto = personPhoto || {};
    S.prices = savedPrices || {};
  }

  // A few entries to show how the three tabs connect. Added once, to an empty journal.
  async function addExamples() {
    if (await store.getMeta("seeded")) return;
    await store.setMeta("seeded", true);
    if (S.places.size || S.posts.size) return;
    const stamp = nowIso();
    const common = { example: true, createdAt: stamp, updatedAt: stamp };
    const glitch = {
      ...common, id: uid(), name: "Glitch Coffee & Roasters", address: "Kanda-Nishikicho 3, Chiyoda, Tokyo, Japan",
      lat: 35.69378, lng: 139.7613, source: "osm", sourceId: "N5455368500", wishlist: true,
      wishNote: "Megan's pick: the Glitch beans, pinned to Tokyo.",
    };
    const beans = {
      ...common, id: uid(), type: "bean", name: "Glitch single-origin beans", roaster: "Glitch Coffee & Roasters",
      origin: "", process: "", roast: "Light", tastingNotes: [], bought: "shop", placeId: glitch.id, onlineShop: "",
      date: "", rating: null, people: [], photoIds: [],
      notes: "An example bag. Swap in the real details, or delete it.",
    };
    const pour = {
      ...common, id: uid(), type: "pour", beanId: beans.id, date: nowLocal(), drink: "Latte", doseG: 18, timeS: 28,
      grind: "Fine", machine: "", milk: { type: "Oat", amount: "some" }, additions: [{ name: "Honey", amount: "little" }],
      rating: null, people: [], photoIds: [], nextTime: "",
      notes: "An example pour, linked to the example beans so you can see how the diary works.",
    };
    const ops = [["put", "places", glitch], ["put", "posts", beans], ["put", "posts", pour]];
    await store.batch(ops);
    mirror(ops);
  }

  async function start() {
    $("#q").addEventListener("input", e => { S.q = e.target.value.trim(); render(); });
    $("#settingsBtn").addEventListener("click", openBackup);
    $("#cloud").addEventListener("click", () => { S.bean = null; S.beanFrom = "online"; renderBeans(); });
    try {
      await load();
      await addExamples();
    } catch (err) {
      console.error(err);
      S.storageProblem = "This browser isn't letting the journal save anything (private windows often block it), so new entries won't be kept.";
    }
    showTab("home");
  }

  start();
})();
