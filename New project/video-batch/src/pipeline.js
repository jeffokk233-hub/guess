import { access, chmod, mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { constants } from "node:fs";
import { resolve, join } from "node:path";
import { spawn } from "node:child_process";

const rootDir = process.cwd();
const defaultConfigPath = resolve(rootDir, "video-batch/config/default.config.json");
const mediaExtensions = /\.(mp4|mov|m4v|webm)$/i;

export async function runValidate(batchPathArg) {
  const context = await loadContext(batchPathArg);
  const report = await validateBatch(context);
  console.log(JSON.stringify(report, null, 2));

  if (!report.ok) {
    process.exitCode = 1;
  }
}

export async function runPlan(batchPathArg) {
  const context = await loadContext(batchPathArg);
  const report = await validateBatch(context);
  ensureValid(report);

  const items = await Promise.all(context.batch.map((item) => buildPlanForItem(item, context)));
  console.log(JSON.stringify({ mode: "plan", items }, null, 2));
}

export async function runBuild(batchPathArg) {
  const context = await loadContext(batchPathArg);
  const report = await validateBatch(context);
  ensureValid(report);

  const ffmpegAvailable = await commandExists("ffmpeg");
  const ffprobeAvailable = await commandExists("ffprobe");
  const canRender = ffmpegAvailable && ffprobeAvailable;

  await mkdir(context.outputDir, { recursive: true });
  await mkdir(context.tempDir, { recursive: true });

  const built = [];

  for (const item of context.batch) {
    const result = await processItem(item, context, { canRender });
    built.push(result);
  }

  console.log(JSON.stringify({ mode: "build", canRender, items: built }, null, 2));
}

async function processItem(item, context, flags) {
  const itemDir = join(context.outputDir, item.id);
  const audioDir = join(itemDir, "audio");
  const subtitleDir = join(itemDir, "subtitles");
  const planDir = join(itemDir, "plan");

  await mkdir(audioDir, { recursive: true });
  await mkdir(subtitleDir, { recursive: true });
  await mkdir(planDir, { recursive: true });

  const segments = splitScript(item.script);
  const segmentAudioFiles = [];
  const segmentTimeline = [];
  let cursorSeconds = 0;

  for (let index = 0; index < segments.length; index += 1) {
    const segment = segments[index];
    const audioPath = join(audioDir, `${String(index + 1).padStart(2, "0")}.${context.config.audio.format}`);
    await generateSpeech(segment, audioPath, item, context);
    const durationSeconds = flags.canRender
      ? await probeDuration(audioPath)
      : estimateDurationFromText(segment, context.config.audio.speed);

    segmentAudioFiles.push(audioPath);
    segmentTimeline.push({
      index,
      text: segment,
      start: cursorSeconds,
      end: cursorSeconds + durationSeconds
    });
    cursorSeconds += durationSeconds;
  }

  const combinedAudioPath = join(audioDir, `voiceover.${context.config.audio.format}`);
  const audioConcatList = join(planDir, "voiceover.concat.txt");
  await writeConcatList(audioConcatList, segmentAudioFiles);

  if (flags.canRender) {
    await runCommand("ffmpeg", [
      "-y",
      "-f",
      "concat",
      "-safe",
      "0",
      "-i",
      audioConcatList,
      "-c",
      "copy",
      combinedAudioPath
    ]);
  }

  const srtPath = join(subtitleDir, `${item.id}.srt`);
  await writeFile(srtPath, buildSrt(segmentTimeline, context.config.subtitles), "utf8");

  const totalDurationSeconds = Number(cursorSeconds.toFixed(2));
  const shotPlan = await buildShotPlan(item, context, totalDurationSeconds);
  const shotPlanPath = join(planDir, "shots.json");
  await writeFile(shotPlanPath, JSON.stringify(shotPlan, null, 2), "utf8");

  const renderScriptPath = join(planDir, "render.sh");
  const finalVideoPath = join(itemDir, `${item.id}.mp4`);
  await writeRenderScript({
    context,
    item,
    shotPlan,
    srtPath,
    audioConcatList,
    combinedAudioPath,
    finalVideoPath,
    renderScriptPath
  });

  return {
    id: item.id,
    title: item.title,
    template: getTemplateType(item),
    outputDir: itemDir,
    voiceover: flags.canRender ? combinedAudioPath : null,
    voiceoverConcatList: audioConcatList,
    subtitles: srtPath,
    shotPlan: shotPlanPath,
    renderScript: renderScriptPath,
    finalVideo: finalVideoPath,
    totalDurationSeconds,
    rendered: false,
    renderReady: flags.canRender
  };
}

async function loadContext(batchPathArg) {
  const config = JSON.parse(await readFile(defaultConfigPath, "utf8"));
  const batchPath = resolve(rootDir, batchPathArg || "video-batch/config/batch.example.json");
  const batch = JSON.parse(await readFile(batchPath, "utf8"));
  const outputDir = resolve(rootDir, config.outputDir);
  const tempDir = resolve(rootDir, config.tempDir);

  return {
    rootDir,
    batchPath,
    batch,
    config,
    outputDir,
    tempDir
  };
}

async function validateBatch(context) {
  const issues = [];

  if (!Array.isArray(context.batch) || context.batch.length === 0) {
    issues.push("Batch file must contain at least one item.");
  }

  for (const item of context.batch) {
    if (!item.id) {
      issues.push("Every item needs an id.");
    }
    if (!item.script || typeof item.script !== "string") {
      issues.push(`Item ${item.id || "<missing-id>"} is missing script.`);
    }

    const templateType = getTemplateType(item);

    if (templateType === "chat-images") {
      if (!Array.isArray(item.images) || item.images.length < 3) {
        issues.push(`Item ${item.id || "<missing-id>"} needs at least 3 chat images.`);
      } else {
        for (const imagePath of item.images) {
          const absolutePath = resolvePath(imagePath);
          if (!(await pathExists(absolutePath))) {
            issues.push(`Image not found for ${item.id || "<missing-id>"}: ${absolutePath}`);
          } else if (!/\.(png|jpe?g|webp)$/i.test(absolutePath)) {
            issues.push(`Unsupported image type for ${item.id || "<missing-id>"}: ${absolutePath}`);
          }
        }
      }
    } else {
      if (!item.assetPack) {
        issues.push(`Item ${item.id || "<missing-id>"} is missing assetPack.`);
        continue;
      }

      const packPath = resolve(rootDir, "video-batch/assets/packs", item.assetPack);
      const introCount = await countMediaFiles(join(packPath, "intro"));
      const reactionCount = await countMediaFiles(join(packPath, "reaction"));
      const bridgeCount = await countMediaFiles(join(packPath, "bridge"));
      const outroCount = await countMediaFiles(join(packPath, "outro"));

      if (introCount === 0) {
        issues.push(`Asset pack ${item.assetPack} needs at least one intro clip.`);
      }
      if (reactionCount === 0) {
        issues.push(`Asset pack ${item.assetPack} needs at least one reaction clip.`);
      }
      if (bridgeCount === 0) {
        issues.push(`Asset pack ${item.assetPack} needs at least one bridge clip.`);
      }
      if (outroCount === 0) {
        issues.push(`Asset pack ${item.assetPack} needs at least one outro clip.`);
      }
    }

    if (item.bgm) {
      const bgmPath = resolve(rootDir, "video-batch/assets/bgm", item.bgm);
      if (!(await pathExists(bgmPath))) {
        issues.push(`BGM file not found for ${item.id}: ${bgmPath}`);
      }
    }
  }

  if (!process.env.OPENAI_API_KEY) {
    issues.push("OPENAI_API_KEY is missing. TTS cannot run.");
  }

  return {
    ok: issues.length === 0,
    batchPath: context.batchPath,
    issues
  };
}

function ensureValid(report) {
  if (!report.ok) {
    throw new Error(`Validation failed:\n- ${report.issues.join("\n- ")}`);
  }
}

function splitScript(script) {
  return script
    .split(/(?<=[。！？!?])/u)
    .map((part) => part.trim())
    .filter(Boolean);
}

async function generateSpeech(text, outputPath, item, context) {
  const apiKey = process.env.OPENAI_API_KEY;
  const voice = item.voice || context.config.audio.voice;
  const baseUrl = process.env.OPENAI_BASE_URL || "https://api.openai.com/v1";
  const model = context.config.audio.model;
  const format = context.config.audio.format;
  const speed = item.audioSpeed || context.config.audio.speed;

  const response = await fetch(`${baseUrl}/audio/speech`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      model,
      voice,
      input: text,
      format,
      speed
    })
  });

  if (!response.ok) {
    const details = await response.text();
    throw new Error(`TTS failed for item ${item.id}: ${details}`);
  }

  const arrayBuffer = await response.arrayBuffer();
  await writeFile(outputPath, Buffer.from(arrayBuffer));
}

