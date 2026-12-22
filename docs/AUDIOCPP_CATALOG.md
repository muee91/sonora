# Sonora 与 ACE 的模型目录对比

2026-12-18 核对 ACE Music V1 Flash v0.3.2（9ceb015365da）的 docs/catalog/models.md 和 src/tools/audiocpp/install.py。官方固定 audio.cpp 97ec89001d49，Sonora 本机源码 f259fedee515 在该提交上多 29 个提交，另有本地 ACE Music 修改。两者均使用 `/v1/models?include_params=true` 探测参数、`/v1/tasks/run` 提交任务。无需回退引擎。

本机服务版本 v0.9.9-sonora-f259fede，二进制 SHA-256 与 BUILD_REPORT.json 一致，值为 `8176a940810a60e3393d4f05b68f84a261582ce7a6f9ba33988047862584ebe6`。

| 范围 | 家族 | 包或入口 |
| --- | ---: | --- |
| ACE 应用目录 | 168 | 535 包，其中 316 仅下载，219 有任务，含歌曲任务的有 36 包 |
| Sonora 本机 audio.cpp 源码 | 176 | 562 包，覆盖上述全部 ID，另有 27 个 |
| Sonora 歌曲工坊 | 3 | 7 个 GGUF 和 3 个原生入口 |

Sonora 全产品配置了 20 个 audio.cpp 扩展（含录音伴奏和卷帘配器），其中 7 个进入歌曲工坊。包可能是量化变体、跨任务模型或组件，不能用 36 减 10 计算缺失模型数。ID 相同也无法证明权重、参数或已编译的推理能力一致。

在 Sonora 根目录传入两份源码路径即可复查，无需启动官方应用。

```sh
.venv/bin/python scripts/compare_song_catalog.py ../audio.cpp-src /path/to/ACE-Music-V1-Flash
```

## 新增歌曲入口

前端和 Python 共读 `frontend/src/lib/songRegistry.json`。键为持久化 ID，顺序决定展示顺序。原生 ID 以 `_native` 结尾。声明 family、runtime、maxDuration（秒）、labels（完整、常规、紧凑）。GGUF Step 还需 dit 和 turbo。edit 为 none 时关闭翻唱和局部编辑，full 开放两者，runtime 允许翻唱并按运行时能力开放局部编辑。

GGUF 必须有对应下载记录和生成路由。原生入口单独判断组件就绪状态。仅 API 使用的 yue2、mulacover、heartmula 不进入工坊。新增时检查请求校验、下载校验、切换模型后的参数隔离、真实生成及回存。打包时保留 JSON 相对路径。

## 模型功能重叠与取舍

按同一输入、需要保留的信息、输出能否独立编辑判断替代性。这里比较任务范围，未对同一批歌曲做音质盲评。对比脚本的 official_song_families 将官方 Songs 相关 36 个包归为 9 个家族。

| 家族 | 官方包数 | Sonora 中的作用与取舍 |
| --- | ---: | --- |
| ACE Music | 3 | Flash MLX 与 GGUF 都能写歌。保留 MLX 谱面编辑和 GGUF 兼容路径。量化档属于资源选择。 |
| ACE-Step | 8 | 写歌与 Flash 重叠，局部重绘、续写、翻唱有独立价值。原生允许分选 LM、DiT 和 VAE。 |
| YuE2 | 7 | 已有 MLX。4.6B 的歌词引导值得对照，先验证吐字和漏唱。目录将 RS-FTW 标为 CC BY-NC-SA 4.0。VAE 组件不单列为创作入口。 |
| Stable Audio | 6 | Medium 与 Small Music 的文本配乐高度重叠。保留轻量档，Small SFX 的拟音另算。 |
| Magenta RT3 | 2 | 在音效与配乐接入 Q8。根据已有录音新增独立乐器轨。BS-RoFormer 只能拆出已存在的声音，翻唱和改编会改变原有内容。暂不增加 F16 入口。 |
| Magenta RT2 | 4 | 纯文字器乐已有替代。已接入 Small Q8，用 25 Hz 卷帘音符引导器乐生成。 |
| HeartMuLa | 2 | 已保留 API。歌词加风格写歌与现有三家重叠，暂不新增 UI。 |
| MiDashengLM-Gen | 2 | 可一次生成旁白、音乐和环境声的混合音频。现有分轨制作更便于单独修改。仅在需要快速混合样稿时试验。 |
| MiniMax H3 | 2 | 纯音频功能与配音、配乐、音效重叠，依赖多个组件。暂缓。 |

本机 audio.cpp 另有可研究的音乐路径。SoulX-Singer SVS 可按音素、音符或 F0 合成演唱，与现有 SVC 换声不同。优先核实音素对齐成本。MuLaCover 的 MIDI 改编有部分增量，VeVo2 与换声及演唱重叠，MiniMax Music 3 与歌词写歌重叠。以上按源码文档评估，未实测，分发前需逐个核对授权。排除 ACE-Step 1.0。

