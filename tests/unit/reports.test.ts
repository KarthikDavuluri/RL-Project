import { buildSummary, emergenciesToCsv } from '@/services/reports'
import type { Emergency } from '@/types'
const e = (o: Partial<Emergency>): Emergency => ({ id: 'E' + Math.random(), citizenId: 'c', name: 'N', category: 'FIRE', peopleAffected: 1, lat: 1, lng: 2, locationSource: 'GPS', locationCapturedAt: '', injuryLevel: 'NONE', injuryInfo: '', selfSeverity: 'LOW', computedSeverity: 'LOW', priorityRules: [], description: '', commPriority: 'NORMAL', status: 'QUEUED', originNodeId: 'n', verified: true, createdAt: '2026-01-01T00:00:00Z', updatedAt: '', isOutgoing: false, ...o })
describe('reports', () => {
  it('counts resolved/open correctly (audit: suspected UI discrepancy)', () => {
    const s = buildSummary([e({}), e({ status: 'RESOLVED', resolvedAt: '2026-01-01T00:30:00Z' }), e({ severityOverride: 'CRITICAL' })], [], [])
    expect(s).toMatchObject({ total: 3, resolved: 1, open: 2, avgResolveMin: 30 }); expect(s.bySeverity.CRITICAL).toBe(1)
  })
  it('CSV export neutralises formula injection and quotes fields', () => {
    const csv = emergenciesToCsv([e({ name: '=HYPERLINK("http://x")' })]); expect(csv).toContain(`"'=HYPERLINK(""http://x"")"`)
  })
})
