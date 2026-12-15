# Sonora · 声澜 — 品牌规范与视觉识别系统（Brand Guidelines）

## 1. 品牌定位与释义

* **品牌全称**：**Sonora · 声澜**
* **词源与意象**：
  * **Sonora**：源自拉丁语 *sonorus*（洪亮、谐振、富有感染力的声音）。
  * **声澜**：**「声」**代表人声表现、歌唱演绎与精密音频工程；**「澜」**代表流体声波、旋律涌动与多引擎协同创作张力。
* **核心视觉隐喻**：**「极简流线丝带（Minimal Flowing Acoustic Ribbon）」**——以纯平哑光深炭底盘（`#0E1118`）托举三条平行流动的 S 形琥珀珊瑚声波丝带（`#F59E0B → #FB7144`），中间一道嵌入暖白声波焦线与谐振圆点（`#F8FAFC`），极轻盈现代、无任何多余拟物杂质，清晰覆盖配音、写歌、翻唱、音效与波形编辑的全能桌面音频工作站调性。

---

## 2. 色彩系统（Dark Obsidian & Light Alabaster）

Sonora 的视觉色彩围绕「夜间专业混音室（Obsidian Dark）」与「日间暖瓷工作室（Alabaster Light）」双主题构建，所有主题语义令牌统一定义于 [`frontend/src/index.css`](../frontend/src/index.css)：

| 角色 | 深色模式（Dark） | 浅色模式（Light） | 用途说明 |
| :--- | :--- | :--- | :--- |
| **主画布 Canvas** | `#08090D` | `#F3F4F7` | 工作区底层背景 |
| **品牌标志底板** | `#0E1118` | `#0E1118` | 桌面图标与侧边栏标志哑光炭底 |
| **一级卡片 Surface** | `#101218` | `#FFFFFF` | 独立功能区与设置面板 |
| **凹槽井 Recessed** | `#0B0D12` | `#F6F7FA` | 输入框、试听子卡片、波形底槽 |
| **主品牌色 Amber → Coral** | `#F59E0B → #FB7144` | `#D97706 → #EA580C` | 主 CTA、焦点状态与流线声波丝带 |
| **声波焦线 Cream White** | `#F8FAFC` | `#F8FAFC` | 中道谐振脉冲高亮与圆点焦点 |
| **精密状态色 Studio Emerald** | `#10B981` / `#34D399` | `#059669` / `#047857` | 本地模型就绪、Metal/GPU 加速指示 |
| **主文字 ink Primary** | `#F4F5F8` | `#111827` | 标题、正文与关键数值 |
| **次级文字 Secondary** | `#A1A7B5` | `#475569` | 说明副标与元信息 |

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
  python3 scripts/build_macos_app.py
  ```
