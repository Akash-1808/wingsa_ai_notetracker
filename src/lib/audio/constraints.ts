/**
 * Microphone: let the browser clean the signal. Echo cancellation matters when the tab is also being captured
 * and played through speakers (the mic would otherwise re-transcribe the tab). Headphones are still the best fix.
 */
export const MIC_CONSTRAINTS: MediaTrackConstraints = {
  echoCancellation: true,
  noiseSuppression: true,
  autoGainControl: true,
  channelCount: 1,
};

/**
 * Tab audio: leave the signal alone (it is already clean digital audio). `video: true` is required even though we
 * only want sound; the video track is stopped right after the picker closes. Chromium-only hints are ignored elsewhere.
 */
export function tabDisplayOptions(): DisplayMediaStreamOptions {
  const options: DisplayMediaStreamOptions & Record<string, unknown> = {
    video: true,
    audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    preferCurrentTab: false,
    selfBrowserSurface: "exclude",
    systemAudio: "exclude",
    suppressLocalAudioPlayback: false, // people in the room still hear the call
  };
  return options;
}
