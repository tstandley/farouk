// Maps and place lookup. Uses Google Maps when megan/config.js has a key, and otherwise (or when
// Google can't be used) a MapLibre map of OpenStreetMap data. The rest of the app only sees CJ.maps.
(function () {
  const CJ = (window.CJ = window.CJ || {});
  const config = window.MEGAN_CONFIG || {};
  // OpenFreeMap needs no key and, unlike openstreetmap.org's own tiles, doesn't refuse pages opened
  // from a file, which can't send a Referer header.
  const OSM_STYLE = "https://tiles.openfreemap.org/styles/liberty";
  const PHOTON = "https://photon.komoot.io";
  const REFUSED = "Google didn't accept the Maps key, so the map is using OpenStreetMap.";

  let provider = null; // "google" | "osm" | "none"
  let starting = null;
  let gm = null, GooglePin = null, googlePlaces = null, ml = null;
  let notice = "", googleRefused = false;
  const switchListeners = [];

  function loadScript(src) {
    return new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = src;
      script.onload = resolve;
      script.onerror = () => reject(new Error("Couldn't load " + src));
      document.head.appendChild(script);
    });
  }

  async function loadMapLibre() {
    if (!ml) {
      const css = document.createElement("link");
      css.rel = "stylesheet";
      css.href = "megan/vendor/maplibre-gl.css";
      document.head.appendChild(css);
      await loadScript("megan/vendor/maplibre-gl.js");
      ml = window.maplibregl;
    }
  }

  function loadGoogle(key) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("Google Maps took too long to load")), 12000);
      window.__cjGoogleReady = () => { clearTimeout(timer); resolve(); };
      // Google calls this when it rejects the key, which can be before start-up finishes or after a
      // map is already showing.
      window.gm_authFailure = () => {
        googleRefused = true;
        switchToOsm();
      };
      loadScript("https://maps.googleapis.com/maps/api/js?key=" + encodeURIComponent(key) +
        "&v=weekly&loading=async&libraries=places&callback=__cjGoogleReady").catch(err => { clearTimeout(timer); reject(err); });
    });
  }

  async function startGoogle() {
    await loadGoogle(config.googleMapsApiKey);
    gm = window.google.maps;
    await Promise.all([gm.importLibrary("maps"), gm.importLibrary("core")]);
    googlePlaces = await gm.importLibrary("places").catch(() => null);

    // An HTML marker, so both map providers show the same pins and no Google map ID is needed.
    GooglePin = class extends gm.OverlayView {
      constructor(marker) {
        super();
        this.marker = marker;
        this.anchor = document.createElement("div");
        this.anchor.className = "pin-anchor";
        this.anchor.style.zIndex = marker.z || 1;
        this.anchor.appendChild(marker.el);
        gm.OverlayView.preventMapHitsAndGesturesFrom(this.anchor);
      }
      onAdd() { this.getPanes().overlayMouseTarget.appendChild(this.anchor); }
      draw() {
        const point = this.getProjection().fromLatLngToDivPixel(new gm.LatLng(this.marker.lat, this.marker.lng));
        if (point) {
          this.anchor.style.left = point.x + "px";
          this.anchor.style.top = point.y + "px";
        }
      }
      onRemove() { this.anchor.remove(); }
    };
  }

  // Resolves with the provider in use. Safe to call many times.
  function ready() {
    if (!starting) {
      starting = (async () => {
        if (config.googleMapsApiKey) {
          try {
            await startGoogle();
            if (!googleRefused) return (provider = "google");
          } catch (err) {
            console.warn("Google Maps unavailable, using OpenStreetMap", err);
          }
          notice = googleRefused ? REFUSED : "Google Maps didn't load, so the map is using OpenStreetMap.";
        }
        try {
          await loadMapLibre();
          return (provider = "osm");
        } catch (err) {
          console.warn("No map available", err);
          return (provider = "none");
        }
      })();
    }
    return starting;
  }

  async function switchToOsm() {
    if (provider !== "google") return;
    notice = REFUSED;
    try {
      await loadMapLibre();
      provider = "osm";
    } catch (err) {
      provider = "none";
    }
    starting = Promise.resolve(provider);
    switchListeners.forEach(fn => fn());
  }

  const metres = (a, b) => {
    const rad = Math.PI / 180, dLat = (b.lat - a.lat) * rad, dLng = (b.lng - a.lng) * rad;
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
    return 2 * 6371000 * Math.asin(Math.sqrt(h));
  };

  // ── Map views. Both kinds expose: setView, fit, view, layer, on, resize, destroy ──
  // A marker is { lat, lng, el, z }: el is the pin's own element and handles its own clicks.

  function googleMap(el, { lat, lng, zoom }) {
    const map = new gm.Map(el, {
      center: { lat, lng }, zoom, mapTypeControl: false, streetViewControl: false, fullscreenControl: false,
      clickableIcons: false, gestureHandling: "greedy",
    });
    const layers = new Map();
    return {
      setView(lat, lng, zoom) {
        map.setCenter({ lat, lng });
        if (zoom) map.setZoom(zoom);
      },
      fit(points, maxZoom = 15) {
        if (!points.length) return;
        if (points.length === 1) return this.setView(points[0].lat, points[0].lng, maxZoom - 2);
        const bounds = new gm.LatLngBounds();
        points.forEach(p => bounds.extend({ lat: p.lat, lng: p.lng }));
        map.fitBounds(bounds, 60);
        gm.event.addListenerOnce(map, "idle", () => { if (map.getZoom() > maxZoom) map.setZoom(maxZoom); });
      },
      view() {
        const c = map.getCenter(), bounds = map.getBounds();
        const centre = { lat: c.lat(), lng: c.lng() };
        const corner = bounds && bounds.getNorthEast();
        return { ...centre, zoom: map.getZoom(), radius: corner ? metres(centre, { lat: corner.lat(), lng: corner.lng() }) : 2000 };
      },
      layer(name, markers) {
        (layers.get(name) || []).forEach(pin => pin.setMap(null));
        layers.set(name, markers.map(marker => {
          const pin = new GooglePin(marker);
          pin.setMap(map);
          return pin;
        }));
      },
      on(type, fn) {
        if (type === "click") {
          map.addListener("click", e => fn({ lat: e.latLng.lat(), lng: e.latLng.lng() }));
        } else {
          map.addListener("dragend", fn);
          map.addListener("zoom_changed", fn);
        }
      },
      resize() {},
      destroy() {
        layers.forEach(pins => pins.forEach(pin => pin.setMap(null)));
        gm.event.clearInstanceListeners(map);
        el.replaceChildren();
      },
    };
  }

  function mapLibreMap(el, { lat, lng, zoom }) {
    // MapLibre's zoom numbers run one lower than Google's for the same view; the app speaks Google's.
    const map = new ml.Map({ container: el, style: OSM_STYLE, center: [lng, lat], zoom: Math.max(0, zoom - 1) });
    map.addControl(new ml.NavigationControl({ showCompass: false }), "top-left");
    map.dragRotate.disable();
    map.touchZoomRotate.disableRotation();
    // Offline, the map library still starts but has nothing to draw: say so, until a map tile does arrive.
    let tiles = 0, note = null;
    map.on("sourcedata", e => {
      if (!e.tile) return;
      tiles++;
      if (note) note.remove();
      note = null;
    });
    map.on("error", () => {
      if (tiles || note) return;
      note = document.createElement("div");
      note.className = "map-note";
      note.textContent = "The map needs an internet connection. Everything else in the journal still works.";
      el.appendChild(note);
    });
    // The map style names a few icons its icon sheet doesn't have; give them a blank instead of a console warning each.
    map.on("styleimagemissing", e => {
      if (!map.hasImage(e.id)) map.addImage(e.id, { width: 1, height: 1, data: new Uint8Array(4) });
    });
    const layers = new Map();
    return {
      setView(lat, lng, zoom) { map.jumpTo({ center: [lng, lat], zoom: zoom ? zoom - 1 : map.getZoom() }); },
      fit(points, maxZoom = 15) {
        if (!points.length) return;
        if (points.length === 1) return this.setView(points[0].lat, points[0].lng, maxZoom - 2);
        const lats = points.map(p => p.lat), lngs = points.map(p => p.lng);
        map.fitBounds([[Math.min(...lngs), Math.min(...lats)], [Math.max(...lngs), Math.max(...lats)]],
          { padding: 60, maxZoom: maxZoom - 1, duration: 0 });
      },
      view() {
        const c = map.getCenter(), corner = map.getBounds().getNorthEast();
        return { lat: c.lat, lng: c.lng, zoom: map.getZoom() + 1, radius: metres(c, corner) };
      },
      layer(name, markers) {
        (layers.get(name) || []).forEach(marker => marker.remove());
        layers.set(name, markers.map(marker => {
          const anchor = document.createElement("div");
          anchor.className = "pin-anchor";
          anchor.style.zIndex = marker.z || 1;
          anchor.appendChild(marker.el);
          // A click on a pin is for the pin, not also for the map underneath it.
          anchor.addEventListener("click", e => e.stopPropagation());
          return new ml.Marker({ element: anchor }).setLngLat([marker.lng, marker.lat]).addTo(map);
        }));
      },
      on(type, fn) {
        if (type === "click") {
          map.on("click", e => fn({ lat: e.lngLat.lat, lng: e.lngLat.lng }));
        } else {
          map.on("dragend", fn);
          map.on("zoomend", fn);
        }
      },
      resize() { map.resize(); },
      destroy() { map.remove(); },
    };
  }

  // Returns null if the browser can't draw the map (MapLibre needs WebGL).
  function create(el, options) {
    try {
      return provider === "google" ? googleMap(el, options) : mapLibreMap(el, options);
    } catch (err) {
      console.warn("Couldn't draw the map", err);
      return null;
    }
  }

  // ── Place lookup. Results are { name, address, lat, lng, source, sourceId } ──

  async function getJson(url, options = {}) {
    const stop = new AbortController();
    const timer = setTimeout(() => stop.abort(), options.timeout || 12000);
    try {
      const response = await fetch(url, { ...options, signal: stop.signal });
      if (!response.ok) throw new Error("HTTP " + response.status);
      return await response.json();
    } finally {
      clearTimeout(timer);
    }
  }

  const fromGoogle = place => ({
    name: place.displayName || "", address: place.formattedAddress || "",
    lat: place.location.lat(), lng: place.location.lng(), source: "google", sourceId: place.id,
  });
  const GOOGLE_FIELDS = ["displayName", "formattedAddress", "location"];

  async function googleSearch(query, near) {
    const request = { textQuery: query, fields: GOOGLE_FIELDS, maxResultCount: 8 };
    if (near) request.locationBias = { center: { lat: near.lat, lng: near.lng }, radius: 20000 };
    const { places } = await googlePlaces.Place.searchByText(request);
    return places.filter(p => p.location).map(fromGoogle);
  }

  async function googleNearby(lat, lng, radius) {
    const { places } = await googlePlaces.Place.searchNearby({
      fields: GOOGLE_FIELDS, maxResultCount: 20,
      locationRestriction: { center: { lat, lng }, radius: Math.min(radius, 50000) },
      includedPrimaryTypes: ["cafe", "coffee_shop", "tea_house"],
    });
    return places.filter(p => p.location).map(fromGoogle);
  }

  const fromPhoton = feature => {
    const p = feature.properties;
    const street = [p.housenumber, p.street].filter(Boolean).join(" ");
    return {
      name: p.name, address: [street, p.district, p.city, p.state, p.country].filter(Boolean).join(", "),
      lat: feature.geometry.coordinates[1], lng: feature.geometry.coordinates[0],
      source: "osm", sourceId: p.osm_type + p.osm_id,
    };
  };
  const named = data => (data.features || []).filter(f => f.properties.name).map(fromPhoton);

  async function osmSearch(query, near) {
    let url = `${PHOTON}/api/?limit=8&lang=en&q=${encodeURIComponent(query)}`;
    if (near) url += `&lat=${near.lat}&lon=${near.lng}`;
    return named(await getJson(url));
  }

  async function osmNearby(lat, lng, radius) {
    const km = Math.max(0.05, radius / 1000).toFixed(2);
    return named(await getJson(`${PHOTON}/reverse?lat=${lat}&lon=${lng}&radius=${km}&limit=50&lang=en` +
      "&osm_tag=amenity:cafe&osm_tag=shop:coffee&osm_tag=shop:tea"));
  }

  // Uses Google for lookups when it's the chosen source, and OpenStreetMap if Google can't answer.
  async function lookup(viaGoogle, viaOsm) {
    if (provider === "google" && googlePlaces && config.placeSearch !== "osm") {
      try {
        return await viaGoogle();
      } catch (err) {
        console.warn("Google place lookup failed, trying OpenStreetMap", err);
      }
    }
    return viaOsm();
  }

  CJ.maps = {
    ready,
    create,
    metres,
    search: (query, near) => lookup(() => googleSearch(query, near), () => osmSearch(query, near)),
    nearby: (lat, lng, radius) => lookup(() => googleNearby(lat, lng, radius), () => osmNearby(lat, lng, radius)),
    provider: () => provider,
    notice: () => notice,
    onSwitch: fn => switchListeners.push(fn),
  };
})();
