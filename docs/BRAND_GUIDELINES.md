# Sonora · 声澜 — 品牌规范与视觉识别系统（Brand Guidelines）

## 1. 品牌定位与释义

* **品牌全称**：**Sonora · 声澜**
* **词源与意象**：
  * **Sonora**：源自拉丁语 *sonorus*（洪亮、谐振、富有感染力的声音）。
  * **声澜**：**「声」**代表人声表现、歌唱演绎与精密音频工程；**「澜」**代表流体声波、旋律涌动与多引擎协同创作张力。
* **核心视觉隐喻**：**「极简流线丝带（Minimal Flowing Acoustic Ribbon）」**——以纯平哑光深炭底盘（`#0E1118`）托举三条平行流动的 S 形琥珀珊瑚声波丝带（`#F59E0B → #FB7144`），中间一道嵌入暖白声波焦线与谐振圆点（`#F8FAFC`），极轻盈现代、无任何多余拟物杂质，清晰覆盖配音、写歌、翻唱、音效与波形编辑的全能桌面音频工作站调性。

---

## 2. 色彩系统与设计约束（A · 瑞士黑曜石 Dark & B · 晨光调音台 Light）

Sonora 的视觉色彩围绕「**A · 瑞士黑曜石（Precision Dark）**」与「**B · 晨光调音台（Warm Studio Light）**」双主题构建，所有主题语义令牌统一定义于 [`frontend/src/index.css`](../frontend/src/index.css)：

| 角色 | 深色模式 A（Dark） | 浅色模式 B（Light） | 用途说明 |
| :--- | :--- | :--- | :--- |
| **主画布 Canvas** | `#0B0C0E` | `#F3F0EA` | 一体齐平工作区底色（无径向氛围光晕） |
| **侧边栏 Sidebar** | `#0E1013` | `#EFECE5` | 单条 `1px` 分隔线，不做漂浮套娃 |
| **一级卡片 Surface** | `#131519` | `#FAF8F4` | 主创作区/设置分组（靠明度差与留白分层） |
| **凹槽井 Recessed** | `#0F1114` | `#EAE6DE` | 分段控件底槽、波形底槽 |
| **主焦点色 Amber CTA** | `#E59328`（hover `#F0A33C`） | `#C9581F`（hover `#B64E19`） | **仅用于**主行动按钮（生成/开始/修复）、播放进度、当前 Tab 指示线与实时录音点（占比 ≤10%） |
| **状态色 Emerald** | `#10B981` / `#6EE7B7` | `#2D7A58` / `#256447` | 本地模型就绪、GPU/Metal 运行态 |
| **主文字 Ink Primary** | `#F2F3F5` | `#1C1B19` | 标题、正文与关键数值 |
| **次级文字 Secondary** | `#B1B7C3` | `#4E4942` | 副标、工具文字 |
| **辅助文字 Muted** | `#858C9A` | `#6E6860` | 时间码、元数据、占位提示（WCAG AA） |

### UI 排版与空间硬性约束（全站统一）

1. **4 档字号阶梯**：页面主标题 `22–23px / 600`（`.studio-page-title`，浅色使用衬线）、区块/卡片标题 `14.5–15.5px / 600`、正文与控件 `12.5–13.5px`、辅助标签/等宽时间码 `11–12px`（`tabular-nums`）。禁止同一页面混杂 7+ 种零碎字号。
2. **圆角克制（拒绝全员胶囊）**：面板 `14px`、内嵌块 `10px`、常规按钮与分段容器 `8px`、紧凑按钮/标签 `6px`。`9999px` 仅保留给圆形播放/头像/开关图标。
3. **去框降噪（色阶 > 线条）**：禁止「外框 → 卡片框 → 内凹框 → 虚线框」多层嵌套；列表优先用发丝底线扁平行（`.studio-hairline-row`）而非重复套盒子。
4. **琥珀预算**：琥珀色只给「主生成/开始 CTA、播放头/已播波形、当前激活 Tab 底线、录音/运行指示点」。
5. **内容页无框分色（工作室搪瓷色）**：内容页（素材库、设置模型库、歌曲操作栏/菜单与空状态）使用 6 枚低饱和语义色（`--mod-voice` 钛青 `#66A9D9`、`--mod-song` 暖琥珀 `#E59A38`、`--mod-sfx` 鼠尾草翠 `#57B88F`、`--mod-cover` 雾紫 `#A88CD9`、`--mod-vc` 柔珊瑚 `#DC828C`、`--mod-voices` 暖铜 `#D4A46A`，浅色模式自动加深）区分同级模块。**图标直接纯着色，禁止给图标套多余方块/边框**；类型标记用 `6px` 圆点 + 文字替代灰底标签框。
6. **满幅齐平 & 自然动效**：双栏布局顶部与底部齐平（`topDelta: 0px`, `bottomDelta: 0px`），不留无意义大面积黑洞/白洞；交互动画只用 `transform` / `opacity`（`BEUI_SPRING_TACTILE` / `BEUI_SPRING_SNAPPY` / `BEUI_SPRING_SHEET`），全程尊重 `prefers-reduced-motion`。
7. **右侧抽屉规范（单一来源 `drawer-styles.ts`）**：多区块的参数微调、预设库与动作词表统一采用 `400px` 满高右侧滑出抽屉（`Drawer side="right"`），禁止塞进小号浮动框内出现双向滚动条；统一 `px-5 py-4` 标题区、`pt-5 border-t` 分区线、`.studio-section-label` 小标题、`6px` 圆角输入/按钮与 `var(--surface-recessed)` 输入底色。

