import Link from "next/link";

export function Brand() {
  return (
    <Link href="/" className="brand" aria-label="Venxa home">
      <span className="brand-mark"><i aria-hidden="true" className="ph ph-waveform text-[17px]" /></span>
      venxa<span className="sr-only"> AI NoteTracker</span>
    </Link>
  );
}
