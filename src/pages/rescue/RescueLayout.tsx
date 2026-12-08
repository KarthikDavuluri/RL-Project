import { Home, Inbox, ClipboardList, Map, Users, Building2 } from 'lucide-react'
import { PortalLayout } from '@/layouts/PortalLayout'
import { SettingsPage } from '@/pages/settings/Settings'
export function RescueLayout({ settings }: { settings?: boolean }) {
  return <PortalLayout title="Rescue team" items={[
    { to: '/rescue', label: 'Dashboard', icon: <Home size={18} />, end: true }, { to: '/rescue/requests', label: 'Requests', icon: <Inbox size={18} /> },
    { to: '/rescue/assignments', label: 'Assignments', icon: <ClipboardList size={18} /> }, { to: '/rescue/map', label: 'Map', icon: <Map size={18} /> }, { to: '/rescue/shelters', label: 'Shelters', icon: <Building2 size={18} /> }, { to: '/rescue/team', label: 'Team', icon: <Users size={18} /> }]}>
    {settings ? <SettingsPage /> : undefined}</PortalLayout>
}
