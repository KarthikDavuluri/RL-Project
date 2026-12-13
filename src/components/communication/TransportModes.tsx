/** What each way of moving messages really is. These labels are the product's honesty statement: keep them accurate. */
export const TRANSPORT_MODES: [string, string][] = [
  ['LAN HTTPS Relay (Live)', 'Devices on the same Wi-Fi or hotspot, through your relay computer.'],
  ['Air-Gapped QR Relay (Live)', 'Signed packets shown as QR codes and scanned by another camera.'],
  ['BLE / LoRa Adapters (Simulated / Protocol Adapter Only)', 'Protocol drivers exist; not validated with radio hardware.'],
  ['Satellite Modem Adapter (Protocol Adapter Only)', 'Iridium SBD driver for a gateway laptop; tested with a simulated modem, not real hardware.'],
  ['Disaster Simulator (Virtual Nodes)', 'Virtual devices for training. Nothing is transmitted.'],
]
export function TransportModes() {
  return (
    <ul aria-label="Transport modes" className="space-y-1.5 text-xs">{TRANSPORT_MODES.map(([name, what]) => <li key={name}><b className="text-fg">{name}</b><span className="block text-muted">{what}</span></li>)}</ul>)
}
