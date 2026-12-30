/** A wing that points up from the origin to its tip, `length` away. */
export function wingPath(length: number, width: number) {
  const at = (share: number) => -length * share;
  return `M${-width} 4 C${-width * 1.5} ${at(0.3)} ${-width * 1.1} ${at(0.55)} 0 ${-length} C${width * 0.4} ${at(0.6)} ${width} ${at(0.3)} ${width} 4 Z`;
}

/** Ten past ten: the hands read as a bird in flight. */
export const BIRD = { hour: 305, minute: 60 };

export function Logo({ className }: { className?: string }) {
  return (
    <svg viewBox="-50 -50 100 100" className={className} aria-hidden="true">
      <circle r="46" fill="none" stroke="currentColor" strokeWidth="5" />
      <path d={wingPath(29, 6)} transform={`rotate(${BIRD.hour})`} fill="currentColor" />
      <path d={wingPath(38, 6)} transform={`rotate(${BIRD.minute})`} fill="currentColor" />
      <circle r="6.5" fill="currentColor" />
    </svg>
  );
}
