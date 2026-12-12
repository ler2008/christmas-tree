# NOËL · 粒子光效圣诞树

> 一棵会呼吸、会发光、也会“看”你的 3D 圣诞树。  
> 上传照片，让回忆悬浮在粉色星光里；张开手掌把圣诞树打成星尘，握拳让它重新聚拢，再捏合打开树上的金色照片球。

![NOËL 粒子圣诞树预览](docs/preview.jpg)

这是一个以 **Three.js + MediaPipe Hand Landmarker** 为核心的交互式 Web 体验。项目 fork 自 [yftan/christmas-tree](https://github.com/yftan/christmas-tree)，在原作“手势 + 照片云”的基础上重构了渲染、照片交互和状态机：

- **Tree / Scatter 双状态**：每个粒子保存树形与星尘两组坐标；GSAP 只驱动一个 `uMorph` 标量，GPU 在顶点着色器里完成 4.6 万粒子的迁移。
- **金色照片球**：照片嵌在金色 3D 小球里挂在树冠上；捏合后小球展开成 2D 相框，松手收回。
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

- **粒子圣诞树**：粉白锥体体积粒子 + 一条环绕树身的香槟金彩带（半透明金箔带 + 彩带上的闪烁粒子、暖色灯泡），桌面端约 4.6 万粒子、移动端约 2.5 万；单次 `THREE.Points` 绘制。
- **封面艺术字**：主标题是 Great Vibes 手写体 “Merry Christmas”，香槟金渐变描金、外发光与缓慢流转的高光；封面上只保留标题和操作按钮。
- **柔光层**：Bloom 半径加大配合树后暖色光晕与一层呼吸感的 CSS 柔光，粒子边缘由硬点变成带光晕的软点。
- **极光夜空**：黑色背景上叠了三道缓慢漂移的极光帘幕（青绿 → 蓝紫），带竖向光栅、随高度变淡，并避开左侧标题区；手机端自动降到 2 个噪声八度。
- **雪花**：树上嵌着十几片白色六角雪花装饰（缓慢自转、轻微呼吸），空中还有一层较大的旋转雪花缓缓飘落，与细雪颗粒分层。
- **圣诞装饰**：金黄 / 玫瑰 / 珍珠 / 绯红小球随机挂在锥面上；照片球也带金冠、金钩、吊绳与小松针簇，按真实吊坠的方式斜挂在枝条外侧（前后景会随树旋转变化），与普通装饰球同一套材质语言。
- **星尘模式**：张开手掌打散、握拳合拢，两个状态间平滑迁移，星尘状态有差速旋涡与自由浮动。
- **发光相框**：Shader 绘制圆角发光边框，照片从中心缓动飞入，轻微上下漂浮。
- **捏合查看**：指尖光标 → Raycaster 命中金色小球 → 小球展开成 2D 照片 → 松手收回。
- **凝望模式**：鼠标点击金色小球也会展开成 2D 照片；`Esc` 或点击空白返回。
- **氛围层**：树顶星芒、星空、极光、飘雪、地面光斑、体积雾光、`UnrealBloomPass` 后处理。
- **本地照片**：最多 20 张，手机可从相册或相机添加，桌面端支持多选 JPG / PNG / WebP / AVIF；浏览器内生成纹理，不上传服务器。
- **音乐**：默认曲目 `It Came Upon a Midnight Clear` — Kevin MacLeod（incompetech.com），4:25 温馨钢琴与弦乐；支持播放/暂停、进度、音量、本地音频上传。
- **响应式**：1440 / 1024 / 768 / 390 / 320 宽度均已完成布局检查。
- **摄像头授权引导**：权限被拒时弹出分平台步骤（Safari / Chrome / 微信 / 桌面），可一键重试。
- **手势精度**：宽高比校正、伸直度指标、双阈值滞回、捏合确认帧、1€ 滤波光标，并支持 20 秒个人校准（同时导出数据集）。
- **本地优先**：字体、WASM、模型、默认音乐全部在 `public/` 内，运行时不依赖 CDN。

![星尘模式](docs/scatter.jpg)

![金色照片球展开](docs/grab.jpg)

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
│       ├── ribbon.js             # 沿同一螺旋的半透明金箔彩带网格
│       ├── decorations.js        # 锥面上的金/红/珍珠小装饰球
│       ├── snowflakes.js         # 六角雪花：树上装饰 + 空中旋转飘落
│       ├── atmosphere.js         # 星空、极光、雪、地面光斑、雾光、树顶星
│       ├── PhotoInteraction.js   # 金球、照片纹理、Raycaster、展开/收回
│       ├── hand-metrics.js       # 手部指标与分类（宽高比校正 / 伸直度 / 滞回）
│       ├── gesture-calibration.js # 引导校准、阈值拟合、数据集导出
│       ├── audio.js              # 预取、播放/暂停、进度、上传
│       ├── GestureController.js  # MediaPipe 状态机、NDC、查看事件
│       └── gesture-worker.js     # 独立识别线程（CPU delegate）
├── public/                       # 源码构建使用的公开资源
│   ├── audio/midnight-clear.mp3    # 默认曲目（可替换）
│   ├── fonts/                    # 本地 Cormorant Garamond + Manrope + Great Vibes
│   └── mediapipe/
│       ├── hand_landmarker.task  # 本地 Hand Landmarker 模型
│       └── wasm/                 # 本地 tasks-vision WASM
├── scripts/build-web.mjs         # 把 dist/ 打包成单文件 web/index.html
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
        │     │     ├── uMorph: tree ↔ scatter，单个 Points draw call
        │     │     └── ribbon.js: 同一条螺旋上的金箔彩带
        │     ├── atmosphere.js (aurora / snow / haze / star / backdrop)
        │     ├── snowflakes.js (雪花装饰 + 旋转飘雪)
        │     └── EffectComposer + UnrealBloomPass
        ├── PhotoInteraction (PhotoInteraction.js)
        │     ├── 指尖 NDC → Raycaster
        │     ├── 捏合 → 金球展开成 2D 照片
        │     └── 松手 → 收回金球 + Billboard 缓动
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

GSAP 不逐个修改 30k 个顶点，而是修改一个 uniform：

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

### 2. 金色照片球：NDC、Raycaster 与展开

食指指尖 landmark 8 来自 MediaPipe；因为预览是镜像的，NDC 映射为：

```js
ndc.x = 1 - 2 * landmark.x;   // 镜像后 0..1 → -1..1
ndc.y = 1 - 2 * landmark.y;   // 图像 y 向下 → WebGL y 向上
```

查看流程：

1. `GestureController` 在识别帧中输出 `onHand({ ndc, pinching })`；
2. `PhotoInteraction` 以 NDC 更新指尖光标，并用 `Raycaster` 检测金色小球；
3. 捏合开始时调用 `beginGrab(ndc)`，命中的小球执行 `open 0 → 1`：
   - 金球缩到 0；
   - 2D 相框从球内展开到 1.5×；
   - 相框移动到镜头前并 BillBoard 面向相机；
4. 松开捏合 → `endGrab()`：2D 相框收拢回金球，金球回到树枝挂点；
5. 鼠标点击金球走同一套展开逻辑，`Esc` 或点击空白收回。

```js
// 命中照片球后，用 GSAP 驱动一个 open 标量
gsap.to(photo, {
  open: 1,
  duration: 0.95,
  ease: 'back.out(1.25)',
});
```

展开期间 `main.js` 直接忽略 `rotate / scatter / gather`，直到 `grabend`，实现“查看优先级最高”。

![捏合查看照片](docs/grab.jpg)

### 3. 手势状态机

`GestureController` 每秒最多识别约 20 次（`detectIntervalMs: 50`），相机流请求 640×480、30fps，识别在 Web Worker 的 CPU delegate 中执行；渲染循环不等待识别结果。

核心状态：`NONE / OPEN / FIST`，独立布尔：`pinching`。没有点赞、没有 V 手势。

| 手势 | 判定 | 动作 |
|---|---|---|
| ✋ `OPEN` | 四指伸直度都高于开口阈值 | 粒子打散为星尘 |
| ✊ `FIST` | 四指伸直度都低于握拳阈值，且拇指没有外翘 | 星尘重新聚拢成圣诞树 |
| ↔ 手部横移 | 任意非捏合手型，掌心中点横向位移超过死区 | 旋转当前形态（树或星尘） |
| 🤏 `pinch` | 拇指/食指距离 / 手掌宽度低于阈值，**且食指未弯** | 展开金色照片球；松开 → `grabend` |

精度设计（`src/core/hand-metrics.js`）：

- **按宽高比校正**：MediaPipe 的 x/y 是分别按画面宽、高归一化的，4:3 与 16:9 相机会把手“压扁”。所有距离先换算成等比坐标再计算。
- **伸直度用“指尖跨度 / 指节总长”**：1.0 表示完全伸直，约 0.5 表示完全握起；与手掌朝向、离镜头远近无关，比单纯看夹角更不容易被透视带偏。
- **进入/保持双阈值 + 帧确认 + 最小停留时间**：状态要连续 3 帧成立才切换，切换后 220ms 内不再改；避免在阈值边缘抖动。
- **捏合=指尖靠近 + 食指不弯**（`isPinchContact`）：只看拇指和食指这一对。真实采集里，确认过的捏合（202 帧、连续保持 6.3 秒）食指伸直度 0.842–0.954、指尖距离 0.256–0.315；真实握拳 279 帧食指 0.450–0.628、指尖 0.215–0.471——**只看指尖距离时分不开（握拳也会合上），加上食指这一条后捏合命中 100%、握拳误判 49.5%→0%**。进入用双条件，松开只看指尖分开（捏着的时候食指会自然微弯，否则照片会自己掉下来），开关带 0.40/0.60 的宽滞回 + 3 帧释放确认。
- **指标级平滑 + 1€ 滤波光标**：只平滑标量指标（不对 3D 点做低通），静止时稳定、快速移动时不拖影。
- **可校准**：见下一节，用你自己的手型离线拟合阈值。

防误判：

- 查看照片期间状态自动静音，不会在展开照片时误触发打散或合拢。
- 查看结束有 460ms 动作抑制，防止松手瞬间的状态跳变引发误操作。
- 校准过程中同样静音，跟着提示做动作不会打散树。
- 抓取还有一层几何约束：只有光标落在金色小球上才会展开照片（`gallery.beginGrab`），空手捏合不会有任何反应。

#### 手势校准（同时采集数据集）

摄像头面板左上角的「校准」按钮会启动 5 段引导采样，约 20 秒：张开手掌 → 握拳 → 捏合 → 左右移动 → 保持不动。**每个动作先有 1.4 秒准备停顿，停顿期间不采样**，只在姿势摆好后录 2.6 秒：

- 用你自己的数据拟合进入/保持阈值、捏合开关阈值、旋转死区，写入 `localStorage`（`noel.gesture.calibration.v1`）并立即生效；
- 拟合量与判别量一致（张开用最弯指的 `straightMin`、握拳用最直指的 `straightMax`），并取分位数（p25 / p75 / p15）而非中位数，这样即使提前松手也不会把阈值带偏；捏合的食指门限只在真的捏到过的帧里拟合，没捏到就保留默认；
- 点「导出数据」可下载 `noel-gesture-<时间>.json`（含原始帧样本与拟合结果），数据只在本地，不上传。

把导出的 JSON 发回来，就可以据此继续收紧默认阈值。

### 4. 帧率无关的动画

- 所有逐帧位移使用 `dt` 与指数阻尼：`1 - Math.exp(-lambda * dt)`。
- GSAP 自身按时间轴推进，不依赖帧率。
- 照片球漂浮、展开/收起、Billboard slerp 均使用 render loop 的 `delta time`。
- 手势识别与渲染解耦：Worker 负责识别，主线程只消费最近一次 NDC/状态。

### 5. 音乐

`src/core/audio.js`：

- 默认音乐通过 `fetch` 预取为 Blob，再交给 `<audio>`，避免媒体 Range 请求产生的 `ERR_ABORTED` 噪音。
- 必须在用户点击后播放；这是浏览器的自动播放策略。
- 上传本地音频会立即替换默认曲目并播放。

---

## 修改指南

### 替换默认音乐

`public/audio/midnight-clear.mp3` 是 Kevin MacLeod 的 `It Came Upon a Midnight Clear`（钢琴 / 小提琴 / 英国管，78 BPM，4:25），来自 incompetech.com，采用 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) 许可；署名信息已显示在页面播放器里。

