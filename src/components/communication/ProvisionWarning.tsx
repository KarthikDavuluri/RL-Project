import { Link } from 'react-router-dom'
import { Notice } from '@/components/ui'
import { useApp } from '@/app/AppProvider'

/** Unsigned messages are refused by every other device, so say so before it matters. */
export function ProvisionWarning() {
  const { snapshot } = useApp()
  if (!snapshot || (snapshot.authorityPinned && !snapshot.selfRevoked)) return null
  return <Notice tone="warn">This device is not provisioned yet, so other devices will refuse its messages. Anything you send is saved and will go out once it is set up in <Link to="/settings" className="underline">Settings → Network security</Link>.</Notice>
}
