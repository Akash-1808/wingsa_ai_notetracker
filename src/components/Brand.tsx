import Link from "next/link";
import { AudioLines } from "lucide-react";

export function Brand() {
  return (
    <Link href="/" className="brand" aria-label="Venxa home">
      <span className="brand-mark"><AudioLines size={17} strokeWidth={2.5} /></span>
      venxa<span className="sr-only"> AI NoteTracker</span>
    </Link>
  );
}
