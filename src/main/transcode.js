'use strict';

/**
 * MOV / ProRes 预览转码。
 *
 * Chromium 只能直接播放一部分 MOV（H.264/AAC 封装），像 ProRes、QuickTime
 * Animation (qtrle) 这类编码会直接报错。这里调用随应用附带的 ffmpeg，
 * 把源文件转成 1600px 宽的 H.264 MP4 预览缓存，之后再打开同一文件就直接秒开。
 */

const fs = require('node:fs');
const fsp = fs.promises;
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');

const PROXY_VERSION = 1;
const MAX_PROXY_WIDTH = 1600;
const FFMPEG_NAME = process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg';

let ffmpegResolved = null;

function ffmpegPath() {
  if (ffmpegResolved) return ffmpegResolved;

  const candidates = [
    process.env.MEDIADESK_FFMPEG,
    path.join(__dirname, '..', '..', 'bin', FFMPEG_NAME),
    '/opt/homebrew/bin/ffmpeg',
    '/usr/local/bin/ffmpeg',
    process.resourcesPath ? path.join(process.resourcesPath, 'app', 'bin', FFMPEG_NAME) : '',
    process.resourcesPath ? path.join(process.resourcesPath, 'bin', FFMPEG_NAME) : ''
  ].filter(Boolean);

  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
        ffmpegResolved = candidate;
        return candidate;
      }
    } catch {
      /* ignore */
    }
  }

  // 开发环境允许退回 PATH 里的 ffmpeg
  ffmpegResolved = FFMPEG_NAME;
  return ffmpegResolved;
}

async function sourceKey(file) {
  const stat = await fsp.stat(file);
  const raw = `${path.normalize(file).toLowerCase()}|${stat.size}|${stat.mtimeMs}|v${PROXY_VERSION}`;
  return {
    key: crypto.createHash('sha1').update(raw).digest('hex'),
    size: stat.size,
    mtime: stat.mtimeMs
  };
}

function probeMedia(file) {
  return new Promise((resolve) => {
    let stderr = '';
    let done = false;
    const finish = (result) => {
      if (done) return;
      done = true;
      resolve(result);
    };

    let child;
    try {
      child = spawn(ffmpegPath(), ['-hide_banner', '-nostdin', '-i', file], {
        windowsHide: true,
        stdio: ['ignore', 'ignore', 'pipe']
      });
      trackChild(child);
    } catch {
      return finish({});
    }

    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
      if (stderr.length > 16 * 1024) stderr = stderr.slice(-16 * 1024);
    });
    child.on('error', () => finish({}));
    child.on('close', () => {
      const durationMatch = /Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(stderr);
      let duration = 0;
      if (durationMatch) {
        duration =
          Number(durationMatch[1]) * 3600 +
          Number(durationMatch[2]) * 60 +
          Number(durationMatch[3]);
      }

      const videoLine = stderr.split(/\r?\n/).find((line) => line.includes('Video:')) || '';
      const sizeMatch = /(\d{2,5})x(\d{2,5})/.exec(videoLine);
      finish({
        duration: Number.isFinite(duration) ? duration : 0,
        width: sizeMatch ? Number(sizeMatch[1]) : 0,
        height: sizeMatch ? Number(sizeMatch[2]) : 0
      });
    });
  });
}

let queue = Promise.resolve();

function enqueue(task) {
  const run = queue.then(task, task);
  queue = run.then(
    () => undefined,
    () => undefined
  );
  return run;
}

const jobs = new Map();
const activeChildren = new Set();

function trackChild(child) {
  activeChildren.add(child);
  const drop = () => activeChildren.delete(child);
  child.once('close', drop);
  child.once('error', drop);
  return child;
}

function killAll() {
  for (const child of activeChildren) {
    try {
      child.kill('SIGKILL');
    } catch {
      /* ignore */
    }
  }
  activeChildren.clear();
}

/**
 * 生成 / 复用 MOV 预览。
 * 返回 { file, duration, width, height, cached }
 */
async function prepareProxy(file, options = {}) {
  if (!file || typeof file !== 'string') throw new Error('无效的文件');
  const cacheDir = options.cacheDir;
  if (!cacheDir) throw new Error('缺少缓存目录');

  const info = await sourceKey(file);
  const outDir = cacheDir;
  const outFile = path.join(outDir, `${info.key}.mp4`);
  const metaFile = path.join(outDir, `${info.key}.json`);

  try {
    const stat = await fsp.stat(outFile);
    if (stat.isFile() && stat.size > 0) {
      const meta = await readMeta(metaFile);
      return {
        file: outFile,
        duration: meta.duration || 0,
        width: meta.width || 0,
        height: meta.height || 0,
        cached: true
      };
    }
  } catch {
    /* not cached */
  }

  if (jobs.has(info.key)) return jobs.get(info.key);

  const job = enqueue(async () => {
    await fsp.mkdir(outDir, { recursive: true });
    const meta = await probeMedia(file);
    const partFile = path.join(outDir, `${info.key}.${process.pid}.part.mp4`);

    try {
      await fsp.rm(partFile, { force: true });
      await runFfmpeg(file, partFile, meta.duration, options.onProgress);
      await fsp.rename(partFile, outFile);
      await fsp.writeFile(
        metaFile,
        JSON.stringify(
          {
            source: file,
            sourceSize: info.size,
            sourceMtime: info.mtime,
            duration: meta.duration,
            width: meta.width,
            height: meta.height,
            createdAt: Date.now()
          },
          null,
          1
        ),
        'utf8'
      );
      if (typeof options.onProgress === 'function') {
        options.onProgress({ path: file, percent: 100, time: meta.duration, duration: meta.duration, done: true });
      }
      return {
        file: outFile,
        duration: meta.duration,
        width: meta.width,
        height: meta.height,
        cached: false
      };
    } catch (err) {
      await fsp.rm(partFile, { force: true }).catch(() => {});
      throw err;
    }
  });

  jobs.set(info.key, job);
  job.finally(() => jobs.delete(info.key)).catch(() => {});
  return job;
}

