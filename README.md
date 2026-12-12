# 🎄 手势控制 3D 粒子圣诞树

<div align="center">

**用摄像头手势控制的交互式 3D 粒子圣诞树** — 握拳聚合、张开散开、移动旋转，1 / 2 / 3 根手指切换主题、飘雪与烟花。

<br />

[在线体验](https://jason195421.github.io/gesture-christmas-tree/) ·
[使用说明](#-使用说明) ·
[快速开始](#-快速开始) ·
[在线部署](#-在线部署)

<br />

![Three.js](https://img.shields.io/badge/Three.js-000000?style=for-the-badge&logo=three.js&logoColor=white)
![React](https://img.shields.io/badge/React-20232A?style=for-the-badge&logo=react&logoColor=61DAFB)
![TypeScript](https://img.shields.io/badge/TypeScript-007ACC?style=for-the-badge&logo=typescript&logoColor=white)
![MediaPipe](https://img.shields.io/badge/MediaPipe-FF6F00?style=for-the-badge&logo=google&logoColor=white)
![Vite](https://img.shields.io/badge/Vite-646CFF?style=for-the-badge&logo=vite&logoColor=white)

</div>

---

## 📋 使用说明

> 首次打开点击**开启手势识别**，在浏览器弹窗中**允许摄像头权限**，然后把手举到摄像头前。圣诞树始终通过手势控制。

| 手势 | 操作 | 效果 |
| :---: | :--- | :--- |
| ✊ | 握拳 | 粒子聚合成圣诞树 |
| ✊ | 握拳时移动手掌 | 相对握拳起始位置旋转圣诞树，松手后恢复缓慢自转 |
| 🖐️ | 张开手掌 | 粒子散开成星尘 |
| ☝️ | 伸出 1 根手指（食指） | 切换配色主题 |
| ✌️ | 伸出 2 根手指 | 开启飘雪，再次伸出关闭 |
| 🤟 | 伸出 3 根手指 | 绽放烟花（食指+中指+无名指，或 🤟 拇指+食指+小指均可） |

**界面提示**

- **底部手势引导**：常驻显示 ✊/🖐️/☝️/✌️/🤟 五种手势，当前识别到的手势会高亮，鼠标悬停可看到具体作用。
- **右上角 ⚙ 设置**：一个小而低调的入口，点开后可查看识别结果（手势、置信度、五指伸展度、手部骨架画面）与系统状态（视觉、主题、飘雪），并控制圣诞音乐开关。
- **圣诞音乐**：打开页面会尝试自动播放《Jingle Bells》，可在设置面板中暂停。音乐由 Web Audio 实时合成，无需下载音频文件；若浏览器拦截有声自动播放，则在用户第一次点击 / 触摸页面时（例如点「开启摄像头」）自动接上，按钮会显示「♪ 轻触播放」。切到后台自动静音、回到页面后恢复。

### 📱 手机端（H5）

页面按移动端优先设计，可直接在手机浏览器中打开在线地址使用：

- 使用**前置摄像头**（`facingMode: "user"`），手举到屏幕上方即可识别
- 竖屏下相机自动后退，保证整棵圣诞树完整可见；横屏同样适配
- 适配刘海屏安全区与浏览器地址栏变化；不支持 `100dvh` 时使用百分比高度回退
- 触屏设备自动切换到轻量手部模型、限制渲染分辨率并关闭额外光晕后处理，减少 GPU 与内存占用
- 相机视频使用静音、内联播放，避免 iOS 全屏接管；低电量模式或切回前台后若播放被暂停，可点击**继续识别**恢复
- 根据相机实际画面比例识别手势，兼容浏览器协商出的竖屏与宽屏视频
- 相机权限被拒绝、设备被占用或模型加载失败时会给出具体提示，可直接重试，无需刷新整页
- 手势脚本、WebAssembly 与模型从固定版本的**大陆可用镜像**加载：首选阿里 npmmirror，失败时自动切换到 jsdmirror
- 开启相机时并行预加载所需资源，与权限请求同时进行；移动端使用 Lite 手部模型，桌面使用 Full 模型，页面样式仍随站点构建
- 模型初始化期间显示“首次加载时间较长，请耐心等待”；后续访问可复用浏览器缓存
- ⚠️ 摄像头权限要求 **HTTPS**；GitHub Pages 已满足，本地调试请用 `localhost`
- 建议添加到主屏幕，获得接近原生应用的全屏体验

兼容目标为 **iOS / iPadOS 15+ Safari** 与支持 WebGL 2 的现代 Chrome、Edge、Firefox、Safari。微信等 App 内置浏览器能否开启相机取决于宿主应用；无法授权时请使用 Safari 或系统浏览器打开。相机需要 HTTPS 或本机 `localhost`，手机通过局域网 HTTP 地址访问开发服务器无法开启相机。

兼容性检查包含 Chrome、WebKit、手机横竖屏布局，以及模型加载和推理；桌面 WebKit 测试不能替代 iPhone 真机验证。相关平台要求参见 [WebKit 视频播放策略](https://webkit.org/blog/6784/)、[相机安全上下文要求](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getUserMedia) 与 [Three.js WebGL 2 要求](https://threejs.org/docs/pages/WebGLRenderer)。

---

## ✨ 特性

<details open>
<summary><b>🎨 华丽的视觉效果</b></summary>

- 金色发光粒子系统
- 多层烟花爆炸效果
- 飘雪动画
- 电影级光晕效果（UnrealBloomPass）
- 树顶闪烁星星
- 可开关的圣诞音乐（Web Audio 实时合成《Jingle Bells》，无外部资源）

</details>

<details open>
<summary><b>🎯 强化的手势感知</b></summary>

- 基于「指尖到掌指关节距离 / 手掌尺寸」的尺度无关判定，手远近变化不影响识别
- 引入关节伸直度，手倾斜、侧转时依然稳定
- 修正 4:3 画面 x/y 归一化比例差异
- 指数平滑 + 迟滞确认（切换需连续 5 帧，保持仅需 2 帧），消除手势抖动
- 实时 HUD：识别结果、置信度、五指伸展度，以及可开关的手部骨架预览
- 连续 9 次检测未发现手部后自动复位，树平滑散开；检测间隔会根据设备性能调整

</details>

<details open>
<summary><b>🌲 真实的树形</b></summary>

- 基于 Phyllotaxis（叶序）算法的自然树形
- 指数轮廓，底部宽顶部尖
- 分层结构，清晰的层次感
- 深棕色树干

</details>

<details open>
<summary><b>⚡ 高性能</b></summary>

- 5000+ 粒子流畅运行
- 根据设备性能自动降低渲染分辨率与检测频率
- 优化的物理模拟

</details>

---

## 🚀 快速开始

```bash
# 安装依赖
npm install

# 运行开发服务器（默认 http://localhost:3000）
npm run dev

# 构建生产版本
npm run build

# 类型检查与兼容性回归测试
npm run typecheck
npm test
```

手势资源固定使用 `@mediapipe/hands@0.4.1675469240`，部署产物不再携带模型文件。镜像地址集中在 `components/handTrackingAssets.ts` 的 `HANDS_CDN_ROOTS`：首选 `registry.npmmirror.com`，备用 `cdn.jsdmirror.com`，两者文件内容与 jsDelivr 完全一致，均支持跨域与 `application/wasm`。后续访问可复用浏览器缓存。升级模型版本时需同时更新这两处地址。

---

## 🌐 在线部署

### GitHub Pages（已配置自动部署）

项目已配置 GitHub Actions 自动部署到 GitHub Pages。

1. **启用 GitHub Pages**
   - 进入仓库设置：<https://github.com/jason195421/gesture-christmas-tree/settings/pages>
   - Source 选择 **GitHub Actions**，保存设置
2. **自动部署**
   - 每次推送到 `main` 分支会自动触发部署
   - 部署完成后访问：<https://jason195421.github.io/gesture-christmas-tree/>
   - ⚠️ `vite.config.ts` 中的 `base` 必须与仓库名一致，否则页面会因为找不到 JS/CSS 资源而黑屏
3. **手动触发部署**
   - 在仓库 Actions 标签页选择 "Deploy to GitHub Pages" workflow，点击 "Run workflow"

### 其他部署选项

**Vercel（推荐，更简单）**

1. 访问 [Vercel](https://vercel.com) 并导入 GitHub 仓库
2. 自动检测 Vite 配置，点击部署
3. 完成，获得一个 `*.vercel.app` 域名

**Netlify**

1. 访问 [Netlify](https://www.netlify.com) 并导入 GitHub 仓库
2. Build command: `npm run build`，Publish directory: `dist`
3. 部署完成

---

## 🛠️ 技术栈

| 技术 | 用途 |
| :--- | :--- |
| **Three.js** | 3D 渲染引擎 |
| **React** | UI 框架 |
| **TypeScript** | 类型安全 |
| **WebAssembly**（AssemblyScript） | 粒子物理内核 |
| **MediaPipe Hands** | 手部关键点检测 |
| **Vite** | 构建工具 |

---

## 🎨 视觉效果实现

- **分层树形**：9 层下垂枝叶（按层体积分配密度），而非单纯的圆锥
- **四种粒子角色**：针叶、螺旋灯串（光线沿灯串向上流动）、枝头装饰球（带十字星芒）、环境浮尘
- **光影层次**：粒子由亮核 + 柔和光晕构成，远侧粒子按深度压暗，配合 UnrealBloomPass 形成体积感
- **自然运动**：树形与星尘之间用弹簧阻尼连续过渡，聚合时带旋涡；GPU 端叠加随风摆动
- **背景氛围**：深蓝夜空渐变、1400 颗闪烁星点、树下暖色光池
- **多层烟花**：3 层爆炸效果，450+ 粒子，渐变色彩

---

## 📦 项目结构

```text
gesture-christmas-tree/
├── components/
│   ├── GestureTree.tsx            # 主组件（Three.js + MediaPipe + 界面 HUD）
│   ├── gestureClassifier.ts       # 手势识别：尺度无关判定 + 平滑 + 迟滞状态机
│   ├── christmasMusic.ts          # Web Audio 合成《Jingle Bells》
│   ├── particlePhysics.ts         # 粒子物理：加载并调用 WASM 内核
│   ├── particlePhysics.wasm.ts    # 由 scripts/build-wasm.mjs 生成的内嵌 WASM
│   ├── handTracking.ts           # 原生相机、iOS 播放恢复与串行手势检测
│   └── handTrackingAssets.ts     # 固定版本 CDN 与按设备预加载
├── wasm/
│   └── particle-physics.ts        # 物理内核源码（AssemblyScript → WebAssembly）
├── scripts/
│   └── build-wasm.mjs             # 编译内核并生成内嵌模块
├── tests/compatibility.test.ts   # 相机生命周期、比例适配与物理降级测试
├── App.tsx                        # React 应用入口
├── index.tsx                      # 应用初始化
├── index.html                     # 页面入口
├── index.css                      # 本地编译样式与移动端兼容规则
├── types.ts                       # TypeScript 类型定义
├── vite.config.ts                 # Vite 配置（注意 base 需与仓库名一致）
└── package.json                   # 项目依赖
```

---

## ⚡ 性能说明

- **粒子物理跑在 WebAssembly 里**：`wasm/particle-physics.ts` 用 AssemblyScript 编写，编译产物内嵌为
  `components/particlePhysics.wasm.ts`（约 0.8 KB），无需额外打包插件。该内核加载失败时自动使用 JavaScript 物理实现，
  继续渲染场景；手势识别模型本身仍需要 WebAssembly。
- **零拷贝**：位置 / 速度缓冲区直接分配在 WASM 线性内存中，Three.js 的 `BufferAttribute` 直接读取该内存，每帧无复制、无 GC。
- **稳定后跳帧**：内核返回最大粒子速度，圣诞树完全静止后跳过物理步进与缓冲区上传。
- **修改内核后重新生成**：

  ```bash
  npm run build:wasm
  ```

---

## 📝 许可证

GPL-3.0

## 🙏 致谢

- Three.js 社区
- MediaPipe 团队
