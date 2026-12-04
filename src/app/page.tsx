import { Suspense } from "react";
import { HomeChooser } from "./HomeChooser";

export default function Home() {
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col justify-center gap-6 px-4 py-10 text-lg text-zinc-950">
      <h1 className="text-4xl font-bold tracking-tight">Meeting Notes</h1>
      <p className="text-xl text-zinc-800">
        Press Record, talk, press Stop. You get a link to the summary, decisions and action items.
      </p>
      <Suspense>
        <HomeChooser />
      </Suspense>
    </main>
  );
}
