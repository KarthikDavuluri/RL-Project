/// <reference types="vite/client" />
/// <reference types="vite-plugin-pwa/client" />

/** Natural Earth country outlines (public domain) bundled for the offline basemap. */
declare module 'world-atlas/countries-50m.json' { const topology: unknown; export default topology }

/** Bundled OpenStreetMap extract (Hyderabad, ODbL): roads, water, parks, place names, hospitals. Generated at build time, never fetched at runtime. */
declare module '@/data/hyderabad-basemap.json' { const data: any; export default data } // eslint-disable-line @typescript-eslint/no-explicit-any