## 离线录音伴奏

在「音效与配乐 → 氛围垫乐 → 录音伴奏」导入录音。复用上传转码接口转换为 48 kHz 双声道 WAV，沿用配乐最长 380 秒的产品限制。选择鼓、贝斯、鼓和贝斯、其他乐器或完整伴奏。风格可空。结果为独立伴奏，未混入原录音。回存历史保存原录音的工作区 URL、角色和风格，变奏时需要原文件仍在。

Google Magenta RealTime 3，audio-cpp/Magenta-RealTime-3-GGUF 转换版，CC BY 4.0。Q8_0 文件 3,594,652,384 字节，固定仓库版本 fb49737d6362de908cd4528406252ca534791cd1 和 SHA-256，使用 Sonora 内置下载器。传入 audio 时省略 duration_sec。未开放实时输入或监听。

### 本机验证

动态加载和静态配置统一将 music 映射到 gen。编码器会舍弃一个 1,920 采样点的预热帧，并忽略尾部不完整帧。临时输入在末尾补齐整帧并追加一个预热帧所需的长度，输出按原始采样数裁切，不修改原录音。

使用合成和弦、funk 风格、种子 42，在本机 Metal 调用生成接口函数并由真实 audio.cpp 服务推理。鼓轨 384,000 个采样点，含加载约 13.13 秒；贝斯轨 383,467 个采样点，复用模型约 10.11 秒。两者均为 48 kHz 双声道，与各自输入采样数一致。未验证长录音、现场延迟、节拍准确率或主观质量。

## 伴奏混音与卷帘配器

在 RT3 伴奏历史卡中点「混音」，设置原录音和伴奏的增益，点「另存并试听混音」。默认分别为 −3 和 −6 dB，可调范围为 −48 至 +6 dB。FFmpeg 混合时保持原录音时长，使用带延迟补偿的限幅器，另存 48 kHz 双声道 WAV。点「实时试听」后，两轨共用同一 Web Audio 时钟，拖动推子即时改变监听音量。另存使用 FFmpeg 限幅，与试听的压缩器有差异。混音与 RT2 结果可直接导出，隐藏不适用的扩散参数与变奏操作。

乐谱抽屉的钢琴卷帘中输入风格，点「RT2 生成配器」。使用当前可听声部、节拍速度和全谱长度，最长 380 秒。后端按 25 Hz 将 MIDI 音高映射到每帧 128 列，分别标记休止、持续和起音。临时文件在调用结束后清除。Google Magenta RealTime 2 Small Q8，audio-cpp/Magenta-RealTime-2-GGUF 版本 16ebc99233e394fdb673ca1de94f1c81b560b5a0，CC BY 4.0。

实测 117 BPM、8 拍、固定种子 42，原旋律与上移七个半音的版本均输出 4.12 秒，分别用时 3.86 和 2.50 秒。两者音频不同，逐拍最强频率并不总是目标音高，不能作为严格的 MIDI 音源。RT3 混音实测输出 7.989 秒。

歌曲工坊可用引擎最多三个时保留标签，更多时按家族分组，显示运行时和当前选项。

## 整曲生成公开评测

摘录自 ACE Music V1 Flash v0.3.2 的 docs/RESULTS.md，提交 9ceb015365da，WildSongBench 综合指数按降序排列。

| 系统 | 质量 | 对齐 | 综合 |
| --- | ---: | ---: | ---: |
| Mureka 9 | 90.00 | 77.88 | 83.94 |
| ACE Music v1 Flash | 80.26 | 86.30 | 83.28 |
| Suno v6 | 80.00 | 85.07 | 82.54 |
| YuE2 | 77.28 | 85.10 | 81.19 |
| Suno v6 Wild | 75.42 | 85.41 | 80.42 |
| MM Music 2.6 | 71.06 | 70.41 | 70.74 |
| MM Music 3 | 70.25 | 64.40 | 67.33 |
| ACE-Step 1.5 | 59.71 | 74.07 | 66.89 |
| Muse | 59.09 | 62.32 | 60.70 |
| HeartMuLa | 78.14 | 38.37 | 58.26 |
| LeVo 2 | 69.68 | 41.93 | 55.80 |

该表由 ACE 发布。Flash 每个指标取八组配置中的最优值，YuE2 采用默认 VAE。指数不能直接代表 Sonora 本机量化版本的表现。RT2、RT3 和 Stable Audio 的专项任务不在此表内。

## 工坊入口与安装范围

表中的 7 个 GGUF 为可管理的兼容包数量。原生引擎就绪后，默认选择栏只列出已就绪的原生入口。Step 的 0.6B + Turbo 和 4B + XL SFT 共享一个原生入口。兼容包仍由 audio.cpp 管理，可在高级兼容设置中单独启用。此调整不影响 Magenta、分轨或声音转换任务。
