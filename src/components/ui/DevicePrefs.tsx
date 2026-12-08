import { useState } from 'react'
import { Button, Card, CardTitle, Field, Select } from '@/components/ui'
import { LANGUAGES, setPrefs, usePrefs, type Lang } from '@/app/prefs'
import { useT } from '@/i18n'
import { notificationState, requestAlertPermission, raiseAlert } from '@/services/alerts'

/** Language, blackout mode and on-device alerts. */
export function DevicePrefs() {
  const prefs = usePrefs(); const t = useT()
  const [perm, setPerm] = useState(notificationState)
  return (
    <Card><CardTitle>Language, power and alerts</CardTitle>
      <div className="flex flex-wrap items-end gap-4">
        <Field label={t('Language')}><Select value={prefs.lang} onChange={(e) => void setPrefs({ lang: e.target.value as Lang })} aria-label="Language">{LANGUAGES.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</Select></Field>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={prefs.blackout} onChange={(e) => void setPrefs({ blackout: e.target.checked })} />{t('Blackout / low-battery mode')}</label>
      </div>
      <p className="mt-2 text-xs text-muted">Blackout mode stops animations, dims the screen and checks for messages less often. Telugu and Hindi cover the main Citizen and Rescue screens and the survival guide.</p>
      <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
        {perm === 'granted' ? <><span className="text-muted">Alerts are on: vibration and notifications.</span><Button size="sm" variant="ghost" onClick={() => void raiseAlert('assignment', 'RescueLink test alert', 'This is how a new assignment will arrive.')}>Test alert</Button></>
          : perm === 'unsupported' ? <span className="text-muted">This browser has no notifications; alerts show inside the app{typeof navigator.vibrate === 'function' ? ' and vibrate' : ''}.</span>
          : <><Button size="sm" variant="secondary" onClick={async () => setPerm(await requestAlertPermission())}>Turn on alerts</Button><span className="text-muted">{perm === 'denied' ? 'Blocked in the browser settings.' : 'For new SOS, assignments and hazards.'}</span></>}
      </div>
    </Card>)
}
export function BlackoutToggle() {
  const { blackout } = usePrefs(); const t = useT()
  return <button type="button" aria-pressed={blackout} onClick={() => void setPrefs({ blackout: !blackout })} title={t('Blackout / low-battery mode')} aria-label="Blackout mode" className={`rounded-full border px-3 py-1.5 text-sm ${blackout ? 'border-accent bg-accent/20 text-accent' : 'border-line bg-white/5 text-muted'}`}>◐</button>
}
