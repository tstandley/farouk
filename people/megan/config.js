// Settings for the coffee journal (people/megan.html).
window.MEGAN_CONFIG = {
  // Google Maps key. Leave it empty and the journal uses the free OpenStreetMap map instead.
  // The key needs "Maps JavaScript API" and "Places API (New)" allowed. See README.md.
  googleMapsApiKey: "",

  // Where place search and "nearby cafes" come from once a Google key is set: "google" or "osm".
  // Google finds more cafes. Its terms let an app keep a place ID forever but coordinates from
  // Places for only 30 days, and the journal keeps them for good so a closed shop stays on the map.
  // Set "osm" to keep the Google map but take place data from OpenStreetMap, which has no such limit.
  placeSearch: "google",

  // Dollar estimates on the home page. Spent = café visits × cafeCupPrice; saved = cups made at home × homeCupSaving.
  // These are the defaults: the "Edit" link on either home-page tile changes them in the app, and that wins.
  cafeCupPrice: 7,
  homeCupSaving: 4,
};
