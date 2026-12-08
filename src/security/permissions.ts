import type { Role } from '@/types'
export type Permission =
  | 'sos.create' | 'sos.view.own' | 'emergency.view.all' | 'emergency.override' | 'emergency.close'
  | 'assignment.create' | 'assignment.respond' | 'assignment.update' | 'team.manage' | 'account.provision'
  | 'data.restore' | 'simulation.run' | 'network.manage' | 'maps.import' | 'data.backup' | 'report.view' | 'hazard.manage' | 'shelter.update'
const P: Record<Role, Permission[]> = {
  CITIZEN: ['sos.create', 'sos.view.own', 'maps.import', 'data.backup'],
  RESCUE_TEAM: ['shelter.update', 'assignment.respond', 'assignment.update', 'emergency.view.all', 'maps.import', 'data.backup'],
  COMMAND_CENTER: ['hazard.manage', 'shelter.update', 'emergency.view.all', 'emergency.override', 'emergency.close', 'assignment.create', 'team.manage', 'account.provision', 'simulation.run', 'network.manage', 'maps.import', 'data.backup', 'data.restore', 'report.view'],
}
export const can = (role: Role | undefined, p: Permission) => !!role && P[role].includes(p)
export const homeFor = (r: Role) => (r === 'CITIZEN' ? '/citizen' : r === 'RESCUE_TEAM' ? '/rescue' : '/command')
