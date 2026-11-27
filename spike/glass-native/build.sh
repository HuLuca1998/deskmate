#!/bin/sh
# 编译原生模块。直接调 clang++，不引入 node-gyp：
# N-API 模块就是一个导出 napi_register_module_v1 的动态库，符号在加载时由宿主（Node 或 Electron）提供。
set -e
cd "$(dirname "$0")"
NODE_INCLUDE="$(dirname "$(node -p 'process.execPath')")/../include/node"
if [ ! -f "$NODE_INCLUDE/node_api.h" ]; then
  echo "找不到 node_api.h（$NODE_INCLUDE）" >&2
  exit 1
fi
mkdir -p build
clang++ -std=c++17 -fobjc-arc -O2 -Wall -Wextra \
  -shared -undefined dynamic_lookup \
  -mmacosx-version-min=12.0 \
  -DNAPI_VERSION=8 \
  -I"$NODE_INCLUDE" \
  -framework AppKit -framework QuartzCore \
  native/glass.mm -o build/glass.node
