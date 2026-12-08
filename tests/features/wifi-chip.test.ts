import { wifiChip } from '@/components/communication/OfflineStatusBar'

const s = (state: string, detail: string, hardwareVerified = false) => wifiChip({ state, detail, hardwareVerified } as never)

describe('Wi-Fi link status chip', () => {
  it('shows a broken link instead of hiding it', () => {
    expect(s('DISCONNECTED', 'Pairing needed: the relay code changed')).toEqual({ v: 'pairing needed', t: 'bad' })
    expect(s('DISCONNECTED', 'No relay reachable, retrying…')?.v).toBe('reconnecting')
    expect(s('CONNECTING', 'Wi-Fi relay lost, retrying…')?.v).toBe('reconnecting')
  })
  it('reports a working link and stays hidden where there is no relay', () => {
    expect(s('CONNECTED', 'x', true)?.v).toBe('device in reach')
    expect(s('CONNECTED', 'x')?.v).toBe('waiting for a device')
    expect(s('DISCONNECTED', 'No Wi-Fi relay found')).toBeNull()
    expect(s('DISCONNECTED', 'Wi-Fi link off')).toBeNull()
  })
})
