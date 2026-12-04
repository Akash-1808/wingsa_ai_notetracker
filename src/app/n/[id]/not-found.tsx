import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = { title: "Notes not found", robots: { index: false, follow: false } };

export default function NotesNotFound() {
  return (
    <main className="mx-auto flex w-full max-w-xl flex-1 flex-col justify-center gap-4 px-4 py-10 text-lg text-zinc-950">
      <h1 className="text-3xl font-bold">These notes don&apos;t exist</h1>
      <p className="text-zinc-800">The link may be mistyped or incomplete. Ask whoever shared it to send it again.</p>
      <Link href="/" className="font-semibold underline">
        Record a meeting
      </Link>
    </main>
  );
}