function runFfmpeg(input, output, duration, onProgress) {
  return new Promise((resolve, reject) => {
    const args = [
      '-hide_banner',
      '-nostdin',
      '-y',
      '-i',
      input,
      '-map',
      '0:v:0',
      '-map',
      '0:a:0?',
      '-sn',
      '-vf',
      `scale=w='min(${MAX_PROXY_WIDTH},iw)':h=-2`,
      '-c:v',
      'libx264',
      '-preset',
      'veryfast',
      '-crf',
      '23',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      '-b:a',
      '128k',
      '-ac',
      '2',
      '-max_muxing_queue_size',
      '1024',
      '-movflags',
      '+faststart',
      '-progress',
      'pipe:1',
      '-nostats',
      output
    ];

    let child;
    try {
      child = spawn(ffmpegPath(), args, {
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe']
      });
      trackChild(child);
    } catch (err) {
      return reject(new Error(`无法启动 ffmpeg：${err.message}`));
    }

    let stdout = '';
    let stderr = '';
    let lastSent = 0;
    let settled = false;

    const finish = (err) => {
      if (settled) return;
      settled = true;
      if (err) reject(err);
      else resolve();
    };

    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString();
      const lines = stdout.split(/\r?\n/);
      stdout = lines.pop() || '';
      for (const line of lines) {
        const m = /^out_time_(?:us|ms)=(\d+)/.exec(line);
        if (!m || typeof onProgress !== 'function') continue;
        const time = Number(m[1]) / 1_000_000;
        if (!Number.isFinite(time) || time < 0) continue;
        const now = Date.now();
        if (now - lastSent < 250) continue;
        lastSent = now;
        const percent = duration > 0 ? Math.min(99, Math.round((time / duration) * 100)) : null;
        onProgress({ path: input, percent, time, duration, done: false });
      }
    });

    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
      if (stderr.length > 32 * 1024) stderr = stderr.slice(-32 * 1024);
    });

    child.on('error', (err) => {
      finish(new Error(`无法启动 ffmpeg：${err.message}`));
    });

    child.on('close', (code) => {
      if (code === 0) return finish();
      const tail = stderr
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean)
        .slice(-3)
        .join('；');
      finish(new Error(tail || `ffmpeg 退出码 ${code}`));
    });
  });
}

async function readMeta(file) {
  try {
    return JSON.parse(await fsp.readFile(file, 'utf8'));
  } catch {
    return {};
  }
}

/** 给 MOV 缩略图用：截一帧存成 jpg。 */
async function extractThumb(file, cacheDir) {
  try {
    const info = await sourceKey(file);
    const outDir = path.join(cacheDir, 'movthumbs');
    const outFile = path.join(outDir, `${info.key}.jpg`);
    try {
      const stat = await fsp.stat(outFile);
      if (stat.isFile() && stat.size > 0) return outFile;
    } catch {
      /* not cached */
    }

    await fsp.mkdir(outDir, { recursive: true });
    const info2 = await probeMedia(file);
    const seek =
      info2.duration > 3
        ? Math.min(5, info2.duration * 0.1)
        : Math.max(0.1, Math.min(0.5, info2.duration * 0.25 || 0.2));
    const partFile = path.join(outDir, `${info.key}.${process.pid}.part.jpg`);
    await new Promise((resolve, reject) => {
      let child;
      try {
        child = spawn(
          ffmpegPath(),
          [
            '-hide_banner',
            '-nostdin',
            '-y',
            '-i',
            file,
            '-ss',
            seek.toFixed(2),
            '-frames:v',
            '1',
            '-vf',
            'scale=320:-2',
            '-q:v',
            '4',
            partFile
          ],
          { windowsHide: true, stdio: ['ignore', 'ignore', 'ignore'] }
        );
        trackChild(child);
      } catch (err) {
        return reject(err);
      }
      child.on('error', reject);
      child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg 退出码 ${code}`))));
    });
    await fsp.rename(partFile, outFile);
    return outFile;
  } catch {
    return null;
  }
}

module.exports = {
  prepareProxy,
  extractThumb,
  probeMedia,
  ffmpegPath,
  killAll
};
