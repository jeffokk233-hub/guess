import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { createReadStream, existsSync } from "node:fs";
import { extname, join, normalize } from "node:path";

const port = Number(process.env.PORT || 4173);
const root = process.cwd();
const publicDir = join(root, "public");
const srcDir = join(root, "src");

const mimeTypes = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webm": "video/webm",
  ".mp4": "video/mp4"
};

function sendJson(res, code, data) {
  res.writeHead(code, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(data));
}

function resolveStaticPath(urlPath) {
  const clean = normalize(urlPath).replace(/^(\.\.[/\\])+/, "");

  if (clean === "/" || clean === "/index.html") {
    return join(root, "index.html");
  }

  if (clean.startsWith("/src/")) {
    return join(root, clean.slice(1));
  }

  if (clean.startsWith("/assets/")) {
    return join(publicDir, clean.replace("/assets/", "assets/"));
  }

  return join(root, clean.slice(1));
}

async function handleGenerate(req, res) {
  let body = "";

  for await (const chunk of req) {
    body += chunk;
  }

  let payload = {};
  try {
    payload = body ? JSON.parse(body) : {};
  } catch {
    sendJson(res, 400, { error: "Invalid JSON body" });
    return;
  }

  const prompt = payload.prompt?.trim() || "a lively realistic version of the child's sketch";
  const openAiKey = process.env.OPENAI_API_KEY;
  const baseUrl = process.env.OPENAI_BASE_URL || "https://api.openai.com/v1";
  const imageModel = process.env.OPENAI_IMAGE_MODEL || "gpt-image-1";

  if (!openAiKey) {
    sendJson(res, 200, {
      mode: "demo",
      prompt,
      title: "小马正在动起来",
      description: "当前未配置 API Key，已回退到本地演示素材，并通过前端动态场景承接“变真实并动起来”的效果。",
      imageUrl: "/assets/pony-generated.svg"
    });
    return;
  }

  try {
    const imageResponse = await fetch(`${baseUrl}/images/generations`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${openAiKey}`
      },
      body: JSON.stringify({
        model: imageModel,
        size: "1024x1024",
        prompt: `${prompt}. Keep the silhouette and pose from the sketch, realistic lighting, whimsical but believable, centered subject on a clean background.`,
        background: "transparent"
      })
    });

    if (!imageResponse.ok) {
      const errorText = await imageResponse.text();
      throw new Error(errorText);
    }

    const imageJson = await imageResponse.json();
    const b64 = imageJson.data?.[0]?.b64_json;

    if (!b64) {
      throw new Error("No image returned from model");
    }

    sendJson(res, 200, {
      mode: "openai-image",
      prompt,
      title: "AI 已经把线稿转成真实质感",
      description: "当前版本已接上图片生成接口，并用前端动态场景承接“活起来”的展示效果。",
      imageUrl: `data:image/png;base64,${b64}`
    });
  } catch (error) {
    sendJson(res, 200, {
      mode: "fallback",
      prompt,
      title: "本次生成回退到演示素材",
      description: `图片接口调用失败：${String(error.message || error)}`.slice(0, 220),
      imageUrl: "/assets/pony-generated.svg"
    });
  }
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url || "/", `http://${req.headers.host}`);

  if (req.method === "POST" && url.pathname === "/api/generate") {
    await handleGenerate(req, res);
    return;
  }

  if (req.method !== "GET" && req.method !== "HEAD") {
    res.writeHead(405);
    res.end("Method Not Allowed");
    return;
  }

  const filePath = resolveStaticPath(url.pathname);

  if (!existsSync(filePath)) {
    res.writeHead(404);
    res.end("Not Found");
    return;
  }

  const ext = extname(filePath);
  const contentType = mimeTypes[ext] || "application/octet-stream";

  if (ext === ".mp4") {
    res.writeHead(200, { "Content-Type": contentType });
    createReadStream(filePath).pipe(res);
    return;
  }

  const content = await readFile(filePath);
  res.writeHead(200, { "Content-Type": contentType });
  res.end(content);
});

server.listen(port, () => {
  console.log(`Sketch-to-life demo running at http://localhost:${port}`);
});
