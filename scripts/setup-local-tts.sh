#!/usr/bin/env bash
#
# 一条命令装好本地 TTS 服务（Apple Silicon）。
#
#   ./scripts/setup-local-tts.sh
#
# 装完会打印启动命令。默认装到项目下的 .venv-tts，不污染你的系统 Python。
#
# 为什么需要这个脚本：手动装很容易漏东西。实测踩过的坑：
#
#   1. 只装 `mlx-audio` 是不够的 —— 服务端要 `[server]` 这个额外包
#      （fastapi / uvicorn / python-multipart / webrtcvad-wheels）。
#      漏了会报 `No module named 'fastapi'`。
#
#   2. 如果装了老的 `webrtcvad`（不是 `webrtcvad-wheels`），它会
#      `import pkg_resources`，而 setuptools 81+ 已经删掉了这个模块 ——
#      报 `No module named 'pkg_resources'`。
#      `mlx-audio[server]` 拉的是 webrtcvad-wheels，没有这个问题；
#      已经装错的可以 `pip install "setuptools<81"` 补救。
#
#   3. 模型默认下到 ~/.cache/huggingface。如果那个目录不可写
#      （沙箱、只读家目录），请求会报 `PermissionError`。
#      用 HF_HOME 指到别处即可。
#
#   4. Python 3.14 实测可用（会有个 transformers 的架构警告，不影响出音）。

set -euo pipefail

cd "$(dirname "$0")/.."

PYTHON="${PYTHON:-python3}"
VENV="${VENV:-.venv-tts}"
PORT="${PORT:-8001}"

echo "==> 用 $PYTHON 创建虚拟环境 $VENV"
"$PYTHON" -m venv "$VENV"

echo "==> 安装 mlx-audio[server]"
"$VENV/bin/python" -m pip install --quiet --upgrade pip
"$VENV/bin/python" -m pip install --quiet "mlx-audio[server]"

echo "==> 冒烟测试：能不能 import 服务端"
"$VENV/bin/python" - <<'PY'
import fastapi, uvicorn, webrtcvad  # noqa: F401
from mlx_audio.server import main  # noqa: F401
print("    ✓ 依赖完整")
PY

echo
echo "装好了。启动："
echo
echo "    HF_HOME=\"\$(pwd)/.hf-cache\" $VENV/bin/python -m mlx_audio.server --host 127.0.0.1 --port $PORT"
echo
echo "然后在 ReadX 设置页点「Qwen3-TTS」预设（地址就是 http://127.0.0.1:$PORT/v1）。"
echo "首次请求会自动下载模型：0.6B 约 1.2GB，1.7B 约 3.4GB。"