如果你要换掉它：

1. 覆盖 `public/audio/midnight-clear.mp3`；
2. 或直接在页面里点击音乐旁的「上传」按钮，本地播放，不会上传到任何服务器。

### 调整参数

`src/config.js`：

```js
tree: { height: 9.5, baseRadius: 3.55, turns: 5.65 }
photos: { maxDesktop: 20, maxMobile: 20 }
bloom: { strength: 0.42, radius: 0.55, threshold: 1.0 }
aurora: { intensityDesktop: 0.66, intensityMobile: 0.56 }
gestures: { detectIntervalMs: 50, camera: { width: 640, height: 480, frameRate: 30 }, cooldownMs: 900 }
```

树的粉/白配色在 `src/core/ParticleTree.js` 的 `TREE_PALETTE` 中调整；彩带宽度与金箔色在 `ribbonWidth` 与 `ribbon.js` 的片元着色器里；极光帘幕位置/色相在 `atmosphere.js` 的 `auroraFragment`；雪花尺寸/数量在 `snowflakes.js`。

照片球的吊绳长度、球体大小、外倾角度与朝向权重在 `PhotoInteraction.js` 顶部：`HANG_LENGTH / ORB_PROUD / HANG_TILT / ORB_SCALE_FACTOR / ORB_FACE_BIAS`。其中 `ORB_FACE_BIAS` 越小越接近“照片朝树外、随树旋转”，越大越朝向镜头；当前 0.75 是透视与可读性之间的折中。

