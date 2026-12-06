import { prioritize } from '@/services/prioritization'
const base = { category: 'OTHER', peopleAffected: 1, injuryLevel: 'NONE', selfSeverity: 'LOW' } as const
describe('rule-based prioritisation', () => {
  it('trapped person is CRITICAL', () => expect(prioritize({ ...base, category: 'TRAPPED_PERSON' }).severity).toBe('CRITICAL'))
  it('building collapse with victims is CRITICAL', () => expect(prioritize({ ...base, category: 'BUILDING_COLLAPSE' }).severity).toBe('CRITICAL'))
  it('life-threatening injury keyword is CRITICAL even if citizen says LOW', () => expect(prioritize({ ...base, injuryInfo: 'he is not breathing' }).severity).toBe('CRITICAL'))
  it('multiple injured people is HIGH', () => expect(prioritize({ ...base, peopleAffected: 4, injuryLevel: 'MINOR' }).severity).toBe('HIGH'))
  it('fire with people is HIGH', () => expect(prioritize({ ...base, category: 'FIRE' }).severity).toBe('HIGH'))
  it('food and water shortage is MEDIUM', () => expect(prioritize({ ...base, category: 'FOOD_WATER' }).severity).toBe('MEDIUM'))
  it('general assistance is LOW', () => expect(prioritize(base).severity).toBe('LOW'))
  it('never lowers the citizen estimate', () => expect(prioritize({ ...base, selfSeverity: 'HIGH' }).severity).toBe('HIGH'))
  it('is deterministic', () => expect(prioritize({ ...base, category: 'FLOOD', selfSeverity: 'HIGH' })).toEqual(prioritize({ ...base, category: 'FLOOD', selfSeverity: 'HIGH' })))
})
