import { Network } from 'lucide-react'
import { TopologyView } from '@/components/communication/TopologyView'
import { Card, CardTitle } from '@/components/ui'
import { useApp } from '@/app/AppProvider'

/** Citizen view of the mesh: which nearby devices this phone has actually heard. Nothing here is simulated. */
export default function MeshPage() {
  const { snapshot } = useApp()
  const t = snapshot ? Object.entries(snapshot.transports) : []
  return (
    <div className="mx-auto max-w-5xl space-y-4">
      <div><h1 className="flex items-center gap-2 text-2xl font-semibold"><Network className="text-accent" size={24} />Mesh network</h1>
        <p className="mt-1 text-sm text-muted">Your SOS hops from device to device until it reaches the command center. These are the devices your phone can hear right now.</p></div>
      <TopologyView />
      <Card><CardTitle>Your radio links</CardTitle>
        <ul className="grid gap-2 text-sm sm:grid-cols-2">{t.length ? t.map(([k, v]) => <li key={k} className="flex items-center justify-between rounded-xl border border-line px-3 py-2"><span>{k}</span><span className={v?.state === 'CONNECTED' ? 'text-green-300' : 'text-muted'}>{v?.state?.toLowerCase() ?? 'unavailable'}</span></li>) : <li className="text-muted">No transports reported yet.</li>}</ul></Card>
    </div>)
}