async function buildPlanForItem(item, context) {
  const segments = splitScript(item.script);
  const totalDuration = estimateDurationFromSegments(segments, item.audioSpeed || context.config.audio.speed);
  const shotPlan = await buildShotPlan(item, context, totalDuration);

  return {
    id: item.id,
    title: item.title,
    template: getTemplateType(item),
    segmentCount: segments.length,
    estimatedDurationSeconds: totalDuration,
    shotPlan
  };
}

function estimateDurationFromSegments(segments, speed) {
  return Number(
    segments.reduce((total, segment) => total + estimateDurationFromText(segment, speed), 0).toFixed(2)
  );
}

function estimateDurationFromText(text, speed = 1) {
  const chars = [...text].length;
  const charsPerSecond = 4.8 * speed;
  return Math.max(1.2, chars / charsPerSecond);
}

async function buildShotPlan(item, context, totalDurationSeconds) {
  const templateType = getTemplateType(item);
  if (templateType === "chat-images") {
    return buildChatImagePlan(item, context, totalDurationSeconds);
  }

  return buildClipPlan(item, context, totalDurationSeconds);
}

async function buildClipPlan(item, context, totalDurationSeconds) {
  const packRoot = resolve(rootDir, "video-batch/assets/packs", item.assetPack);
  const intro = await listMediaFiles(join(packRoot, "intro"));
  const reaction = await listMediaFiles(join(packRoot, "reaction"));
  const bridge = await listMediaFiles(join(packRoot, "bridge"));
  const outro = await listMediaFiles(join(packRoot, "outro"));

  const segments = splitScript(item.script);
  let cursor = 0;

  return segments.map((segment, index) => {
    const duration = estimateDurationFromText(segment, item.audioSpeed || context.config.audio.speed);
    const category =
      index === 0
        ? "intro"
        : index === segments.length - 1
          ? "outro"
          : index % 2 === 1
            ? "reaction"
            : "bridge";

    const library = category === "intro" ? intro : category === "outro" ? outro : category === "reaction" ? reaction : bridge;
    const clip = library[index % library.length] || null;

    const entry = {
      index,
      type: "video",
      text: segment,
      category,
      clip,
      start: Number(cursor.toFixed(2)),
      end: Number(Math.min(totalDurationSeconds, cursor + duration).toFixed(2))
    };

    cursor += duration;
    return entry;
  });
}

