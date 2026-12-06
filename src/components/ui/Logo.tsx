export function Logo({ size = 28 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
      <g fill="#ff5a2c"><circle cx="32" cy="19" r="12" /><circle cx="19" cy="40" r="12" /><circle cx="45" cy="40" r="12" /></g>
      <circle cx="32" cy="33" r="6" fill="#0b0a0a" />
    </svg>)
}