---

## 3. 字体规范（Typography）

* **展示字标与标题**：`Plus Jakarta Sans`, `PingFang SC`, `Inter`（字距 `-0.02em`，克制现代科技感）
* **界面正文**：`Inter`, `PingFang SC`, `Noto Sans SC`
* **等宽数值与波形计时**：`JetBrains Mono`（开启 `tabular-nums`，确保进度时间轴、延迟 ms 与下载速率 `MB/s` 不跳动）

---

## 4. 标志与图形资产清单（Single Source of Truth）

所有应用图标、网页徽标与桌面安装包图标均源自同一套主资产并由 [`scripts/build_brand_icons.py`](../scripts/build_brand_icons.py) 统一生成：

| 资产文件 | 规格 / 用途 |
| :--- | :--- |
| [`assets/brand/sonora-icon-master.png`](../assets/brand/sonora-icon-master.png) | `1024×1024` 满幅品牌主视觉原图（深炭哑光底 + 三道流动橙白 S 声波丝带） |
| [`assets/brand/sonora-app-icon-1024.png`](../assets/brand/sonora-app-icon-1024.png) | `1024×1024` macOS/Windows 连续超椭圆倒角 + 细高光边缘透明底主图标 |
| [`assets/brand/sonora-hero-banner.png`](../assets/brand/sonora-hero-banner.png) | `16:9` GitHub 仓库与发行宣传主视觉横幅 |
| [`assets/brand/sonora-mark-color.svg`](../assets/brand/sonora-mark-color.svg) | 纯透明矢量彩色徽标（UI / 文档 / 浏览器 Favicon 同源几何） |
| [`assets/brand/sonora-mark-mono-dark.svg`](../assets/brand/sonora-mark-mono-dark.svg) / [`sonora-mark-mono-light.svg`](../assets/brand/sonora-mark-mono-light.svg) | 纯深色 / 纯白色单色版本（适用极简印刷、单色印章与高对比底板） |
| [`assets/brand/sonora-lockup-dark.svg`](../assets/brand/sonora-lockup-dark.svg) / [`sonora-lockup-light.svg`](../assets/brand/sonora-lockup-light.svg) | 横版徽标组合（Icon Tile + `Sonora · 声澜` 字标，深/浅底双版本） |
| [`src-tauri/icons/`](../src-tauri/icons/) | Windows `.ico`（16–256px 多分辨率）、macOS `.icns` 与 PNG 图标组 |
| [`frontend/src/components/BrandMark.tsx`](../frontend/src/components/BrandMark.tsx) | React 单一来源组件（含唯一 `useId()` SVG 渐变与无边距 `tile` 徽标） |

---

## 5. 使用规范（Clear Space & Don'ts）

* **安全留白（Clear Space）**：横版组合周围至少保留相当于图标高度 `0.5×` 的净空区域；UI 内嵌徽章最小清晰展示尺寸不小于 `16px × 16px`（矢量版）或 `24px × 24px`（Tile 版）。
* **禁用做法**：禁止非等比拉伸压扁、禁止随意旋转三条波浪方向、禁止将旧版「麦克风」或厚重 3D 立体玻璃图标混用回主视觉、禁止在浅色底上直接使用低对比纯白字体。
* **图标重生成命令**：
  ```bash
  python3 scripts/build_brand_icons.py
  ```
