/**
 * mj-timelapse — Download your Midjourney images by date
 *
 * Runs in your browser console on midjourney.com/archive.
 * Scrolls through your gallery, finds images for the dates you specify,
 * downloads them at full quality, and saves them to a folder on your computer.
 *
 * Usage:
 *   1. Edit CONFIG.dates below with the dates you want
 *   2. Navigate to https://www.midjourney.com/archive
 *   3. Open browser console (Cmd+Option+J on Mac, Ctrl+Shift+J on Windows)
 *   4. Paste this entire script and press Enter
 *   5. Wait for scrolling to finish, then click the save button
 *
 * Requires: Chrome, Edge, or Brave (File System Access API)
 */

(async function mjTimelapse() {
  // ============================================================
  // CONFIG — Edit these before running
  // ============================================================
  const CONFIG = {
    // Target dates to download (format: "Mon DD, YYYY")
    dates: ['Mar 15, 2024', 'Mar 18, 2024'],

    // Only download upscaled images (skip initial grid outputs)
    upscaledOnly: true,

    // true = original quality (~2-5 MB each), false = compressed (~50 KB)
    fullQuality: true,

    // Skip video generations (only download still images)
    skipVideos: true,

    // Max parallel downloads (keep low to avoid rate limiting)
    concurrency: 3,

    // Retry failed downloads this many times
    retryAttempts: 2,

    // Scroll settings (increase maxScrollIterations for very old dates)
    scrollIncrement: 2000,
    scrollDelay: 150,
    maxScrollIterations: 500,
  };

  // ============================================================
  // Utilities
  // ============================================================

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  function createSemaphore(limit) {
    let active = 0;
    const queue = [];
    return {
      async acquire() {
        if (active >= limit)
          await new Promise((r) => queue.push(r));
        active++;
      },
      release() {
        active--;
        if (queue.length > 0) queue.shift()();
      },
    };
  }

  const MONTHS = {
    January: 'Jan', February: 'Feb', March: 'Mar', April: 'Apr',
    May: 'May', June: 'Jun', July: 'Jul', August: 'Aug',
    September: 'Sep', October: 'Oct', November: 'Nov', December: 'Dec',
    Jan: 'Jan', Feb: 'Feb', Mar: 'Mar', Apr: 'Apr',
    Jun: 'Jun', Jul: 'Jul', Aug: 'Aug',
    Sep: 'Sep', Oct: 'Oct', Nov: 'Nov', Dec: 'Dec',
  };

  function normalizeDate(text) {
    let s = text.replace(/\s*Select all\s*/i, '').trim();
    for (const [long, short] of Object.entries(MONTHS)) {
      s = s.replace(long, short);
    }
    return s.trim();
  }

  function buildCdnUrl(uuid, index, fullQuality) {
    const base = `https://cdn.midjourney.com/${uuid}/0_${index}.jpeg`;
    return fullQuality ? base : `${base}?method=shortest&qst=6&quality=15`;
  }

  // ============================================================
  // Phase 1: Validate environment
  // ============================================================

  if (!location.hostname.includes('midjourney.com')) {
    console.error('Not on midjourney.com. Navigate to https://www.midjourney.com/archive first.');
    return;
  }

  const pageScroll = document.getElementById('pageScroll');
  if (!pageScroll) {
    console.error('Could not find #pageScroll. Make sure you are on the Organize/Archive page.');
    return;
  }

  if (!('showDirectoryPicker' in window)) {
    console.error('File System Access API not available. Use Chrome, Edge, or Brave.');
    return;
  }

  if (!CONFIG.dates.length) {
    console.error('No dates specified. Edit CONFIG.dates at the top of the script.');
    return;
  }

  console.log(`%cmj-timelapse`, 'font-size:16px;font-weight:bold;color:#5865f2');
  console.log(`Target dates: ${CONFIG.dates.join(', ')}`);
  console.log(`Quality: ${CONFIG.fullQuality ? 'Full (~2-5 MB/image)' : 'Compressed (~50 KB/image)'}`);
  console.log(`Filter: ${CONFIG.upscaledOnly ? 'Upscales only (skip grids)' : 'All images'}`);

  // ============================================================
  // Phase 2: Scroll and extract
  // ============================================================

  const DATE_RE = /\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+\d{1,2},\s+\d{4}\b/;
  const JOB_RE = /\/jobs\/([a-f0-9-]+)\?index=(\d+)/;

  function extractVisibleImages(targetDates, seen) {
    const children = Array.from(pageScroll.children);
    const found = [];

    // Find date headers
    const dateHeaders = children
      .filter((el) => el.tagName === 'DIV' && DATE_RE.test(el.textContent || ''))
      .map((el) => ({
        text: normalizeDate(el.textContent.trim()),
        y: el.getBoundingClientRect().top,
      }))
      .sort((a, b) => a.y - b.y);

    // Find image anchors
    const anchors = children.filter((el) => el.tagName === 'A' && el.querySelector('img'));

    for (const anchor of anchors) {
      const href = anchor.getAttribute('href');
      const match = href?.match(JOB_RE);
      if (!match) continue;

      const [, uuid, indexStr] = match;
      const index = parseInt(indexStr);
      const key = `${uuid}_${index}`;

      if (seen.has(key)) continue;

      // Find which date group this image belongs to
      const anchorY = anchor.getBoundingClientRect().top;
      let dateGroup = null;
      for (let i = dateHeaders.length - 1; i >= 0; i--) {
        if (dateHeaders[i].y <= anchorY + 10) {
          dateGroup = dateHeaders[i].text;
          break;
        }
      }
      if (!dateGroup) continue;

      const matchedDate = targetDates.find((td) => dateGroup.includes(td));
      if (!matchedDate) continue;

      const img = anchor.querySelector('img');
      const isVideo = img?.src?.includes('/video/') || false;

      seen.add(key);
      found.push({ uuid, index, key, date: matchedDate, isVideo });
    }

    // Return the latest visible date for termination check
    const latestDate = dateHeaders.length > 0 ? dateHeaders[dateHeaders.length - 1].text : null;
    return { found, latestDate };
  }

  const parseDate = (s) => new Date(s.replace(/,/, ''));
  const targetDateObjects = CONFIG.dates.map(parseDate).sort((a, b) => b - a);
  const earliestTarget = targetDateObjects[targetDateObjects.length - 1];
  const stopDate = new Date(earliestTarget.getTime() - 60 * 24 * 60 * 60 * 1000);

  console.log('\nPhase 1: Fast-scrolling to find target date zone...');
  const seen = new Set();
  let allImages = [];
  let lastScrollTop = -1;
  let stuckCount = 0;
  let firstFoundAt = -1;

  // Pass 1: Fast scroll until we find target images or pass the zone
  for (let i = 0; i < CONFIG.maxScrollIterations; i++) {
    const { found, latestDate } = extractVisibleImages(CONFIG.dates, seen);
    allImages.push(...found);

    if (allImages.length > 0 && firstFoundAt < 0) {
      firstFoundAt = pageScroll.scrollTop;
      console.log(`  Found first target image at scroll position ${firstFoundAt}`);
    }

    if (i % 20 === 0) {
      console.log(`  Scroll ${i} | Found: ${allImages.length} | Visible: ${latestDate || '...'}`);
    }

    // Stop fast scan: found images and then scrolled well past, or past stop date
    if (firstFoundAt >= 0 && pageScroll.scrollTop > firstFoundAt + 30000) break;
    if (latestDate && parseDate(latestDate) < stopDate) break;

    pageScroll.scrollTop += CONFIG.scrollIncrement;
    if (pageScroll.scrollTop === lastScrollTop) {
      stuckCount++;
      if (stuckCount > 10) break;
    } else { stuckCount = 0; }
    lastScrollTop = pageScroll.scrollTop;

    await sleep(CONFIG.scrollDelay);
  }

  // Pass 2: Back up and slow-scroll through the target zone
  if (firstFoundAt >= 0) {
    const backupTo = Math.max(0, firstFoundAt - 15000);
    console.log(`\nPhase 2: Backing up and slow-scrolling through target zone...`);
    pageScroll.scrollTop = backupTo;
    await sleep(300);

    lastScrollTop = -1;
    stuckCount = 0;

    for (let i = 0; i < CONFIG.maxScrollIterations; i++) {
      const { found, latestDate } = extractVisibleImages(CONFIG.dates, seen);
      allImages.push(...found);

      if (i % 50 === 0) {
        console.log(`  Slow scroll ${i} | Found: ${allImages.length} | Visible: ${latestDate || '...'}`);
      }

      // Stop when well past target zone
      if (latestDate && parseDate(latestDate) < stopDate) {
        console.log(`Passed all target dates, stopping.`);
        break;
      }

      pageScroll.scrollTop += 400;
      if (pageScroll.scrollTop === lastScrollTop) {
        stuckCount++;
        if (stuckCount > 10) break;
      } else { stuckCount = 0; }
      lastScrollTop = pageScroll.scrollTop;

      await sleep(200);
    }
  }

  // Final extraction pass
  const { found: finalFound } = extractVisibleImages(CONFIG.dates, seen);
  allImages.push(...finalFound);

  if (allImages.length === 0) {
    console.log('\nNo images found for the specified dates. Check your CONFIG.dates format (e.g. "Mar 15, 2024").');
    return;
  }

  // ============================================================
  // Phase 3: Filter
  // ============================================================

  let downloadList = allImages;

  // Filter videos
  if (CONFIG.skipVideos) {
    const videos = downloadList.filter((img) => img.isVideo);
    downloadList = downloadList.filter((img) => !img.isVideo);
    if (videos.length > 0) {
      console.log(`Skipping ${videos.length} video(s).`);
    }
  }

  // Filter grid quadrants (keep only upscales)
  if (CONFIG.upscaledOnly) {
    const uuidCounts = {};
    for (const img of downloadList) {
      uuidCounts[img.uuid] = (uuidCounts[img.uuid] || 0) + 1;
    }
    const beforeCount = downloadList.length;
    downloadList = downloadList.filter((img) => uuidCounts[img.uuid] === 1);
    const skipped = beforeCount - downloadList.length;
    if (skipped > 0) {
      console.log(`Filtered out ${skipped} grid quadrant(s), keeping ${downloadList.length} upscale(s).`);
    }
  }

  // Sort by date then by key within each date
  downloadList.sort((a, b) => {
    const da = CONFIG.dates.indexOf(a.date);
    const db = CONFIG.dates.indexOf(b.date);
    if (da !== db) return da - db;
    return a.key.localeCompare(b.key);
  });

  // Summary
  console.log(`\n--- Summary ---`);
  for (const date of CONFIG.dates) {
    const count = downloadList.filter((img) => img.date === date).length;
    console.log(`  ${date}: ${count} images`);
  }
  console.log(`  Total to download: ${downloadList.length}`);

  if (downloadList.length === 0) {
    console.log('Nothing to download after filtering.');
    return;
  }

  // ============================================================
  // Phase 4: Get output directory (requires user click)
  // ============================================================

  console.log('\n>>> Click the button at the top of the page to choose a download folder.');

  const dirHandle = await new Promise((resolve, reject) => {
    const btn = document.createElement('button');
    btn.textContent = `Save ${downloadList.length} images`;
    btn.style.cssText = [
      'position:fixed', 'top:16px', 'left:50%', 'transform:translateX(-50%)',
      'z-index:99999', 'padding:14px 28px', 'font-size:16px', 'font-weight:600',
      'background:#5865f2', 'color:white', 'border:none', 'border-radius:8px',
      'cursor:pointer', 'box-shadow:0 4px 16px rgba(0,0,0,0.3)',
      'font-family:system-ui,sans-serif', 'letter-spacing:0.3px',
    ].join(';');

    btn.addEventListener('mouseenter', () => { btn.style.background = '#4752c4'; });
    btn.addEventListener('mouseleave', () => { btn.style.background = '#5865f2'; });

    btn.addEventListener('click', async () => {
      try {
        const handle = await window.showDirectoryPicker({ mode: 'readwrite' });
        btn.remove();
        resolve(handle);
      } catch (e) {
        btn.remove();
        reject(new Error('Folder selection cancelled.'));
      }
    });

    document.body.appendChild(btn);
  });

  // ============================================================
  // Phase 5: Download and save
  // ============================================================

  console.log(`\nDownloading ${downloadList.length} images...`);

  const sem = createSemaphore(CONFIG.concurrency);
  let completed = 0;
  let failed = 0;
  let totalBytes = 0;

  const tasks = downloadList.map((img, i) => {
    const seq = String(i + 1).padStart(4, '0');
    const datePart = img.date.replace(/,?\s+/g, '_');
    const filename = `${seq}_${datePart}_${img.uuid.slice(0, 8)}_${img.index}.jpeg`;

    return (async () => {
      await sem.acquire();
      try {
        const url = buildCdnUrl(img.uuid, img.index, CONFIG.fullQuality);
        let blob = null;

        for (let attempt = 0; attempt <= CONFIG.retryAttempts; attempt++) {
          try {
            const resp = await fetch(url, { credentials: 'include' });
            if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
            blob = await resp.blob();
            break;
          } catch (e) {
            if (attempt < CONFIG.retryAttempts) {
              await sleep(1000 * (attempt + 1));
            } else {
              throw e;
            }
          }
        }

        const fileHandle = await dirHandle.getFileHandle(filename, { create: true });
        const writable = await fileHandle.createWritable();
        await writable.write(blob);
        await writable.close();

        completed++;
        totalBytes += blob.size;
        const sizeMB = (blob.size / (1024 * 1024)).toFixed(1);
        console.log(`  [${completed + failed}/${downloadList.length}] ${filename} (${sizeMB} MB)`);
      } catch (e) {
        failed++;
        console.error(`  [${completed + failed}/${downloadList.length}] FAILED ${filename}: ${e.message}`);
      } finally {
        sem.release();
      }
    })();
  });

  await Promise.all(tasks);

  // ============================================================
  // Phase 6: Finish
  // ============================================================

  const totalMB = (totalBytes / (1024 * 1024)).toFixed(1);

  console.log(`\n%c--- Done ---`, 'font-weight:bold;color:#43b581');
  console.log(`  Downloaded: ${completed}/${downloadList.length}`);
  if (failed > 0) console.log(`  Failed: ${failed}`);
  console.log(`  Total size: ${totalMB} MB`);

  // Write manifest
  try {
    const manifest = {
      created_at: new Date().toISOString(),
      config: { dates: CONFIG.dates, upscaledOnly: CONFIG.upscaledOnly, fullQuality: CONFIG.fullQuality },
      images: downloadList.map((img, i) => ({
        seq: i + 1,
        date: img.date,
        uuid: img.uuid,
        index: img.index,
        url: buildCdnUrl(img.uuid, img.index, CONFIG.fullQuality),
      })),
    };
    const manifestHandle = await dirHandle.getFileHandle('manifest.json', { create: true });
    const manifestWritable = await manifestHandle.createWritable();
    await manifestWritable.write(JSON.stringify(manifest, null, 2));
    await manifestWritable.close();
    console.log(`  Saved manifest.json`);
  } catch (e) {
    console.warn(`  Could not save manifest: ${e.message}`);
  }

  // ffmpeg hint
  console.log(`\nTo make a timelapse video from these images:`);
  console.log(`  ffmpeg -framerate 4 -pattern_type glob -i '*.jpeg' \\`);
  console.log(`    -vf "scale=1024:1024:force_original_aspect_ratio=decrease,pad=1024:1024:(ow-iw)/2:(oh-ih)/2:black" \\`);
  console.log(`    -c:v libx264 -pix_fmt yuv420p -crf 18 timelapse.mp4`);
})();
