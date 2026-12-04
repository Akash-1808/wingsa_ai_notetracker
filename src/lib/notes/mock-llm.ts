import type { TranscriptLine } from "@/types/shared";
import { formatClock } from "./prompt";
import type { NotesLlm } from "./llm";
import type { LlmNotes } from "./schema";

// Deterministic stand-in for the LLM: keyword rules, no network. Good enough to build and test everything
// downstream (storage, the notes page, the e2e tests) without a key.

const DECISION = /\b(decided|agreed|let's go with|let us go with|we'll go with|we will go with)\b/i;
const ACTION = /\b(I'll|I will|can you|action item|todo|will send|will update)\b/i;
const DUE =
  /\bby (monday|tuesday|wednesday|thursday|friday|saturday|sunday|tomorrow|end of (?:the )?(?:day|week))\b/i;

function titleCase(s: string): string {
  return s.replace(/\b[a-z]/g, (c) => c.toUpperCase());
}

export class MockNotesLlm implements NotesLlm {
  async generate(lines: readonly TranscriptLine[]): Promise<LlmNotes> {
    const decisions: LlmNotes["decisions"] = [];
    const actionItems: LlmNotes["actionItems"] = [];

    lines.forEach((l, i) => {
      const n = i + 1;
      const text = l.text.trim();
      if (DECISION.test(text)) decisions.push({ text, line: n });
      if (ACTION.test(text)) {
        const due = DUE.exec(text);
        actionItems.push({ task: text, owner: l.speaker, due: due ? `by ${titleCase(due[1])}` : null, line: n });
      }
    });

    const speakers = [...new Set(lines.map((l) => l.speaker))];
    const last = lines.at(-1);
    const summary =
      `A ${formatClock(last?.endMs ?? 0)} meeting between ${speakers.join(" and ") || "the participants"}, ` +
      `${lines.length} lines of conversation. It opened with "${lines[0]?.text.slice(0, 80) ?? ""}". ` +
      `${decisions.length} decision${decisions.length === 1 ? "" : "s"} and ` +
      `${actionItems.length} action item${actionItems.length === 1 ? "" : "s"} were picked out automatically (mock notes).`;

    return { summary, decisions, actionItems };
  }
}
