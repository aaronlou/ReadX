/**
 * 常见本地 TTS 服务的一键预设。
 *
 * 为什么需要：本地服务要填「服务地址 / 模型名 / 音色名」三项，而每家的
 * 命名规则完全不同（Kokoro 是 `kokoro` + `af_heart`，Qwen3-TTS 是
 * `qwen3-tts` + `vivian`）。让用户自己查三个值是不合理的 —— 点一下就好。
 *
 * 这些值都是**在真服务上实测过**的，不是照文档抄的。
 */

export interface LocalPreset {
  id: string;
  label: string;
  /** 服务地址（含 /v1） */
  baseUrl: string;
  model: string;
  /**
   * 音色名。
   * 留空 = 用下面的选择器（Kokoro 那种按语言分音色的）；
   * `default` = 请求里不带 voice 字段（服务端自己挑）。
   */
  voice: string;
  /** 一句话说明，显示在按钮下方 */
  note: string;
  /** 实测下来不稳，按钮上要标出来 */
  unstable?: boolean;
}

export const LOCAL_PRESETS: LocalPreset[] = [
  {
    id: 'kokoro',
    label: 'Kokoro',
    baseUrl: 'http://localhost:8880/v1',
    model: 'kokoro',
    voice: '',
    note: '轻量、快；中文偏播音腔，按语言分音色',
  },
  {
    id: 'qwen3-tts',
    label: 'Qwen3-TTS',
    /*
     * 走 `mlx_audio.server`（端口 8001）—— 它按请求里的 `model` 选模型，
     * 所以换模型不用重启服务，预设才有意义。
     *
     * 用 **1.7B-bf16 全精度**：实测实时因子 0.31x（比实时快 3 倍），
     * 而官方 PyTorch 版在 M 系列上要 1.44x（比实时慢）。同样权重、
     * 同样精度，MLX 快 4.6 倍。
     *
     * 内存紧张的话换成 `...0.6B-CustomVoice-bf16`（实时因子 0.25x）。
     */
    baseUrl: 'http://127.0.0.1:8001/v1',
    model: 'mlx-community/Qwen3-TTS-12Hz-1.7B-CustomVoice-bf16',
    voice: 'vivian',
    note: '中文最自然；全精度 bf16，比实时快 3 倍',
  },
  {
    id: 'voxcpm',
    label: 'VoxCPM 1.5',
    baseUrl: 'http://127.0.0.1:8001/v1',
    model: 'mlx-community/VoxCPM1.5-fp16',
    voice: 'default',
    note: '音质好但不稳定：实测 5 次里有 1~2 次会生成超长音频',
    unstable: true,
  },
];
