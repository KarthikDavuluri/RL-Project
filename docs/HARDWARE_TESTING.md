# Hardware testing

**Status: no physical Bluetooth or LoRa hardware has been available to or used by the author of this code. Every statement of hardware support below is a *requirement or test procedure*, not a result.** Automated tests use mocks of the Web Bluetooth / Web Serial APIs and a scripted bridge. They validate the software's behaviour against the documented protocol; they cannot validate radio behaviour, firmware, range, or browser quirks.

## What you need
- Chromium-based browser (Chrome/Edge ≥ 89 desktop, Chrome Android), served over https or `http://localhost`. Firefox and Safari do **not** implement Web Bluetooth/Web Serial; iOS browsers cannot use either.
- **BLE bridge:** an ESP32/nRF52-class board running firmware that exposes the Nordic UART Service (UUIDs in BLUETOOTH_INTEGRATION.md) and relays complete RescueLink frames to/from its radio.
- **LoRa bridge:** ESP32/RP2040 + SX1276/SX1262 board, USB serial 115200 8N1, firmware implementing `AT+INFO`/`AT+CFG`/`AT+TX`/`+RX` (LORA_HARDWARE_INTEGRATION.md). At least two bridges (or one + a relay) to test anything beyond the serial link.
- A legal frequency/power setting for your region and a proper antenna (never transmit without one).

## Procedure (record results in the table)
1. Command → Network. Confirm both adapters show *Disconnected* (never *Connected*) with nothing attached.
2. **BLE:** Connect → chooser lists only bridges advertising the UART service → select. Expect `CONNECTED · Hardware verified`. Unplug/power-cycle the bridge: expect `CONNECTING` then automatic reconnect (up to 6 tries, 1 s…30 s) or `DISCONNECTED`.
3. **BLE framing:** send an SOS with a 1 000-character description; confirm the bridge receives one complete frame (CRC valid) and that bridge→phone notifications arrive intact (≥ 20-byte chunks).
4. **LoRa:** Connect → select port → expect `AT+INFO` identity check, `AT+CFG` accepted, `CONNECTED · Hardware verified`. A non-bridge serial device must give `ERROR`.
5. Set the correct **Region**; confirm an out-of-band frequency/over-limit power is refused before any AT command; watch the duty-cycle bar while sending bursts (deferred sends must stay queued).
6. **Two-node test:** node A (citizen) sends SOS → node B (command). Expect status `TRANSMITTING` only on A, `RECEIVED_BY_COMMAND` only after B's ACK. Pull B's antenna: A must keep the SOS queued and retry; reconnect and it must complete.
7. **Relay test:** A — R — B with A and B out of direct range. Verify B's stored message route `[A, R]`, TTL 4 at B, and A's `RELAYED` status.
8. Record RSSI/SNR shown in the node table and the actual range.

| Date | Hardware / firmware | Browser/OS | Test (step) | Result | Notes |
|---|---|---|---|---|---|
| — | — | — | *no hardware tests performed yet* | — | — |

## Bridge conformance checklist (firmware authors)
Responds to `AT+INFO` within 3 s with exactly `+INFO:RescueLink-LoRa-Bridge,<fw>,<proto>` · accepts `AT+CFG` and answers `+OK`/`+ERR:<code>` · `AT+TX` answers `+TXDONE` only after the packet left the radio · emits `+RX:<rssi>,<snr>,<hex>` per received packet (fragments are reassembled by the host) · BLE bridge forwards frames verbatim and notifies whole/partial frames in order · never invents ACKs.