function buildChatImagePlan(item, context, totalDurationSeconds) {
  const images = item.images.map((imagePath) => resolvePath(imagePath));
  const template = {
    introHoldSeconds: 0.4,
    outroHoldSeconds: 0.4,
    minImageSeconds: 2.4,
    defaultMotionSeconds: 0.8,
    zoomStart: 1,
    zoomEnd: 1.12,
    panPixels: 36,
    ...context.config.chatTemplate,
    ...(item.chatTemplate || {})
  };

  const imageCount = images.length;
  const remaining = Math.max(0, totalDurationSeconds - template.introHoldSeconds - template.outroHoldSeconds);
  const baseDuration = Math.max(template.minImageSeconds, remaining / imageCount || template.minImageSeconds);

  let cursor = 0;

  return images.map((imagePath, index) => {
    const isFirst = index === 0;
    const isLast = index === imageCount - 1;
    const duration = Number(
      (
        baseDuration +
        (isFirst ? template.introHoldSeconds : 0) +
        (isLast ? template.outroHoldSeconds : 0)
      ).toFixed(2)
    );

    const motion = pickMotion(index, template);
    const entry = {
      index,
      type: "image",
      image: imagePath,
      motion,
      overlayText: item.imageCaptions?.[index] || null,
      start: Number(cursor.toFixed(2)),
      end: Number((cursor + duration).toFixed(2))
    };

    cursor += duration;
    return entry;
  });
}

