import { notFound } from "next/navigation";
import AudioProbe from "./AudioProbe";

// Developer-only page for checking the capture pipeline by hand (plan M2). Does not exist in production builds.
export default function AudioProbePage() {
  if (process.env.NODE_ENV === "production") notFound();
  return <AudioProbe />;
}
