import 'fake-indexeddb/auto'
import { webcrypto } from 'node:crypto'
if (!globalThis.crypto?.subtle) Object.defineProperty(globalThis, 'crypto', { value: webcrypto })

class IO { observe() {} unobserve() {} disconnect() {} takeRecords() { return [] } }
;(globalThis as unknown as { IntersectionObserver: unknown }).IntersectionObserver ??= IO