小球命中容差在 `PhotoInteraction.pickNearestByScreen()`。

### 摄像头

点击右上角「手势」或 hero 区域「用手势控制」。首次会请求摄像头权限，然后加载本地模型；右下角出现半透明预览。

- 食指悬停在照片上 → 出现发光准星；
- 拇指与食指捏合 → 展开金色照片球；
- 松开 → 照片收回成小球并回到树上；
- 点击预览关闭按钮或再次点击「手势」释放摄像头。

---

## 性能与安全

- 桌面 DPR 上限 2，移动端 1.8；移动端 Bloom 强度更低。
- 粒子树一次 `THREE.Points` 绘制 4.6 万（桌面）/ 2.5 万（移动）个点；单点着色器只是圆形光晕，没有额外纹理采样。
- 彩带是 720×2 段的单个加色网格（约 2.9k 三角形），与粒子共用同一螺旋参数；打散时随 `uOpacity` 一起淡出。
- 极光是贴在相机前 30 单位的一整块屏幕四边形（`depthTest:false`、`renderOrder:-9`），始终位于树后；噪声八度桌面 4 / 手机 2，避免移动端每像素过载。
- 雪花装饰是 16 个精灵，飘雪是另一层 `Points`（桌面 44 / 手机 26 片），轮换与漂移都在顶点/片元里完成，没有额外 CPU 计算。
- 粒子树、雪、星空、地面各自是独立 `Points`；照片每张 2 个 mesh。
- 手势识别在 Worker 中执行，不占用主线程渲染；识别循环与渲染循环解耦。
- 命中检测只在渲染帧做最多 20 个金色小球 Raycaster，成本可忽略。
- 所有照片在浏览器本地处理；摄像头画面只用于本地手势识别，不录制、不上传。
- 运行时没有 CDN 依赖，字体/音乐/模型/WASM 都在本地 `public/` 中。

