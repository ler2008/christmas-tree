# NOËL · 粒子光效圣诞树

> 一棵会呼吸、会发光、也会“看”你的 3D 圣诞树。  
> 上传照片，让回忆悬浮在粉色星光里；张开手掌把圣诞树打成星尘，握拳让它重新聚拢，再用手把照片隔空抓下来。

![NOËL 粒子圣诞树预览](docs/preview.jpg)

这是一个以 **Three.js + MediaPipe Hand Landmarker** 为核心的交互式 Web 体验。项目 fork 自 [yftan/christmas-tree](https://github.com/yftan/christmas-tree)，在原作“手势 + 照片云”的基础上重构了渲染、照片交互和状态机：

- **Tree / Scatter 双状态**：每个粒子保存树形与星尘两组坐标；GSAP 只驱动一个 `uMorph` 标量，GPU 在顶点着色器里完成 1.4 万粒子的迁移。
- **隔空抓取**：食指指尖映射到 NDC，Raycaster 命中照片后捏合锁定；照片沿“相机前平面”跟随手指，松手保留位置、速度惯性并缓动面向相机。
- **手势状态机**：`NONE / OPEN / FIST` 三种核心状态，`OPEN` 打散、`FIST` 合拢，横向移动旋转，捏合只处理照片；抓取期间其他手势被锁定，避免误触。

- Fork 仓库：[ler2008/christmas-tree](https://github.com/ler2008/christmas-tree)
- 参考项目：[yftan/christmas-tree](https://github.com/yftan/christmas-tree)（156 stars）
- 视觉灵感：[electronicminer/gesture-Christmas_tree-3d_with_photo](https://github.com/electronicminer/gesture-Christmas_tree-3d_with_photo)（125 stars）

---

## 直接使用的网页版

公网地址：**https://ler2008.github.io/christmas-tree/**

手机和电脑都可以直接打开这个地址；右上角新增了「分享」按钮，手机会调起系统分享面板，桌面端会复制链接。摄像头/手势需要 HTTPS 或 localhost，GitHub Pages 已经满足。第一次点「手势」时浏览器会请求摄像头权限，允许后才会启动识别。

仓库里 `main` 保存完整源码和 `web/` 静态目录，`gh-pages` 保存线上发布版本；修改 `web/` 后重新发布到 `gh-pages` 即可更新公网页面。

如果只想在本机使用，也可以双击 `web/启动网页.bat`：

1. 双击 `web/启动网页.bat`
2. 浏览器会自动打开 `http://127.0.0.1:4173/`
3. 使用期间保持命令行窗口开启

`web/index.html` 是单 HTML 入口，CSS 与应用 JS 已内联；手势模型、WASM、字体和默认音乐作为本地资源随目录一起加载。摄像头和 MediaPipe Worker 必须通过 `localhost` 访问，**不能直接双击 `index.html`**。

---

## 功能

- **粒子圣诞树**：7 条螺旋光带 + 锥体体积粒子，桌面端约 1.4 万粒子；单次 `THREE.Points` 绘制。
- **星尘模式**：张开手掌打散、握拳合拢，两个状态间平滑迁移，星尘状态有差速旋涡与自由浮动。
- **发光相框**：Shader 绘制圆角发光边框，照片从中心缓动飞入，轻微上下漂浮。
- **隔空抓取**：指尖光标 → Raycaster → 捏合锁定 → 跟随手指 → 松手惯性停留。
- **凝望模式**：鼠标点击照片仍会放大到镜头前；`Esc` 或点击空白返回。
- **氛围层**：树顶星芒、星空、飘雪、地面光斑、体积雾光、`UnrealBloomPass` 后处理。
- **本地照片**：手机可从相册或相机添加，桌面端支持多选 JPG / PNG / WebP / AVIF；浏览器内生成纹理，不上传服务器。
- **音乐**：默认 96 秒原创免版税氛围曲 `Time Machine (Noël ambient edition)`；支持播放/暂停、进度、音量、本地音频上传。
- **响应式**：1440 / 1024 / 768 / 390 / 320 宽度均已完成布局检查。
- **本地优先**：字体、WASM、模型、默认音乐全部在 `public/` 内，运行时不依赖 CDN。

![星尘模式](docs/scatter.jpg)

---

## 从源码开发

如果只是想打开网页，直接用上面的 `web/启动网页.bat` 即可；下面是从源码启动的方式。

环境要求：Node.js 20+，推荐 Chrome / Edge（WebGL2、Worker、`createImageBitmap`）。

```bash
npm install
npm run dev
```

打开 `http://127.0.0.1:5173/`。

生产构建：

```bash
npm run build
npm run preview
```

也可以使用 pnpm：

```bash
pnpm install
pnpm dev
pnpm build
```

> 摄像头必须在 **HTTPS** 或 **localhost** 下使用。直接双击 `index.html` 以 `file://` 打开时，Vite 模块、模型和媒体资源都会受浏览器安全策略限制，请使用本地服务器。

---

## 目录结构

```text
.
├── web/                          # 可直接运行的静态网页版（无需 Node.js）
│   ├── index.html                # 单 HTML 入口：内联 CSS + 应用 JS
│   ├── hand-worker.js            # 手势识别 Worker
│   ├── vision_bundle.js          # 主线程识别回退包
│   ├── audio/                    # 默认音乐
│   ├── fonts/                    # 本地字体
│   ├── mediapipe/                # 本地模型 + WASM
│   └── 启动网页.bat              # 本地 HTTP 启动脚本
├── index.html                    # 开发入口：上传、音乐、摄像头、凝望、手势图例
├── src/
│   ├── main.js                   # 入口：控制器装配、UI 事件、手势映射
│   ├── config.js                 # 树、照片、Bloom、音频、手势阈值
│   ├── styles.css                # 视觉系统、响应式、摄像头面板
│   └── core/
│       ├── scene.js              # 渲染器、相机、Bloom、逐帧更新
│       ├── ParticleTree.js       # 树/星尘双地址、uMorph、GSAP 切换
│       ├── atmosphere.js         # 星空、雪、地面光斑、雾光、树顶星
│       ├── PhotoInteraction.js   # 照片纹理、相框、Raycaster、抓取/释放
│       ├── audio.js              # 预取、播放/暂停、进度、上传
│       ├── GestureController.js  # MediaPipe 状态机、NDC、抓取事件
│       └── gesture-worker.js     # 独立识别线程（CPU delegate）
├── public/                       # 源码构建使用的公开资源
│   ├── audio/time-machine.mp3    # 原创免版税氛围曲（可替换）
│   ├── fonts/                    # 本地 Cormorant Garamond + Manrope
│   └── mediapipe/
│       ├── hand_landmarker.task  # 本地 Hand Landmarker 模型
│       └── wasm/                 # 本地 tasks-vision WASM
├── scripts/generate_audio.py     # 默认音乐生成脚本
├── docs/                         # 预览图
└── vite.config.js
```

> `node_modules/` 和 `dist/` 是开发依赖与构建缓存，本次已清理。需要继续开发时执行 `npm install`，构建时执行 `npm run build` 即可重新生成。

---

## 核心逻辑架构

```text
index.html / styles.css
        │
        ▼
     main.js
        ├── ChristmasScene (scene.js)
        │     ├── ParticleTree (ParticleTree.js)
        │     │     └── uMorph: tree ↔ scatter，单个 Points draw call
        │     ├── atmosphere.js
        │     └── EffectComposer + UnrealBloomPass
        ├── PhotoInteraction (PhotoInteraction.js)
        │     ├── 指尖 NDC → Raycaster
        │     ├── 捏合抓取 → 相机前平面跟随
        │     └── 松手 → 惯性 + Billboard 缓动
        ├── AudioManager (audio.js)
        └── GestureController (GestureController.js)
              ├── Web Worker: Hand Landmarker
              ├── 状态机 + 捏合布尔
              └── onHand(ndc) / onGesture(grabstart|grabend|...)
```

### 1. 粒子树：两个地址 + 一个标量

`src/core/ParticleTree.js` 为每个粒子写入两组坐标：

```js
position  = [cos(treeAngle) * treeRadius, baseY + t * height, sin(...)]
aScatter  = [cos(scatterAngle) * scatterRadius, scatterY, sin(...) * 0.82]
```

顶点着色器只做一次 `mix`：

```glsl
vec3 p = mix(position, aScatter, uMorph);
```

GSAP 不逐个修改 14k 个顶点，而是修改一个 uniform：

```js
gsap.to(material.uniforms.uMorph, {
  value: target,          // tree: 0, scatter: 1
  duration: 1.9,
  ease: 'power3.inOut',
});
```

因此：

- 切换只产生一个 GPU 插值因子，没有 CPU 遍历 `BufferAttribute` 的开销。
- 星尘状态额外叠加差速绕 Y 旋转、正弦漂浮和轻微尺寸放大。
- 树本身仍是 **1 个 `THREE.Points` draw call**。

### 2. 照片抓取：NDC、Raycaster 与相机前平面

食指指尖 landmark 8 来自 MediaPipe；因为预览是镜像的，NDC 映射为：

```js
ndc.x = 1 - 2 * landmark.x;   // 镜像后 0..1 → -1..1
ndc.y = 1 - 2 * landmark.y;   // 图像 y 向下 → WebGL y 向上
```

抓取流程：

1. `GestureController` 在识别帧中输出 `onHand({ ndc, pinching })`；
2. `PhotoInteraction` 以 NDC 更新指尖光标，并用 `Raycaster` 检测相框；
3. 捏合开始时调用 `beginGrab(ndc)`，锁定命中的照片与初始相机距离 `grabDistance`；
4. 抓取期间把 NDC 反投影到“距相机 `grabDistance` 的平面”，得到目标世界坐标；
5. 渲染帧用指数阻尼把照片拉向目标，照片始终 Billboard 面向相机；
6. 松手时把抓取速度衰减后写入 `freeVelocity`，照片继续轻微滑行，停留后保持面向相机。

```js
// 相机前平面上的目标点
const v = new THREE.Vector3(ndc.x, ndc.y, 0.5).unproject(camera);
const dir = v.sub(camera.position).normalize();
const target = camera.position.clone().addScaledVector(dir, grabDistance);
```

抓取期间 `main.js` 直接忽略 `rotate / scatter / gather`，直到 `grabend`，实现“抓取优先级最高”。

![隔空抓取](docs/grab.jpg)

### 3. 手势状态机

`GestureController` 每秒最多识别约 14 次（`detectIntervalMs: 72`），相机流降到 480×360，识别在 Web Worker 的 CPU delegate 中执行；渲染循环不等待识别结果。

核心状态：`NONE / OPEN / FIST`，独立布尔：`pinching`。没有点赞、没有 V 手势。

| 手势 | 判定 | 动作 |
|---|---|---|
| ✋ `OPEN` | 四指伸直 ≥ 4 | 粒子打散为星尘 |
| ✊ `FIST` | 伸直手指 ≤ 1 | 星尘重新聚拢成圣诞树 |
| ↔ 手部横移 | 任意非捏合手型，掌心中点横向位移 | 旋转当前形态（树或星尘） |
| 🤏 `pinch` | 拇指/食指距离 / 手掌尺寸 < 0.36，且满足抓取条件 | 开始抓取；松开 → `grabend` |

防误判：

- 握拳也会让拇指和食指靠近，所以捏合还要求“有其他手指伸直”或“食指指尖离掌根足够远”，并设置了拇指离掌根的最小距离。
- 抓取期间状态自动静音，不会在拖照片时误触发打散或合拢。
- 抓取结束有 460ms 动作抑制，防止松手瞬间的状态跳变引发误操作。
- 手指伸直使用关节夹角判断，而不是离手腕的距离；手旋转时更稳定。

### 4. 帧率无关的动画

- 所有逐帧位移使用 `dt` 与指数阻尼：`1 - Math.exp(-lambda * dt)`。
- GSAP 自身按时间轴推进，不依赖帧率。
- 照片漂浮、惯性、Billboard slerp 均使用 render loop 的 `delta time`。
- 手势识别与渲染解耦：Worker 负责识别，主线程只消费最近一次 NDC/状态。

### 5. 音乐

`src/core/audio.js`：

- 默认音乐通过 `fetch` 预取为 Blob，再交给 `<audio>`，避免媒体 Range 请求产生的 `ERR_ABORTED` 噪音。
- 必须在用户点击后播放；这是浏览器的自动播放策略。
- 上传本地音频会立即替换默认曲目并播放。

---

## 修改指南

### 替换默认音乐为你自己的 Time Machine

`public/audio/time-machine.mp3` 是一首 **原创、免版税的 96 秒氛围曲**，由 `scripts/generate_audio.py` 生成，并非某首已发行歌曲的录音。

如果你拥有某首 Time Machine 录音的使用权：

1. 覆盖 `public/audio/time-machine.mp3`；
2. 或直接在页面里点击音乐旁的「上传」按钮，本地播放，不会上传到任何服务器。

### 调整参数

`src/config.js`：

```js
tree: { height: 9.4, baseRadius: 3.28, turns: 5.65, arms: 7 }
photos: { maxDesktop: 8, maxMobile: 6 }
bloom: { strength: 0.68, radius: 0.52, threshold: 0.86 }
gestures: { detectIntervalMs: 72, pinchOn: 0.36, rotateSensitivity: 7.6 }
```

树的粉/金/白配色在 `src/core/ParticleTree.js` 的 `PALETTE` 中调整；抓取容差在 `PhotoInteraction.pickNearestByScreen()`。

### 摄像头

点击右上角「手势」或 hero 区域「用手势控制」。首次会请求摄像头权限，然后加载本地模型；右下角出现半透明预览。

- 食指悬停在照片上 → 出现发光准星；
- 拇指与食指捏合 → 抓取；
- 松开 → 照片留在原地并惯性滑行；
- 点击预览关闭按钮或再次点击「手势」释放摄像头。

---

## 性能与安全

- 桌面 DPR 上限 2，移动端 1.8；移动端 Bloom 强度更低。
- 粒子树、雪、星空、地面各自是独立 `Points`；照片每张 2 个 mesh。
- 手势识别在 Worker 中执行，不占用主线程渲染；识别循环与渲染循环解耦。
- 抓取命中检测只在渲染帧做 8 个照片平面 Raycaster，成本可忽略。
- 所有照片在浏览器本地处理；摄像头画面只用于本地手势识别，不录制、不上传。
- 运行时没有 CDN 依赖，字体/音乐/模型/WASM 都在本地 `public/` 中。

---

## 已验证 / 未验证

已在本地使用 Playwright + Microsoft Edge（headless，SwiftShader）和 DSH 浏览器验证：

- 1440×900、1024×768、768×1024、390×844、320×568 均无横向溢出，主要 UI 不重叠；
- 页面加载无 console error、无失败请求；
- 照片上传、示例照片替换、相框凝望、`Esc` 返回、默认音乐播放、音频上传、拖动旋转、滚轮缩放均通过；
- MediaPipe Worker 在开发服务器与生产构建下均成功加载；
- `OPEN / FIST / pinch` 的分类函数通过合成关键点测试；
- 状态机 → `ParticleTree` 打散/合拢、手部横移 → 旋转、`pinch` → `beginGrab` → 跟随 → 松手释放的链路通过事件注入测试；
- 抓取照片沿指尖 NDC 移动、释放后保留位置并保持 Billboard 朝向；
- **真实摄像头校准**：在可见 Edge 窗口中（不保存视频）确认 `OPEN` 连续 57 帧全部识别，`FIST` 42/57 帧识别（其余 15 帧为从张开到握拳的过渡），捏合单独测试中产生 23 个有效抓取帧；手指伸直判定已从“离手腕距离”改为“关节夹角”，避免手旋转时误判；
- 已按最新要求移除 `VICTORY` 和 `THUMB_UP`：张开只打散、握拳只合拢、横移旋转、捏合只处理照片。

仍建议你本人在真实设备上确认：

- 最终的打散 / 合拢 / 抓取联动手感与阈值；
- 不同机器/浏览器中的 GPU 与摄像头性能差异；
- HTTPS 部署后的摄像头权限流程。

headless CPU 环境下识别约为 5fps，这是 SwiftShader/CPU 测试环境的限制；识别在 Worker 中，渲染循环独立。真实桌面浏览器中通常可达到约 12–15fps（取决于设备）。

---

## 参考与许可

- 原始 fork：[yftan/christmas-tree](https://github.com/yftan/christmas-tree)
- 视觉参考：[electronicminer/gesture-Christmas_tree-3d_with_photo](https://github.com/electronicminer/gesture-Christmas_tree-3d_with_photo)
- [Three.js](https://threejs.org/) · [MediaPipe Tasks Vision](https://ai.google.dev/edge/mediapipe/solutions/vision/hand_landmarker) · [GSAP](https://gsap.com/) · [Vite](https://vite.dev/)

本项目以 MIT License 发布，详见 [LICENSE](LICENSE)。默认音乐为原创免版税素材；示例照片为运行时生成的抽象占位图，上传真实照片后自动替换。
