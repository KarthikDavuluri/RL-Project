/** Pure CSS/SVG storm-cloud backdrop with electric-blue rim light (no image assets, fully offline). */
const L = [
  [-6, 38, 34], [4, 52, 30], [-8, 66, 36], [8, 74, 28], [-4, 86, 40], [10, 92, 26], [14, 62, 22], [2, 30, 24], [16, 84, 24], [-10, 50, 28],
] // [x%, y%, size vw]
export function CloudBackdrop() {
  const wall = (side: 'left' | 'right') => (
    <div className="absolute top-0 bottom-0 w-[46%]" style={{ [side]: 0, filter: 'url(#rl-cloud)' }} aria-hidden="true">
      {L.map(([x, y, s], i) => (
        <span key={i} className="absolute rounded-full" style={{
          [side]: `${x}%`, top: `${y}%`, width: `${s}vw`, height: `${s}vw`, background: 'radial-gradient(circle at 50% 30%, #1a1715 0%, #0e0b0a 70%)',
          boxShadow: `inset ${side === 'left' ? '' : '-'}10px -14px 28px -10px rgba(255,90,44,${0.7 + (i % 3) * 0.12}), inset 0 12px 20px -10px rgba(255,130,80,.75)`,
        }} />))}
    </div>)
  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden="true">
      <svg width="0" height="0" className="absolute"><defs>
        <filter id="rl-cloud" x="-20%" y="-20%" width="140%" height="140%"><feTurbulence type="fractalNoise" baseFrequency="0.012 0.018" numOctaves="4" seed="7" result="n" /><feDisplacementMap in="SourceGraphic" in2="n" scale="90" /></filter>
      </defs></svg>
      <div className="absolute inset-x-0 bottom-0 h-[70%]" style={{ background: 'radial-gradient(ellipse 45% 55% at 50% 100%, rgba(255,90,44,.8), rgba(255,90,44,.22) 45%, transparent 72%)' }} />
      {wall('left')}{wall('right')}
      <div className="absolute inset-0" style={{ background: 'radial-gradient(ellipse 60% 45% at 50% 38%, rgba(11,10,10,.92), transparent 70%), linear-gradient(to bottom, rgba(11,10,10,.55), transparent 28%)' }} />
      <div className="absolute inset-0 opacity-[.08]" style={{ backgroundImage: 'linear-gradient(rgba(255,255,255,.5) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,.5) 1px, transparent 1px)', backgroundSize: '4px 4px' }} />
    </div>)
}