---

## 已验证 / 未验证

已在本地使用 Playwright + Microsoft Edge（headless，SwiftShader）和 DSH 浏览器验证：

- 1440×900、1024×768、768×1024、390×844、320×568 均无横向溢出，主要 UI 不重叠；
- 页面加载无 console error、无失败请求；
- 照片上传（一次 20 张）、示例照片替换、相框凝望、`Esc` 返回、默认音乐播放、音频上传、拖动旋转、滚轮缩放均通过；
- 20 个照片球在 1440×900 与 390×844 下全部落在视口内，球心最近间距 1.13 / 0.96（球体直径约 0.9），不互相穿插；
- MediaPipe Worker 在开发服务器与生产构建下均成功加载；
- `OPEN / FIST / pinch` 的分类函数通过合成关键点测试；
- 状态机 → `ParticleTree` 打散/合拢、手部横移 → 旋转、`pinch` → `beginGrab` → 跟随 → 松手释放的链路通过事件注入测试；
- 照片球挂在树冠上，捏合展开成 2D、松手收回；球体朝向为 3D 树坐标（非平面贴屏），树旋转时球面与照片窗会正确透视变化；
- **真实摄像头两轮采集**（640×480，本人左手，均不保存视频）：第一轮 851 帧、识别率 92.1%，`OPEN` 168/168、`FIST` 109/168（其余为动作切换瞬间）；加入 1.5 秒准备停顿后第二轮 876 帧、识别率 95.8%，`OPEN` 168/168、`FIST` 168/168、`MOVE/STILL` 全部为 `OPEN`，捏合窗口无一帧被判成张开或握拳；
- 采集还推翻了一个旧假设并修正了一个新结论：捏合的“深度门限”（捏合点必须在掌根前方）实测方向反了（0.6 档通过率握拳 83%、真捏合 71%），已删除；随后用带屏上反馈的「捏合练习」采到 202 帧用户亲自确认的捏合，才发现**捏合与握拳靠“食指是否伸直 + 指尖距离”可以干净分开**（此前判断「几何上不可分」用的那批帧并不是真捏合，已更正）。最终代码在全部真实数据上：捏合召回 202/202，握拳误触发 0/279，张开/移动/静止误触发 0/1056，张开/握拳状态判定 588/591；
- 已按最新要求移除 `VICTORY` 和 `THUMB_UP`：张开只打散、握拳只合拢、横移旋转、捏合只处理照片；
- 本轮改动（彩带 / 雪花 / 极光 / 悬挂照片球）在 1280×800、768×1024、390×844 三档截图确认：金色彩带沿树身连续缠绕、雪花分层不遮挡标题、极光只在树后出现、照片球带金冠与吊绳垂落；
- headless Chromium 中实测约 60–67 fps（1280×800、DPR 1），加入极光与彩带后未见掉帧。

