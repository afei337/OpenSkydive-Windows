// Contact sheet of a take (one frame per second, tiled), for checking every take for private
// content by eye. Frames are decoded by VideoToolbox; the sheet is a PNG, not a video.
import { run } from "./sh.js";

export async function contactSheet(video, png, { every = 1, cols = 10, width = 240 } = {}) {
  const dur = Number(await run("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", video]).catch(() => 0)) || 1;
  const rows = Math.max(1, Math.ceil(dur / every / cols));
  await run("ffmpeg", ["-v", "error", "-hwaccel", "videotoolbox", "-i", video,
    "-vf", `fps=1/${every},scale=${width}:-2,tile=${cols}x${rows}:padding=4:color=gray`, "-frames:v", "1", "-update", "1", "-y", png], { timeout: 300000 });
  return png;
}
