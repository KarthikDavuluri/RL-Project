# LoRa hardware integration

A browser/laptop has **no LoRa radio**. `LoRaTransport` drives an external **bridge** over Web Serial (USB) and never reports connected unless the device identifies itself.
## Hardware you need (not included)
ESP32 / RP2040 + SX1276/SX1262 module (868/915 MHz per your region's law), antenna, USB cable; firmware implementing the bridge protocol below. Optional relay nodes: the same board with a battery, running relay firmware that re-broadcasts RL frames/fragments it has not seen (dedup on frame content), decrementing nothing itself — TTL is handled inside the RL message by the phone/command nodes; a pure relay may also decode and apply `MeshRouter` rules.
## Serial protocol (115200 8N1, `\n` terminated)
```
host→dev  AT+INFO                          dev→host  +INFO:RescueLink-LoRa-Bridge,<fw>,<proto>
host→dev  AT+CFG=<hz>,<sf>,<bw>,<cr>,<dBm>,<sync>   dev→host  +OK | +ERR:<code>
host→dev  AT+TX=<hex ≤200 bytes>           dev→host  +TXDONE | +ERR:<code>
dev→host  +RX:<rssi>,<snr>,<hex>
```
Defaults: 868 MHz, SF9, 125 kHz, CR 4/5, 14 dBm, sync 0x12 (editable at Command → Network; all nodes must match). Packets above 200 B are fragmented (`RF` fragments) and reassembled.
## Status semantics
`UNSUPPORTED` (no Web Serial) → `DISCONNECTED` → `CONNECTING` → `CONNECTED + hardwareVerified` only after `AT+INFO` returns the exact identity and `AT+CFG` returns `+OK`. A silent or foreign port yields `ERROR` and `hardwareVerified:false`. `+ERR` on TX ⇒ `send()` returns `ok:false` and the message stays queued. RSSI/SNR come from `+RX`.
## Regulatory guard-rails (software)
Region presets (EU868, IN865, US915, AS923) restrict frequency band and TX power and, for EU868, enforce a 1 % sliding-window duty cycle using the Semtech time-on-air formula; over-budget sends are *deferred* (message stays queued, no retry penalty). These are conservative defaults, not legal advice — verify against your regulator's rules. Reconnection: an unplugged bridge is re-opened without the chooser (5 tries, back-off) and its identity re-verified.

## Honest limitations
No firmware or schematic is shipped; the driver was tested only against a scripted fake port. Acknowledged delivery over LoRa is at the RL message level (ACK messages), not radio-level. Only the modelled duty cycle is enforced; US dwell-time/hopping rules are not. Throughput is low (hundreds of bytes per second at best) — SOS messages are kept small on purpose.
