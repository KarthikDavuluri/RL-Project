import { LayoutDashboard, AlertTriangle, Users, Map, Network, FileText, FlaskConical, Building2 } from 'lucide-react'
import { PortalLayout } from '@/layouts/PortalLayout'
import { SettingsPage } from '@/pages/settings/Settings'
export function CommandLayout({ settings }: { settings?: boolean }) {
  return <PortalLayout compact title="Command center" items={[
    { to: '/command', label: 'Dashboard', icon: <LayoutDashboard size={18} />, end: true }, { to: '/command/incidents', label: 'Incidents', icon: <AlertTriangle size={18} /> },
    { to: '/command/teams', label: 'Teams', icon: <Users size={18} /> }, { to: '/command/map', label: 'Live map', icon: <Map size={18} /> },
    { to: '/command/shelters', label: 'Shelters', icon: <Building2 size={18} /> },
    { to: '/command/network', label: 'Network', icon: <Network size={18} /> }, { to: '/command/reports', label: 'Reports', icon: <FileText size={18} /> },
    { to: '/command/simulation', label: 'Simulation', icon: <FlaskConical size={18} /> }]}>
    {settings ? <SettingsPage /> : undefined}</PortalLayout>
}
