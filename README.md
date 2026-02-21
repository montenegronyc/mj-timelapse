# mj-timelapse

Download your Midjourney images by date. Runs entirely in your browser console — no install, no dependencies, no API keys.

## Why

Midjourney doesn't offer a bulk download feature. Their CDN blocks external download tools. This script runs inside your authenticated browser session, so it can download your images directly to a folder on your computer.

## Requirements

- **Chrome**, **Edge**, or **Brave** (needs the [File System Access API](https://developer.mozilla.org/en-US/docs/Web/API/File_System_Access_API))
- An active **Midjourney account** (logged in)

## Usage

1. Open [`mj-timelapse.js`](mj-timelapse.js) and edit the dates at the top:
   ```js
   const CONFIG = {
     dates: ['Mar 15, 2024', 'Mar 18, 2024'],
     // ...
   };
   ```

2. Navigate to **https://www.midjourney.com/archive**

3. Open the browser console:
   - **Mac**: `Cmd + Option + J`
   - **Windows/Linux**: `Ctrl + Shift + J`

4. Copy the entire contents of `mj-timelapse.js` and paste it into the console. Press Enter.

5. The script scrolls through your gallery to find images from your target dates. Progress is logged to the console.

6. When scrolling completes, a blue **"Save N images"** button appears. Click it and choose a folder.

7. Images download to your chosen folder. Done.

## Configuration

Edit the `CONFIG` object at the top of the script:

| Option | Default | Description |
|--------|---------|-------------|
| `dates` | `[]` | Target dates, format `"Mon DD, YYYY"` (e.g. `'Mar 15, 2024'`) |
| `upscaledOnly` | `true` | Only download upscaled images, skip initial grid outputs |
| `fullQuality` | `true` | Original resolution (~2-5 MB each). Set `false` for compressed (~50 KB) |
| `skipVideos` | `true` | Skip video generations |
| `concurrency` | `3` | Parallel downloads. Keep low to avoid rate limiting |
| `retryAttempts` | `2` | Retry failed downloads |
| `scrollIncrement` | `2000` | Pixels per scroll step |
| `scrollDelay` | `150` | Milliseconds between scroll steps |
| `maxScrollIterations` | `500` | Max scroll steps. Increase for very old dates |

### Date format

Dates must match the format shown on the Midjourney archive page: `Mon DD, YYYY`

Examples: `'Jan 1, 2025'`, `'Dec 25, 2023'`, `'Mar 15, 2024'`

### Upscale filtering

When `upscaledOnly` is `true`, the script detects grid outputs (where Midjourney generates 4 images at once) and skips them. It keeps only the images you individually upscaled or that were generated as standalone outputs. This typically cuts the download count significantly while keeping only your best work.

Set to `false` to download everything.

## Making a timelapse video

After downloading, you can stitch images into an MP4 with [ffmpeg](https://ffmpeg.org/):

```bash
cd /path/to/your/downloaded/images

ffmpeg -framerate 4 -pattern_type glob -i '*.jpeg' \
  -vf "scale=1024:1024:force_original_aspect_ratio=decrease,pad=1024:1024:(ow-iw)/2:(oh-ih)/2:black" \
  -c:v libx264 -pix_fmt yuv420p -crf 18 timelapse.mp4
```

Adjust `-framerate` to control speed (e.g. `8` for faster, `2` for slower).

## How it works

1. **Scroll** — The archive page uses virtual scrolling (only renders visible images). The script programmatically scrolls through the full gallery.
2. **Extract** — On each scroll step, it reads date headers and image links from the DOM, building a list of images that match your target dates.
3. **Filter** — Optionally removes grid quadrants by detecting UUIDs that appear with multiple indices (0-3).
4. **Download** — Fetches full-quality images using the browser's `fetch()` API, which carries your authenticated session cookies.
5. **Save** — Writes files to disk using the File System Access API. A `manifest.json` with metadata is also saved.

## Limitations

- Only works in Chromium browsers (Chrome, Edge, Brave). Firefox and Safari don't support the File System Access API.
- Cannot be run as a bookmarklet (Midjourney's CSP blocks inline scripts from bookmarklets).
- Large galleries may take several minutes to scroll through. Increase `maxScrollIterations` if needed.
- If Midjourney significantly changes their page structure, the DOM selectors may need updating.

## License

MIT