function pickMotion(index, template) {
  const motions = [
    {
      name: "slow-zoom-in",
      zoomStart: template.zoomStart,
      zoomEnd: template.zoomEnd,
      xMode: "center",
      yMode: "top"
    },
    {
      name: "pan-right",
      zoomStart: template.zoomStart + 0.02,
      zoomEnd: template.zoomEnd + 0.02,
      xMode: "right",
      yMode: "center"
    },
    {
      name: "pan-left",
      zoomStart: template.zoomStart + 0.04,
      zoomEnd: template.zoomEnd + 0.01,
      xMode: "left",
      yMode: "bottom"
    }
  ];

  return motions[index % motions.length];
}

function buildSrt(timeline, subtitleConfig) {
  return timeline
    .map((entry, index) => {
      const text = wrapSubtitle(entry.text, subtitleConfig.maxCharsPerLine, subtitleConfig.linesPerBlock);
      return `${index + 1}\n${formatSrtTime(entry.start)} --> ${formatSrtTime(entry.end)}\n${text}\n`;
    })
    .join("\n");
}

function wrapSubtitle(text, maxCharsPerLine, linesPerBlock) {
  const chars = [...text];
  const lines = [];

  while (chars.length > 0 && lines.length < linesPerBlock) {
    lines.push(chars.splice(0, maxCharsPerLine).join(""));
  }

  if (chars.length > 0) {
    lines[lines.length - 1] += chars.join("");
  }

  return lines.join("\n");
}

function formatSrtTime(seconds) {
  const totalMs = Math.max(0, Math.floor(seconds * 1000));
  const hours = Math.floor(totalMs / 3600000);
  const minutes = Math.floor((totalMs % 3600000) / 60000);
  const secs = Math.floor((totalMs % 60000) / 1000);
  const ms = totalMs % 1000;

  return [hours, minutes, secs].map((value) => String(value).padStart(2, "0")).join(":") + `,${String(ms).padStart(3, "0")}`;
}

async function writeRenderScript({ context, item, shotPlan, srtPath, audioConcatList, combinedAudioPath, finalVideoPath, renderScriptPath }) {
  const templateType = getTemplateType(item);

  const script =
    templateType === "chat-images"
      ? buildChatImageRenderScript({ context, item, shotPlan, srtPath, audioConcatList, combinedAudioPath, finalVideoPath })
      : await buildClipRenderScript({ context, item, shotPlan, srtPath, audioConcatList, combinedAudioPath, finalVideoPath });

  await writeFile(renderScriptPath, script, "utf8");
  await chmod(renderScriptPath, 0o755);
}

