# Farouk's Birthday Card 🎂

Open `index.html` in a browser. The home page starts with a cake that needs its 27 candles: click it and catch them as they fall (each one plays a note of "Happy Birthday"). Afterwards the score stays up until the player chooses to play again or continue; then the balloons are let go. Each gift is a balloon (someone with three projects has three); popping one opens that gift and gives its person a tab from then on.

## Adding your tab

1. Copy `people/_template.html` to `people/<your-name>.html` and build whatever you want in it.
2. Add a line to the `PEOPLE` list near the bottom of `index.html`:
   ```js
   { name: "Your Name", file: "your-name.html" },
   ```

That's all: the home page (`people/home.html`) floats a balloon for everyone in the list, and popping yours opens your page.

The finished cake and the popped balloons are remembered in the browser (`localStorage`), so they stay after a reload. The small **Reset** button in the bottom right corner clears both, for testing.

### More than one project

Give each project its own file in `people/` and list them under `projects` instead of `file`:

```js
{ name: "Your Name", projects: [
  { title: "Birthday Poem", file: "your-name-poem.html" },
  { title: "Mini Game",     file: "your-name-game.html" },
] },
```

Each project gets its own balloon, labelled "gift 1 of 2" and so on. Your tab appears when the first one is popped, and each project joins it as its balloon is popped: the tab shows a count, and a row of project buttons appears under the tabs while your tab is open. People with a single project don't get that row. A project can be linked directly as `index.html#Your%20Name/Mini%20Game`.

### React components (.tsx / .jsx)

If your creation is a React component with a default export (Tailwind and lucide-react icons work), put it in `people/` and wrap it into a page:

```
python3 tools/embed_react.py people/fractal_explorer.tsx people/ivan.html "Ivan's Fractal Explorer"
```

Re-run that after any change to the `.tsx`. The generated page loads React, Tailwind and Babel from CDNs, so it needs internet.

Each page loads in its own iframe, so one person's CSS or JavaScript can't break anyone else's tab.

## Megan's tab: the coffee journal

`people/megan.html` is a journal with three sections (coffee shops, beans, pours). Its scripts, settings and bundled libraries are in `people/megan/`.

- **Where entries are kept.** In the browser's own storage (IndexedDB), on the computer that opens the card. Nothing is uploaded. The journal's **Backup** button downloads everything as a zip and restores one; that is the only copy outside the browser, so use it before changing browser or computer. All saving goes through `people/megan/store.js`, which is the one file to replace if the journal ever gets a synced backend.
- **Browsers.** Tested in Chrome and Firefox with the card opened as a local file. Not tested in Safari.
- **Photos.** JPEG and iPhone HEIC. The date and GPS position are read from the photo and can be overridden in the form.
- **Map.** With no key it uses OpenStreetMap data (OpenFreeMap tiles, Photon search), which needs internet but no account.

### Using Google Maps instead

Put a key in `people/megan/config.js` (`googleMapsApiKey`). Two ways to get one:

1. **Maps Demo Key, no card needed.** Sign in with a personal Gmail account (Workspace accounts aren't eligible) at <https://console.cloud.google.com/google/maps-hosted/tos>, accept the terms, and copy the key. It covers the map and place search, has a daily limit, and pauses instead of charging. Google describes it as for prototyping rather than production.
2. **Standard key.** In the [Google Cloud console](https://console.cloud.google.com/google/maps-apis/overview), create a project with billing enabled, enable **Maps JavaScript API** and **Places API (New)**, then create an API key under *Keys & Credentials* and restrict it to those two APIs.

Things to know:

- The key travels inside the card's files, and a key can't be locked to a page opened as a local file (Google's website restriction needs an `https://` address). Limit it to the two APIs above, and for a standard key set daily quota caps. A Demo Key has no billing attached.
- If the map turns dark and says "For development purposes only", Google loaded but isn't honouring the key (billing or an API isn't enabled). Empty `googleMapsApiKey` to go back to the OpenStreetMap map.
- If Google rejects the key outright, the journal switches to the OpenStreetMap map by itself and says so.
- `placeSearch` in the same file chooses where place names and coordinates come from. Google's terms allow keeping a place ID indefinitely but coordinates from Places for only 30 days, while the journal keeps them for good so that a closed shop stays on the map. Set it to `"osm"` to keep the Google map but take place data from OpenStreetMap.
