/** Only one inline video plays at a time (round notes and video files share this). */
let current: HTMLVideoElement | null = null;

export function takeVideo(v: HTMLVideoElement | null): void {
  if (current && current !== v) current.pause();
  current = v;
}

export function releaseVideo(v: HTMLVideoElement | null): void {
  if (current === v) current = null;
}

/** Starting voice playback stops the inline video (round notes and video files share `current`). */
export function pauseVideos(): void {
  current?.pause();
  if (current) current = null;
}
