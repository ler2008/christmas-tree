# NOËL · 粒子光效圣诞树

> 一棵会呼吸、会发光、也会“看”你的 3D 圣诞树。  
> 上传照片，让回忆悬浮在粉色星光里；张开手掌把圣诞树打成星尘，握拳让它重新聚拢；散开之后照片球会跟着星尘一起转，捏合选一颗，把两根手指分开——只展开那一张照片；捏着移动手，照片一张张翻过去。

![NOËL 粒子圣诞树预览](docs/preview.jpg)

这是一个以 **Three.js + MediaPipe Hand Landmarker** 为核心的交互式 Web 体验。项目 fork 自 [yftan/christmas-tree](https://github.com/yftan/christmas-tree)，在原作“手势 + 照片云”的基础上重构了渲染、照片交互和状态机：

- **Tree / Scatter 双状态**：每个粒子保存树形与星尘两组坐标；GSAP 只驱动一个 `uMorph` 标量，GPU 在顶点着色器里完成 4.6 万粒子的迁移。
- **金色照片球**：照片嵌在金色 3D 小球里挂在树冠上。树散开时这些球会**加入粒子云**，绕同一根轴以同样的角速度旋进星尘；散开状态下捏合选一颗、分开只展开那一张。
- **手势状态机**：`NONE / OPEN / FIST` 三种核心状态，`OPEN` 打散、`FIST` 合拢，横向移动旋转；捏合（拇指食指合上）选照片，捏着横移＝在照片间翻页，“分开”（从捏合把两根手指张开）只展开当前那颗球的那一张。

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
- **星尘模式**：张开手掌打散、握拳合拢，两个状态间平滑迁移；星尘比树形转得更快（角速度 ×1.9，外加差速旋涡与自由浮动），小装饰球会随树一起溶掉，只留粒子与照片球。
- **照片球混入星尘**：20 个球用黄金角螺旋均匀分布在云里（任意张数都重新铺开，4 张也是四面体而不是挤在顶上），绕同一根轴旋转、跟着一起漂，球体在云里放大 1.16 倍并带金色选择环，方便被指尖对准。
- **发光相框**：Shader 绘制圆角发光边框，照片从中心缓动飞入，轻微上下漂浮。
- **捏合选照片**：散开状态下捏合并移动手，准星会吸附到最近的小球（屏幕空间 0.17 NDC 容差 + 粘滞 + 90ms 停留），HUD 显示“07 / 20 · 名字”。照片形态里捏合并横移，**一次捏合只翻一张**：往哪边移就往哪边换，手扫多远都只换这一张，松手再捏才翻下一张。
- **分开只展开一张**：松手时如果指尖真的张开到一整个掌宽（1.0 倍掌宽）并保持两帧，当前选中的那颗球绽成满屏一张照片；握拳收回成小球。
- **凝望模式**：鼠标点击金色小球会在树形态下展开成 2D 照片；`Esc` 或点击空白返回。散开状态点小球＝选中，照片形态里点卡片＝翻开那一张。
- **氛围层**：树顶星芒、星空、极光、飘雪、地面光斑、体积雾光、`UnrealBloomPass` 后处理。
- **本地照片**：最多 20 张，手机可从相册或相机添加，桌面端支持多选 JPG / PNG / WebP / AVIF；浏览器内生成纹理，不上传服务器。删除当前照片：树形态「凝望」时的顶部条「删除」、星尘/照片形态信息条右侧的垃圾桶图标，或键盘 Delete / Backspace，统一先弹确认框（`PhotoInteraction.deletePhoto`）。
- **音乐**：默认曲目 `浆果` — TINY7，4:28；支持播放/暂停、进度、音量、本地音频上传。
- **响应式**：1440 / 1024 / 768 / 390 / 320 宽度均已完成布局检查。
- **摄像头授权引导**：权限被拒时弹出分平台步骤（Safari / Chrome / 微信 / 桌面），可一键重试。
- **手势精度**：宽高比校正、伸直度指标、双阈值滞回、3/5 帧投票、捏合确认帧、松开后 340ms 的“分开”判定（两帧确认）、捏合瞄准用拇指食指中点、1€ 滤波光标，并支持 20 秒个人校准（同时导出数据集）。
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
│       ├── PhotoInteraction.js   # 金球、云/单张照片两套布局、选中与翻页
│       ├── gallery-layout.js     # 云落点（含视口适配）+ 单张照片位姿 + 一次捏合翻一张（纯函数，可单测）
│       ├── aim.js                # 手 → 屏幕的瞄准放大（增益、中心、夹边）
│       ├── hand-metrics.js       # 手部指标、平滑、状态稳定、捏合/分开判定（纯类）
│       ├── gesture-calibration.js # 引导校准、阈值拟合、数据集导出
│       ├── audio.js              # 预取、播放/暂停、进度、上传
│       ├── GestureController.js  # MediaPipe 状态机、NDC、捏合/分开事件
│       └── gesture-worker.js     # 独立识别线程（CPU delegate）
├── public/                       # 源码构建使用的公开资源
│   ├── audio/tiny7-jiangguo.mp3    # 默认曲目《浆果》- TINY7（可替换）
│   ├── fonts/                    # 本地 Cormorant Garamond + Manrope + Great Vibes
│   └── mediapipe/
│       ├── hand_landmarker.task  # 本地 Hand Landmarker 模型
│       └── wasm/                 # 本地 tasks-vision WASM
├── scripts/
│   ├── build-web.mjs             # 把 dist/ 打包成单文件 web/index.html
│   ├── test-hand-metrics.mjs     # 103 项合成手型 + 判定管线 + 布局回归
│   ├── capture-server.mjs        # 本地采集服务（采集页 + MediaPipe 资源）
│   └── analyze-gestures.mjs      # 用同一套纯类回放真实采集数据，打印准确率/延迟
├── tools/capture/                # 独立采集页：5 段校准 / 只练捏合 / 只练分开 / 分段录制 / 自由录制 / 手的边界
├── docs/                         # 预览图
└── vite.config.js
```

> `node_modules/` 是开发依赖（已 gitignore，本机保留以便继续开发），`dist/` 是构建缓存（已清理）。需要重新构建时执行 `npm install && npm run build`。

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
        │     ├── 指尖 / 捏合中点 NDC → 屏幕空间吸附（粘滞 + 90ms 停留）/ Raycaster
        │     ├── cloud / 单张照片两套落点（gallery-layout.js，纯函数）
        │     ├── 捏合 → 选中球并高亮；照片形态里捏合横移 0.08 NDC → 一次捏合翻一张
        │     └── 分开 → 只展开选中的那一张；握拳 → 收回小球
        ├── AudioManager (audio.js)
        └── GestureController (GestureController.js)
              ├── Web Worker: Hand Landmarker
              ├── 状态机（3/5 帧投票）+ 捏合/分开判定（纯类，可离线回放）
              └── onHand(ndc, aimNdc) / onGesture(grabstart|grabend|spread|...)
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

### 2. 金色照片球：NDC、吸附与展开

食指指尖 landmark 8 来自 MediaPipe；因为预览是镜像的，NDC 映射为：

```js
ndc.x = 1 - 2 * landmark.x;   // 镜像后 0..1 → -1..1
ndc.y = 1 - 2 * landmark.y;   // 图像 y 向下 → WebGL y 向上
```

而**捏着的时候**，瞄准点换成拇指尖与食指尖的中点（`pinchNdc`）：捏合的食指是弯的，指尖会随指节摆动，中点在录制数据里抖动只有指尖的约一半（0.029 vs 0.092 NDC）。两者几乎重合（实测同帧偏差 dx 0.003 / dy 0.023 NDC），所以捏合那一刻准星不会跳。

**瞄准放大**（`src/core/aim.js`）：手在画面里的可扫范围只有约 0.72–0.81 NDC（用 `scripts/aim-range.mjs` 从录制数据量出来），而 20 个球铺到屏幕 ±0.72 NDC。1:1 映射只能指到中间几颗，边缘的球要“把手伸出画面”才够得着。所以瞄准点按 `AIM_GAIN = 2.85` 放大：手扫过 0.26 NDC 就到云的边、0.51 NDC 横穿整个云区（约占你舒适扫幅的 70%，2.2 时要 90%），越界的部分被夹在画面边缘，不会绕回另一端。`rotateSensitivity`（`src/config.js`）同时从 7.6 提到 9.4：同样的手部横移，小球转得更多。

它只作用于**瞄准点**（准星、选球、翻页判定的屏幕坐标）；姿势判定、手部旋转、“分开”判定都仍读原始测量值。照片翻页仍以**手本身**的位移为准，所以放大不会让翻页变神经质。

散开状态下小球在星尘里，Raycaster 打小球太细，所以选中改用**屏幕空间距离**：把每个球投影到 NDC，取容差 0.17 内最近的一个，当前选中的球有 1.5 倍粘滞系数；新目标还要**持续 90ms 都是最近的**才会接替（`AIM_DWELL`），手从 A 球划向 B 球的中途不会一路抖过去。准星还会往目标球吸附一半，眼里看到的是“指哪打哪”。

交互流程（只有粒子散开时捏合/分开才生效）：

1. `GestureController` 输出 `onHand({ ndc, aimNdc, pinching })` 与 `onGesture({ type })`；
2. 散开 + `grabstart`（捏合）→ `beginAim()`：吸附最近小球、亮出金色选择环、HUD 显示第几张；
3. 捏合中移动手 → 每帧 `updateAim` 重新吸附（带 90ms 停留与粘滞），HUD 跟着变；
4. 松手且手指张开到一整个掌宽 → `spread` → `expandWall()`：**只展开刚才那颗球的那一张照片**，满屏一张；
5. 照片形态里再捏合 → 进入翻页模式：**一次捏合只翻一张**，往哪边移就往哪边翻（`pinchFlip`，横移满 0.08 NDC 即触发并锁死），手继续扫过整个画面也只翻这一张；松手再捏才能翻下一张；
6. 照片形态里握拳 → `collapseWall()`：照片收成小球（再握拳才合拢整棵树）；
7. 树形态下鼠标点击小球仍是旧行为（单张展开）；散开状态点击小球＝选中。

展开动画不是两套 tween 打架，而是一个 `open` 阻尼标量：

```js
photo.open = damp(photo.open, photo.openTarget, wall ? 6.5 : 9, dt);
```

`open` 同时驱动：金球缩放（`1 - open`）、相框缩放（`open`）、相框朝向（BillBoard 混合权重）、命中体切换（>0.68 换成卡片 mesh）。

单张照片的视图里，邻卡只作为“换页时滑过去的那一张”存在（`wallPose(delta)` 同时给出位移与透明度，delta=0.55 已完全透明），所以任何时刻画面里只有一张照片。手机竖屏时相框用紧凑表，边缘不出画（见测试）。

### 3. 手势状态机

`GestureController` 每秒最多识别约 20 次（`detectIntervalMs: 50`），相机流请求 640×480、30fps，识别在 Web Worker 的 CPU delegate 中执行；渲染循环不等待识别结果。

核心状态：`NONE / OPEN / FIST`，另有捏合与“分开”的判定。没有点赞、没有 V 手势。

| 手势 | 判定 | 动作 | 生效范围 |
|---|---|---|---|
| ✋ `OPEN` | 四指伸直度都高于开口阈值 | 粒子打散为星尘 | 始终 |
| ✊ `FIST` | 四指伸直度都低于握拳阈值，且拇指没有外翘 | 照片形态：收成小球；否则：星尘聚拢成树 | 始终 |
| ↔ 手部横移 | 任意非捏合手型，掌心中点横向位移超过死区 | 旋转云 | 始终（照片形态里不接管） |
| 🤏 `pinch` | 拇指/食指距离 / 手掌宽度 ≤ 0.52，**且食指未弯** | 星尘里：吸附选中一颗球；照片形态里：捏住后横移 0.08 NDC ＝ 翻一张（一次捏合只翻一张） | 仅散开 |
| 🖐 `spread`（分开） | 松开捏合后 340ms 内指尖张开到 ≥ 1.0 倍掌宽、食指伸直，且**连续两帧**如此 | 只展开当前选中那颗球的那一张照片 | 仅散开 |

精度设计（`src/core/hand-metrics.js`）：

- **按宽高比校正**：MediaPipe 的 x/y 是分别按画面宽、高归一化的，4:3 与 16:9 相机会把手“压扁”。所有距离先换算成等比坐标再计算。
- **伸直度用“指尖跨度 / 指节总长”**：1.0 表示完全伸直，约 0.5 表示完全握起；与手掌朝向、离镜头远近无关，比单纯看夹角更不容易被透视带偏。
- **进入/保持双阈值 + 3/5 帧投票 + 最小停留 + 置信度下限**：状态要 3 帧成立（且最近 5 帧里至少 3 帧是这个姿势，丢一帧不会把计数打回起点）、切换后 220ms 内不再改，且 OPEN/FIST 的置信度要 ≥0.4——手在半开半合的时候不会打散也不会合拢。
- **捏合=指尖靠近 + 食指不弯**（`isPinchContact`）：只看拇指和食指这一对。真实采集里，确认过的捏合（520 帧）食指伸直度 0.842–0.954、指尖距离 0.256–0.315；真实握拳 279 帧食指 0.450–0.628、指尖 0.215–0.471——**只看指尖距离时分不开（握拳也会合上），加上食指这一条后捏合命中 100%、握拳误判 49.5%→0%**。进入用双条件，松开只看指尖分开（捏着的时候食指会自然微弯，否则照片会自己掉下来），开关带 0.52/0.64 的滞回 + 3 帧释放确认。
- **“分开”是松开之后再看 340ms**（`PinchTracker` / `spreadVerdict`）：松手只是必要条件，不是充分条件。指尖要继续张开到一整个掌宽（1.0 倍掌宽）且食指仍然伸直才算“分开”；实测同一只手：捏着 0.21–0.35、握拳 0.21–0.43、刻意分开 1.31–1.94，而且**从指尖开始张开到判定完成只要 46ms**。另外要求窗口里**至少两帧**越过这条线：单帧的 landmark 毛刺不会有资格触发。捏合持续时间 <160ms 的抖动、以及丢手（`_handleLostHand`）都不算。
- **指标级平滑 + 1€ 滤波光标**：只平滑标量指标（不对 3D 点做低通）。也试过 one-euro 平滑标量：抖动略降但姿势准确率掉约 1 个点、延迟略增，所以保留 EMA。
- **可校准**：见下一节，用你自己的手型离线拟合阈值。

防误判：

- 捏合期间状态自动静音，捏着不会顺带打散树。
- 松开后有 460ms 动作抑制；判定成“分开”则再加 700ms——张开的手指正是“打散”的姿势，不能让一个手势同时干两件事。
- 照片形态里的捏合只翻页，不收回照片：收回改由握拳完成，所以“捏合—松手”这一套动作不会再触发别的状态变化。
- 丢手（连续 5 帧没识别到）会清掉待判定的“分开”，手离开画面不会触发任何动作。
- 校准过程中同样静音，跟着提示做动作不会打散树。
- 树形态里捏合只会给一次提示，不会打开任何照片。

#### 手势校准（同时采集数据集）

摄像头面板左上角的「校准」按钮会启动 5 段引导采样，约 20 秒：张开手掌 → 握拳 → 捏合 → 左右移动 → 保持不动。**每个动作先有 1.4 秒准备停顿，停顿期间不采样**，只在姿势摆好后录 2.6 秒：

- 用你自己的数据拟合进入/保持阈值、捏合开关阈值、旋转死区，写入 `localStorage`（`noel.gesture.calibration.v2`）并立即生效；
- 拟合量与判别量一致（张开用最弯指的 `straightMin`、握拳用最直指的 `straightMax`），并取分位数（p25 / p75 / p15）而非中位数，这样即使提前松手也不会把阈值带偏；捏合的触点用“确实捏上的那批帧”的 p90×1.08 拟合（捏得越紧阈值不会越低），食指门限同样只在这些帧里拟合，没捏到就保留默认；
- 点「导出数据」可下载 `noel-gesture-<时间>.json`（含原始帧样本与拟合结果），数据只在本地，不上传；
- 点「清除校准」删掉这台设备上的记录、回到内置默认阈值（默认值会随新录的数据调整，旧记录会一直盖住它们，所以需要这个出口）。

把导出的 JSON 发回来，就可以据此继续收紧默认阈值。`tools/capture/` 是独立的采集页（`node scripts/capture-server.mjs` 起服务），除了 5 段校准还能只练捏合、只练“分开”，并自动把 JSON 落到 `captures/`。

需要**重新采捏合与“分开”**时用 `tools/capture/guided.html`（采集页「分段录制（捏合→分开）⇢」）：节拍由页面控制，先录 20 秒「捏合」（大拇指和食指合上，期间手怎么小幅动都算捏合），到点后弹出提示「✓ 捏合够了 → 现在把大拇指和食指分开」，3 秒缓冲（不记帧）后自动开始录 20 秒「分开」，结束后整段存成 `kind: "labeled-session"`，每帧都带自己那一段的标签（`pinch` / `spread`）。这样标签来自录制时的分段，而不是事后按时间猜。

- `node scripts/labeled-report.mjs` 读最新的这份数据：打印两类捏合比分布、两类的空档、单阈值最佳点（以及生产阈值 0.52 的进入 / 0.64 的退出各自能覆盖多少帧），最后用生产管线（`MetricSmoother` + `PinchTracker`）回放，给出「捏住帧判对 %」和「分开帧判对 %」。加 `--timeline` 可以逐秒对照。
- 还有 `free.html` 自由录制（每换一个动作按空格打点，`analyze-gestures.mjs --timeline` 逐秒回放），适合第一次摸不清节拍时用。

**手的边界**是另一份数据（用来定准星放大倍数）：采集页的「手的边界」（或 `http://127.0.0.1:4180/?aim=1` 自动开始）会让你张开手掌推到最左/最右、捏住推到最左/最右、捏住推到最上/最下、最后捏住停在中间，共约 32 秒；它会算出你手能到的边界（p02–p98）、稳健扫幅（p05–p95）、掌心位置和建议的放大倍数，存成 `kind: "aim-range"`，`scripts/aim-range.mjs` 读这份数据复核。

`captures/` 攒多了以后，`node scripts/dataset-audit.mjs` 会把每份数据列出来并给判定（留下 / 备用 / 移出：合成数据、看不到手、帧太少、与别的文件重复），`--apply` 把「移出」的挪到 `captures/_unused/`，`--purge` 再彻底删除。

### 4. 帧率无关的动画

- 所有逐帧位移使用 `dt` 与指数阻尼：`1 - Math.exp(-lambda * dt)`。
- GSAP 自身按时间轴推进，不依赖帧率。
- 照片球漂浮、展开/收起、Billboard slerp 均使用 render loop 的 `delta time`。
- 手势识别与渲染解耦：Worker 负责识别，主线程只消费最近一次 NDC/状态。

### 5. 音乐

`src/core/audio.js`：

- 默认音乐直接作为 `<audio>` 的 `src`（同源 `audio/tiny7-jiangguo.mp3`），点击播放时 `play()` 在用户手势的同一个任务里**同步调用**，不先 `await fetch`。这是为了手机：iOS Safari 只在手势那一瞬间允许播放，先等网络再 `play()` 会被拒绝，按钮就像没反应；直接流式播放也省掉了先把 6.4 MB 整个下载成 Blob 的等待。
- 手机（`pointer: coarse`）预热只用 `preload="metadata"`，点击播放后才开始加载音频本体；桌面保持 `auto`。
- 必须在用户点击后播放；这是浏览器的自动播放策略。
- 上传本地音频会立即替换默认曲目并播放。

---

## 修改指南

### 替换默认音乐

`public/audio/tiny7-jiangguo.mp3` 是 TINY7 的《浆果》（4:28，192 kbps MP3；页面播放器显示「浆果 / TINY7」）。曲目版权归原作者和发行方所有；如公开部署请自行确认授权。音轨取自 Bilibili 上《浆果》- TINY7 的无损音质分享视频（BV1bEndzgEfN，音频流 185 kbps AAC），转码为 MP3 后本地托管。

如果你要换掉它：

1. 覆盖 `public/audio/tiny7-jiangguo.mp3`；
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

单张照片的尺寸与换页手感在 `gallery-layout.js` 的 `WALL_FOCUS_WIDE / WALL_FOCUS_COMPACT`（`scale` 是照片大小，`slide` 是旧卡滑出的距离）以及 `PINCH_FLIP_DISTANCE`（一次捏合翻页需要手横移多少 NDC，0.08）。云的大小与视口适配在 `gallery-layout.js` 的 `CLOUD / cloudFit`。

小球命中容差在 `PhotoInteraction.js` 的 `AIM_TOLERANCE`（0.17 NDC）与 `AIM_STICKY`（1.5 倍粘滞）。

### 手机触控（无需摄像头）

触屏或宽度 ≤ 900 的窗口会出现触控按钮，等价于键盘快捷键：

- 右侧「打散 / 合拢」= S；打散后同一位置出现「展开 / 收回」= E（照片还挂在树上时不显示「展开」）；
- 照片展开后底部出现 ← / → 换一张，也可以直接在画面上左右滑（≥44px 横向位移）翻一张；
- 散开时点小球选中，再点一次（或点「展开」）打开那一张；拖动旋转照旧；
- 打开摄像头手势后这组按钮自动隐藏，把右下角让给摄像头预览；
- 按钮状态由 `syncTouchControls()`（`src/main.js`）跟随场景更新，手机上的 HUD 提示文案也会改成触控说法。

### 摄像头

点击右上角「手势」或 hero 区域「用手势控制」。首次会请求摄像头权限，然后加载本地模型；右下角出现半透明预览。

- 食指悬停在小球上 → 出现发光准星；
- 拇指与食指捏合 → 吸附选中那一颗球；
- 保持捏合横移 → 星尘里换一颗球；照片形态里**一次捏合只翻一张**（往哪边移往哪边翻，松手再捏才翻下一张）；
- 把捏着的两根手指分开 → 只展开选中的那一张照片；
- 握拳 → 照片收回成小球 / 把星尘合拢成树；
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
- 页面加载无 console error、无失败请求（默认音乐改为直接 `src` 后不再有 blob 预取，播放走同源 Range 请求）；
- 手机触控（390×844 触屏模拟）：打散 → 点球选中 → 展开 → 点 → / 滑动换照片 → 收回 → 合拢全链路通过；点音乐按钮后 `audio.paused === false` 且时间前进，音频直接走 `audio/tiny7-jiangguo.mp3`；页面无 console error；
- 删除当前照片（390×844 触屏模拟）：点树上小球 → 凝望条出现「删除」→ 取消不改数量 → 确认后 4→3 且焦点条收起；星尘选中球后信息条垃圾桶删除 2→1→0、最后一张删完自动回到星尘且「展开」隐藏；展开单张后连续删前卡 4→3→2→1→0，计数/编号/选中卡同步更新且不越界；全流程无 console error；
- 照片上传（一次 20 张）、示例照片替换、相框凝望、`Esc` 返回、默认音乐播放、音频上传、拖动旋转、滚轮缩放均通过；
- 20 个照片球在 1440×900 与 390×844 下全部落在视口内，球心最近间距 1.13 / 0.96（球体直径约 0.9），不互相穿插；
- MediaPipe Worker 在开发服务器与生产构建下均成功加载；
- `OPEN / FIST / pinch / spread` 的分类函数通过合成关键点测试；
- 树形态的捏合展开、松手收回、球体朝向（3D 树坐标而非平面贴屏）在两轮验证中均正确；
- **真实摄像头采集**（640×480，本人左手，均不保存视频）：第一轮 851 帧、识别率 92.1%，`OPEN` 168/168、`FIST` 109/168（其余为动作切换瞬间）；加入 1.5 秒准备停顿后第二轮 876 帧、识别率 95.8%，`OPEN` 168/168、`FIST` 168/168、`MOVE/STILL` 全部为 `OPEN`；
- 采集修正了两个错误结论：捏合的“深度门限”实测方向反了（已删除）；改动前以为「捏合与握拳几何上不可分」，实际是那批帧并不是真捏合——**用“食指是否伸直 + 指尖距离”可以干净分开**。全部真实数据上：捏合召回 520/520，握拳误触发 0/279，张开/移动/静止误触发 0/1056，张开/握拳状态判定 588/591；
- **本轮新增的“分开”手势**用专门的「分开练习」采到 322 帧（4 组捏合→张开）：3 次有效分开的指尖峰值 1.40 / 1.53 / 1.88 倍掌宽、食指伸直度 0.96–1.00，从松手到判定完成 46ms；阈值 1.0 留出 0.4 以上余量，同一份数据回放：3 次真分开全部命中，松手停滞在 0.88 的那次正确不触发；
- **分段录制的标签数据**（`guided.html`：20 秒保持捏合 + 提示 + 20 秒保持分开，857 帧，两段手可见都是 100%）把捏合/分开的分布量清了：捏合段捏合比 p50 **0.39**、p95 **0.49**、最松一帧 0.60；分开段最紧一帧 **0.90**、p50 1.12，两段之间没有一个重叠帧，空档 0.45。据此把捏合的进入阈值从 0.40 提到 **0.52**（能被进入阈值覆盖的捏合帧 55.6% → **98.8%**，原来略松的捏合根本抓不住，只能靠迟滞偶尔维持），退出阈值 0.60 → **0.64**（仍在最松捏合之上 0.04、在分开之下 0.26，滞回宽度 0.12）；回放这份数据：捏住帧判对 99.8%、分开帧判对 99.5%，`grabstart` / `grabend` / `spread` 各 1 次；
- **本轮改动**（捏合翻页 / 单张展开 / 云适配视口 / 手势判定拆分）验证如下：
  - 生产构建在 1280×800 上由 `?selftest` 驱动完整链路（无摄像头，直接注入手势事件）：打散 → 20 球入云 → 捏合选中 → **每个球都在半幅手部行程内可达** → 手移换球 → 分开只展开选中那张（画面里 1 张）→ 捏合横移一次只翻 1 张、多远都只翻这一张、同一次捏合不能翻第二张 → 松手再捏能翻回那张 → 握拳收回小球 → 再握拳合拢，14 项断言全过，console 无 error；
  - 单张照片形态逐帧截图确认：满屏一张、HUD 显示 01/20、换页时旧卡滑出/新卡滑入；
  - 手机竖屏（390×844 iframe，与真机同 layout 计算）云自动缩放到 0.51×1.8，20 球全部入画、无堆叠；桌面 1×1、最外球边缘 0.90 NDC；
  - 手势管线拆成 `MetricSmoother` / `StateStabilizer` / `PinchTracker` 三个纯类后，用**同一套代码**回放全部录制帧：姿势判定 429/429（张开 215、握拳 214），“分开练习”里 3 次真分开全部命中、弱开（峰值 0.88）不触发，捏合召回 87.1%（其余是进出捏合的过渡帧）、捏合误触 0.5%；移动/静止段没有任何一次误打散/误合拢（5 次打散都发生在“张开手掌”动作本身）；
  - 精度对比：one-euro 标量平滑、median-3 预滤、3/5 帧投票三套方案都在录制数据上跑过——前两者没有准确率收益（median 还多 30ms 延迟），因此只保留 3/5 投票；捏合瞄准改用拇指/食指中点后，录制帧里该点抖动是食指尖的约 1/2（0.029 vs 0.092 NDC）；
  - 修掉一个隐藏很久的真 bug：`createImageBitmap` 纹理在 WebGL 里 `flipY` 失效，**上传的照片一直是上下颠倒的**（示例图是 canvas 纹理所以看不出），现在统一走 canvas；
  - headless Chromium 中实测约 60–67 fps（1280×800、DPR 1）。

手势分类另有 `scripts/test-hand-metrics.mjs` 的合成手型回归：张开 / 握拳 / 指点 / 捏合 / 分开、5 种旋转、3 种尺度、3 种画面宽高比、校准阈值拟合（含「张开与握拳很接近」的紧手型、「提前松手」的采样习惯、拟合量必须取 `straightMin`/`straightMax`）、三个纯类（平滑、3/5 投票、捏合/分开时窗）、云布局（桌面 + 手机的最外球出画检查、最小间距）、单张照片视图（滑出透明度、边缘不出画、一次捏合只翻一张与阈值下限）、瞄准放大（中心不动、越界夹边、0.26 NDC 手部行程就到云边、逆映射可还原），共 112 项断言，运行 `node scripts/test-hand-metrics.mjs` 可复跑。

`scripts/analyze-gestures.mjs` 用同一套纯类回放 `captures/` 里的录制数据并打印上表；`tools/capture/` + `scripts/capture-server.mjs` 是采集真实数据的本地工具（`node scripts/capture-server.mjs` 后打开 `http://127.0.0.1:4180/`，里面有 5 段校准、只练捏合、只练「分开」、`guided.html` 分段录制（捏合 20 秒 → 提示 → 分开 20 秒）、`free.html` 自由录制、以及「手的边界」），样本落在 `captures/`（已加入 `.gitignore`，不随仓库发布）；`scripts/labeled-report.mjs` 复核分段录制的手势分类，`scripts/dataset-audit.mjs` 清理重复/不可用的数据。

仍建议你本人在真实设备上确认：

- 散开后“捏合吸附小球 → 分开只展开这一张 → 捏合横移翻页 → 握拳收回”的整套手感：本轮的手势数据能证明判定逻辑，浏览器里的链路是用注入事件验证的，**“手在画面前真的能顺手指到球、横移翻页幅度是否舒服”没有用真人手跑过**；
- 单张照片的尺寸（`WALL_FOCUS_WIDE.scale = 1.8`）是否合适——想更大/更小只改这一个数；
- 手机上的标题与云底部有少量重叠（云在标题后面滚过），真机上是否碍事；
- 不同机器/浏览器中的 GPU 与摄像头性能差异；
- HTTPS 部署后的摄像头权限流程。

headless CPU 环境下识别约为 5fps，这是 SwiftShader/CPU 测试环境的限制；识别在 Worker 中，渲染循环独立。真实桌面浏览器中通常可达到约 12–15fps（取决于设备）。

---

## 参考与许可

- 原始 fork：[yftan/christmas-tree](https://github.com/yftan/christmas-tree)
- 视觉参考：[electronicminer/gesture-Christmas_tree-3d_with_photo](https://github.com/electronicminer/gesture-Christmas_tree-3d_with_photo)
- [Three.js](https://threejs.org/) · [MediaPipe Tasks Vision](https://ai.google.dev/edge/mediapipe/solutions/vision/hand_landmarker) · [GSAP](https://gsap.com/) · [Vite](https://vite.dev/)
- 字体：[Cormorant Garamond](https://fonts.google.com/specimen/Cormorant+Garamond) · [Manrope](https://fonts.google.com/specimen/Manrope) · [Great Vibes](https://fonts.google.com/specimen/Great+Vibes)（SIL OFL 1.1，许可证随字体放在 `public/fonts/great-vibes-OFL.txt`）

本项目以 MIT License 发布，详见 [LICENSE](LICENSE)。默认音乐为 TINY7 的《浆果》，版权归原作者和发行方所有（页面播放器中保留了曲名与作者署名；音轨来自 Bilibili 分享视频 BV1bEndzgEfN 转码）；示例照片为运行时生成的抽象占位图，上传真实照片后自动替换。
