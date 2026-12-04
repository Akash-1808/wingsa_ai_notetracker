"use client";

import { useState } from "react";
import { speakerColor } from "@/lib/speaker-color";

// Speaker chips: one colour per speaker key, click to rename (applies to every line of that speaker).
export function SpeakerName({
  speakerKey,
  name,
  onRename,
}: {
  speakerKey: string;
  name: string;
  onRename?: (key: string, name: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const color = speakerColor(speakerKey);

  if (editing && onRename) {
    return (
      <input
        autoFocus
        aria-label={`Rename ${name}`}
        defaultValue={name}
        maxLength={60}
        className={`w-32 rounded-full border px-3 py-0.5 text-base font-semibold ${color}`}
        onBlur={(e) => {
          onRename(speakerKey, e.currentTarget.value);
          setEditing(false);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
          if (e.key === "Escape") setEditing(false);
        }}
      />
    );
  }
  return (
    <button
      type="button"
      data-testid="speaker-chip"
      title={onRename ? "Click to rename" : undefined}
      disabled={!onRename}
      onClick={() => setEditing(true)}
      className={`rounded-full border px-3 py-0.5 text-base font-semibold ${color} ${onRename ? "cursor-pointer hover:brightness-95" : "cursor-default"}`}
    >
      {name}
    </button>
  );
}
