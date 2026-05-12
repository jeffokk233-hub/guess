# Batch Short Video Scaffold

这个目录现在支持两类批量视频：

1. `clip-pack`：口播 + 素材库拼接
2. `chat-images`：3 张聊天截图 + 关键帧动画 + 自动旁白 + 自动字幕

你现在要做的“微热以物换物”更适合第二类。

## 目标工作流

给剪辑同学的动作收敛成两步：

1. 准备 3 张聊天截图
2. 填入解说词

脚本自动完成：

- 调 OpenAI TTS 生成旁白
- 按句子切分字幕
- 按总时长分配 3 张图的镜头时长
- 给每张图套关键帧动画（慢推、轻微平移）
- 生成最终渲染脚本

如果本机装了 `ffmpeg` 和 `ffprobe`，还能直接输出成片。

## 目录结构

```text
video-batch/
  assets/
    bgm/
    packs/
  config/
    default.config.json
    batch.example.json
    chat-images.example.json
  output/
  src/
```

## 必要条件

1. Node.js 18+
2. 环境变量里有 `OPENAI_API_KEY`
3. 如果要直接导出 MP4，需要安装 `ffmpeg` 和 `ffprobe`

## 聊天截图模板怎么用

先参考这个文件：

[chat-images.example.json](/Users/macbook-pro/Documents/New project/video-batch/config/chat-images.example.json)

字段说明：

- `id`：这条视频的唯一编号
- `title`：标题，方便辨认
- `template`：固定填 `chat-images`
- `script`：整段解说词
- `voice`：TTS 音色
- `audioSpeed`：语速微调
- `bgm`：背景音乐文件名，放在 `video-batch/assets/bgm/`
- `images`：3 张聊天截图绝对路径
- `imageCaptions`：每张图上方额外提示文案，可不填
- `chatTemplate`：单条视频的镜头参数覆盖项，可不填

## 执行命令

只检查配置是否合法：

```bash
npm run video:validate -- video-batch/config/chat-images.example.json
```

只生成规划，不真正出片：

```bash
npm run video:plan -- video-batch/config/chat-images.example.json
```

完整生成旁白、字幕和渲染脚本：

```bash
npm run video:build -- video-batch/config/chat-images.example.json
```

输出结果会在：

`video-batch/output/<id>/`

里面会有：

- `audio/`：分句旁白和合成旁白
- `subtitles/`：自动字幕
- `plan/shots.json`：镜头规划
- `plan/render.sh`：最终渲染脚本

## 当前模板的镜头逻辑

`chat-images` 模板默认是：

- 第 1 张图：慢推近景
- 第 2 张图：轻微向右平移
- 第 3 张图：轻微向左平移

同时会根据总旁白时长，自动把 3 张图切成一条完整时间线。

默认参数在：

[default.config.json](/Users/macbook-pro/Documents/New project/video-batch/config/default.config.json)

关键字段：

- `chatTemplate.minImageSeconds`
- `chatTemplate.zoomStart`
- `chatTemplate.zoomEnd`
- `chatTemplate.panPixels`
- `chatTemplate.overlayFontSize`
- `chatTemplate.overlayY`

## 关于“旁白音色必须和样片一致”

这一点目前只完成了“可配置固定音色”，还没有做到“从参考视频克隆同一个音色”。

原因很直接：

- 现有脚本是调用标准 TTS 音色，例如 `alloy`
- 它能稳定批量出片
- 但不能保证和你样片里的真人或特定博主音色完全一致

如果你后面要把“音色一致”也产品化，建议分两种路线：

1. 最稳路线：确认一个平台内可商用的固定 TTS 音色，所有号统一用这一个音色
2. 更像样片的路线：接入支持 voice clone 的供应商，把样片人声做成音色资产，再让这个脚本改调那套接口

也就是说，这个仓库现在已经把“自动剪辑”主链搭好了，但“同样片音色百分百复刻”还需要你们补一层专门的声音供应商。

## 下一步最值得补的 3 个能力

1. 把 JSON 配置改成网页表单，让剪辑同学不用直接改文件
2. 接入更强的字幕排版，比如 ASS 高亮字幕
3. 接入 voice clone 服务，解决“必须同音色”问题
