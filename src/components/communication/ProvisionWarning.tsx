import { Link } from 'react-router-dom'
import { Notice } from '@/components/ui'
import { useApp } from '@/app/AppProvider'

/** Say before it matters what an unprovisioned device can and cannot do. */
export function ProvisionWarning() {
  const { snapshot, user } = useApp()
  if (!snapshot || (snapshot.authorityPinned && !snapshot.selfRevoked)) return null
  const setup = <Link to="/settings" className="underline">Settings → Network security</Link>
  // a revoked device, or one holding a key without a certificate, gets nothing through
  if (snapshot.selfRevoked || snapshot.keyVersion || user?.role !== 'CITIZEN') {
    return <Notice tone="warn">This device is not provisioned, so other devices will refuse its messages. Anything you send is saved and will go out once it is set up in {setup}.</Notice>
  }
  return <Notice tone="warn">This phone is not set up yet. Your SOS can still reach the command center, marked <b>Unverified</b>, but this phone will not be told that it arrived. Voice notes and replies need setup in {setup}.</Notice>
}
