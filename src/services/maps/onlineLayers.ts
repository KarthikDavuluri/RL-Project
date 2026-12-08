/**
 * Optional online map tiles: the ONLY requests this app ever makes to the internet. No API key, no account.
 * Used only while the device is online; otherwise (or if tiles fail) the bundled offline map is shown.
 * Each provider has its own fair-use terms; check them before a large deployment.
 */
export type OnlineLayerId = 'street' | 'satellite' | 'dark'
export type MapLayerChoice = OnlineLayerId | 'offline'
export interface OnlineLayer { id: OnlineLayerId; label: string; url: string; attribution: string; maxZoom: number; subdomains?: string }

export const ONLINE_LAYERS: OnlineLayer[] = [
  { id: 'street', label: 'Street (online)', url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png', maxZoom: 19, attribution: '© OpenStreetMap contributors' },
  { id: 'satellite', label: 'Satellite (online)', url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', maxZoom: 19, attribution: 'Imagery © Esri, Maxar, Earthstar Geographics, GIS User Community' },
  { id: 'dark', label: 'Dark (online)', url: 'https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png', maxZoom: 20, subdomains: 'abcd', attribution: '© OpenStreetMap contributors © CARTO' },
]
export const onlineLayer = (id: string) => ONLINE_LAYERS.find((l) => l.id === id) ?? ONLINE_LAYERS[0]

/** What to actually draw, given what the user picked and what is possible right now. */
export function effectiveLayer(choice: MapLayerChoice, s: { allowed: boolean; online: boolean; failed: boolean }): MapLayerChoice {
  return s.allowed && s.online && !s.failed ? choice : 'offline'
}
/** "online" but unreachable: several errors with not one tile loaded. */
export const tilesLookDead = (loaded: number, errors: number) => loaded === 0 && errors >= 4