async function buildClipRenderScript({ context, item, shotPlan, srtPath, audioConcatList, combinedAudioPath, finalVideoPath }) {
  const concatListPath = join(resolve(finalVideoPath, ".."), "video.concat.txt");
  const bgmPath = item.bgm ? resolve(rootDir, "video-batch/assets/bgm", item.bgm) : null;

  await writeConcatList(
    concatListPath,
    shotPlan.map((entry) => entry.clip).filter(Boolean)
  );

  const subtitleEscaped = escapeFilterPath(srtPath);
  const bgmInput = bgmPath ? `  -stream_loop -1 -i "${bgmPath}" \\\n` : "";
  const bgmFilter = bgmPath
    ? `[2:a]volume=${context.config.mix.bgmVolume}[bgm];[1:a]volume=${context.config.mix.voiceVolume}[voice];[voice][bgm]amix=inputs=2:duration=first:dropout_transition=2[aout]`
    : `[1:a]volume=${context.config.mix.voiceVolume}[aout]`;

  return `#!/bin/zsh
set -euo pipefail

ffmpeg -y \\
  -f concat -safe 0 -i "${audioConcatList}" \\
  -c copy \\
  "${combinedAudioPath}"

ffmpeg -y \\
  -f concat -safe 0 -i "${concatListPath}" \\
  -i "${combinedAudioPath}" \\
${bgmInput}  -filter_complex "${bgmFilter}" \\
  -map 0:v:0 \\
  -map "[aout]" \\
  -vf "scale=${context.config.video.width}:${context.config.video.height}:force_original_aspect_ratio=increase,crop=${context.config.video.width}:${context.config.video.height},subtitles='${subtitleEscaped}'" \\
  -r ${context.config.video.fps} \\
  -c:v libx264 -preset medium -crf 22 \\
  -c:a aac -shortest \\
  "${finalVideoPath}"
`;
}

function buildChatImageRenderScript({ context, item, shotPlan, srtPath, audioConcatList, combinedAudioPath, finalVideoPath }) {
  const subtitleEscaped = escapeFilterPath(srtPath);
  const bgmPath = item.bgm ? resolve(rootDir, "video-batch/assets/bgm", item.bgm) : null;
  const width = context.config.video.width;
  const height = context.config.video.height;
  const fps = context.config.video.fps;
  const chatTemplate = {
    panPixels: 36,
    overlayFontSize: 46,
    overlayPaddingX: 64,
    overlayY: 220,
    ...context.config.chatTemplate,
    ...(item.chatTemplate || {})
  };

  const imageInputs = shotPlan
    .map((entry) => `  -loop 1 -t ${entry.end - entry.start} -i "${entry.image}" \\`)
    .join("\n");

  const imageFilters = shotPlan
    .map((entry, index) => buildImageFilter(entry, index, { width, height, fps, chatTemplate }))
    .join(";");

  const concatInputs = shotPlan.map((_, index) => `[v${index}]`).join("");
  const concatFilter = `${concatInputs}concat=n=${shotPlan.length}:v=1:a=0[story]`;
  const subtitleFilter = `[story]subtitles='${subtitleEscaped}'[subbed]`;
  const overlayEntries = shotPlan.filter((entry) => entry.overlayText);
  let videoChain = `${imageFilters};${concatFilter};${subtitleFilter}`;

  if (overlayEntries.length === 0) {
    videoChain += `[vout]`;
  } else {
    overlayEntries.forEach((entry, index) => {
      const inputLabel = index === 0 ? "[subbed]" : `[txt${index - 1}]`;
      const outputLabel = index === overlayEntries.length - 1 ? "[vout]" : `[txt${index}]`;
      videoChain += `;${inputLabel}drawtext=${buildOverlayEnable(entry, chatTemplate)}${outputLabel}`;
    });
  }

  const bgmInput = bgmPath ? `  -stream_loop -1 -i "${bgmPath}" \\\n` : "";
  const bgmIndex = shotPlan.length + 1;
  const audioFilter = bgmPath
    ? `[${bgmIndex}:a]volume=${context.config.mix.bgmVolume}[bgm];[${shotPlan.length}:a]volume=${context.config.mix.voiceVolume}[voice];[voice][bgm]amix=inputs=2:duration=first:dropout_transition=2[aout]`
    : `[${shotPlan.length}:a]volume=${context.config.mix.voiceVolume}[aout]`;

  return `#!/bin/zsh
set -euo pipefail

ffmpeg -y \\
  -f concat -safe 0 -i "${audioConcatList}" \\
  -c copy \\
  "${combinedAudioPath}"

ffmpeg -y \\
${imageInputs}
  -i "${combinedAudioPath}" \\
${bgmInput}  -filter_complex "${videoChain};${audioFilter}" \\
  -map "[vout]" \\
  -map "[aout]" \\
  -r ${fps} \\
  -c:v libx264 -preset medium -crf 20 \\
  -c:a aac -shortest \\
  "${finalVideoPath}"
`;
}

