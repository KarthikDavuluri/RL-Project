import { Home, Siren, ListChecks, Map, Building2, BookOpen, Network } from 'lucide-react'
import { PortalLayout } from '@/layouts/PortalLayout'
import { SettingsPage } from '@/pages/settings/Settings'
export function CitizenLayout({ settings }: { settings?: boolean }) {
  return <PortalLayout title="Citizen" items={[
    { to: '/citizen', label: 'Home', icon: <Home size={18} />, end: true }, { to: '/citizen/sos', label: 'SOS', icon: <Siren size={18} /> },
    { to: '/citizen/my-alerts', label: 'My alerts', icon: <ListChecks size={18} /> }, { to: '/citizen/map', label: 'Map', icon: <Map size={18} /> },
    { to: '/citizen/mesh', label: 'Mesh', icon: <Network size={18} /> }, { to: '/citizen/shelters', label: 'Shelters', icon: <Building2 size={18} /> }, { to: '/citizen/survival-guide', label: 'Survival guide', icon: <BookOpen size={18} /> }]}>
    {settings ? <SettingsPage /> : undefined}</PortalLayout>
}
