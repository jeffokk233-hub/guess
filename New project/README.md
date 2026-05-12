# 猜词挑战

一个适合移动端演示的猜词挑战原型页面，采用 9:16 竖屏布局，适合在 iPhone 设备上预览。

## 功能说明

- 顶部展示本轮目标词状态
- 显示当前最高相关度
- 显示当前最接近的猜词
- 根据已作答人数自动计算当前轮数
- 底部展示 8 位玩家的猜词内容和相关度

## 本地运行

确保本机已安装 Node.js，然后在项目目录执行：

```bash
npm start
```

启动后访问：

```txt
http://localhost:4173
```

## 部署到 Vercel

这个项目可以直接部署到 Vercel。

### 方式一：通过 GitHub 导入

1. 将项目推送到 GitHub 仓库
2. 登录 Vercel
3. 选择 `Add New Project`
4. 导入该 GitHub 仓库
5. 直接点击 `Deploy`

### 推荐设置

- Framework Preset: `Other`
- Build Command: 留空
- Output Directory: 留空

## 主要文件

- [index.html](/Users/macbook-pro/Documents/New%20project/index.html)
- [src/app.js](/Users/macbook-pro/Documents/New%20project/src/app.js)
- [src/styles.css](/Users/macbook-pro/Documents/New%20project/src/styles.css)
- [vercel.json](/Users/macbook-pro/Documents/New%20project/vercel.json)