function buildImageFilter(entry, index, { width, height, fps, chatTemplate }) {
  const duration = entry.end - entry.start;
  const frames = Math.max(1, Math.round(duration * fps));
  const zoomExpr = `if(lte(on,1),${entry.motion.zoomStart.toFixed(3)},zoom+${((entry.motion.zoomEnd - entry.motion.zoomStart) / frames).toFixed(6)})`;
  const xExpr =
    entry.motion.xMode === "left"
      ? `0+${chatTemplate.panPixels}*on/${frames}`
      : entry.motion.xMode === "right"
        ? `iw-iw/zoom-${chatTemplate.panPixels}*on/${frames}`
        : `(iw-iw/zoom)/2`;
  const yExpr =
    entry.motion.yMode === "top"
      ? `0`
      : entry.motion.yMode === "bottom"
        ? `ih-ih/zoom`
        : `(ih-ih/zoom)/2`;

  return `[${index}:v]scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height},zoompan=z='${zoomExpr}':x='${xExpr}':y='${yExpr}':d=${frames}:s=${width}x${height}:fps=${fps},format=yuv420p[v${index}]`;
}

function buildOverlayEnable(entry, chatTemplate) {
  const escapedText = escapeDrawtext(entry.overlayText);
  return `text='${escapedText}':fontcolor=white:fontsize=${chatTemplate.overlayFontSize}:borderw=3:bordercolor=black:x=(w-text_w)/2:y=${chatTemplate.overlayY}:enable='between(t,${entry.start.toFixed(2)},${entry.end.toFixed(2)})'`;
}

async function probeDuration(filePath) {
  const result = await runCommand("ffprobe", [
    "-v",
    "error",
    "-show_entries",
    "format=duration",
    "-of",
    "default=noprint_wrappers=1:nokey=1",
    filePath
  ]);

  return Number.parseFloat(result.trim());
}

async function countMediaFiles(dirPath) {
  const files = await listMediaFiles(dirPath);
  return files.length;
}

async function listMediaFiles(dirPath) {
  try {
    const entries = await readdir(dirPath);
    return entries
      .filter((entry) => mediaExtensions.test(entry))
      .map((entry) => join(dirPath, entry))
      .sort();
  } catch {
    return [];
  }
}

async function writeConcatList(filePath, paths) {
  const content = paths.map((filePathItem) => `file '${filePathItem.replaceAll("'", "'\\''")}'`).join("\n");
  await writeFile(filePath, `${content}\n`, "utf8");
}

async function pathExists(targetPath) {
  try {
    await access(targetPath, constants.F_OK);
    return true;
  } catch {
    return false;
  }
}

async function commandExists(command) {
  try {
    await runCommand("which", [command]);
    return true;
  } catch {
    return false;
  }
}

function resolvePath(targetPath) {
  return targetPath.startsWith("/") ? targetPath : resolve(rootDir, targetPath);
}

function getTemplateType(item) {
  if (item.template === "chat-images" || (Array.isArray(item.images) && item.images.length > 0)) {
    return "chat-images";
  }

  return "clip-pack";
}

function escapeFilterPath(filePath) {
  return filePath.replaceAll("\\", "\\\\").replaceAll(":", "\\:").replaceAll("'", "\\'");
}

function escapeDrawtext(text) {
  return text.replaceAll("\\", "\\\\").replaceAll(":", "\\:").replaceAll("'", "\\'").replaceAll("%", "\\%");
}

async function runCommand(command, args) {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(command, args, { cwd: rootDir });
    let stdout = "";
    let stderr = "";

    child.stdout.on("data", (chunk) => {
      stdout += String(chunk);
    });

    child.stderr.on("data", (chunk) => {
      stderr += String(chunk);
    });

    child.on("error", (error) => {
      rejectPromise(error);
    });

    child.on("close", (code) => {
      if (code === 0) {
        resolvePromise(stdout);
        return;
      }

      rejectPromise(new Error(stderr || `${command} exited with code ${code}`));
    });
  });
}