手势分类另有 `scripts/test-hand-metrics.mjs` 的合成手型回归：张开 / 握拳 / 指点 / 捏合、5 种旋转、3 种尺度、3 种画面宽高比，以及校准阈值拟合（含「张开与握拳很接近」的紧手型、「提前松手」的采样习惯、拟合量必须取 `straightMin`/`straightMax`），共 48 项断言，运行 `node scripts/test-hand-metrics.mjs` 可复跑。

`tools/capture/` + `scripts/capture-server.mjs` + `scripts/analyze-capture.mjs` 是本轮用于采集真实数据的本地工具（`node scripts/capture-server.mjs` 后打开 `http://127.0.0.1:4180/`），样本落在 `captures/`（已加入 `.gitignore`，不随仓库发布）。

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
- 字体：[Cormorant Garamond](https://fonts.google.com/specimen/Cormorant+Garamond) · [Manrope](https://fonts.google.com/specimen/Manrope) · [Great Vibes](https://fonts.google.com/specimen/Great+Vibes)（SIL OFL 1.1，许可证随字体放在 `public/fonts/great-vibes-OFL.txt`）

本项目以 MIT License 发布，详见 [LICENSE](LICENSE)。默认音乐 `It Came Upon a Midnight Clear` 由 Kevin MacLeod 创作，来自 incompetech.com，采用 CC BY 4.0 许可，页面播放器中保留了作者署名；示例照片为运行时生成的抽象占位图，上传真实照片后自动替换。
