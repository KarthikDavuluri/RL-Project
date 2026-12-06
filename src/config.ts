/**
 * Login pages are switched OFF for now (project owner's request). Each portal opens directly with a local profile.
 * To turn the login pages back on: set this to `true` (or build with VITE_LOGIN=true).
 */
export const LOGIN_ENABLED: boolean = false || import.meta.env.VITE_LOGIN === 'true'

/**
 * Online map. With a Google Maps JavaScript API key (VITE_GOOGLE_MAPS_API_KEY in .env.local, never committed) the app shows
 * Google Maps while the device is online and the built-in Leaflet map otherwise. Without a key nothing ever contacts Google.
 */
export const GOOGLE_MAPS_KEY: string = import.meta.env.VITE_GOOGLE_MAPS_API_KEY ?? ''

/**
 * Free whole-world street map (OpenStreetMap tiles, no key) used on the Leaflet map while online. Offline, the built-in map is used.
 * Build with VITE_ONLINE_MAP=false for a deployment that must never contact an outside server.
 */
export const ONLINE_TILES: boolean = import.meta.env.VITE_ONLINE_MAP !== 'false'
