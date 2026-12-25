# Deskmate 唯一的命令入口（adr-007）。make help 列出全部。
# server/ 和 client/ 各有自己的 package.json 和依赖；这里只是把两边串起来。

.PHONY: help install check lint format typecheck test verify icons build start serve web-check web-serve plugin-check perf-idle dev-stop dev-cli dev-clone-home app cli

help: ## 列出全部命令
	@grep -hE '^[a-z-]+:.*## ' $(MAKEFILE_LIST) | awk -F':.*## ' '{printf "  make %-10s %s\n", $$1, $$2}'

install: ## 装 server 和 client 的依赖（第一次、拉了新代码之后）
	npm --prefix server install
	npm --prefix client install

check: ## 仓库级检查：目录摆放、文档、单文件行数、引用边界、钩子；清单只在 scripts/check.mjs
	node scripts/check.mjs

lint: ## Biome 检查两个包
	npm --prefix server run lint
	npm --prefix client run lint

format: ## Biome 就地格式化两个包
	npm --prefix server run format
	npm --prefix client run format

typecheck: ## tsc 检查两个包
	npm --prefix server run typecheck
	npm --prefix client run typecheck

test: ## node:test 跑两个包的测试
	npm --prefix server run test
	npm --prefix client run test

verify: check lint typecheck test ## 一键验证：提交前跑，全绿才提交

# 图标在构建时现画（scripts/icons.swift，docs/rules/11-assets.md §7）：源文件没变就跳过
ICON_SRC := $(wildcard server/assets/icons/*.svg) scripts/icons.swift
build/icons/Deskmate.icns: $(ICON_SRC)
	swift scripts/icons.swift server/assets/icons build/icons

icons: build/icons/Deskmate.icns ## 画 Dock 图标和菜单栏图标到 build/icons（只在 macOS 上）

build: icons ## 编译：界面到 build/client，主进程和 preload 到 build/server，图标到 build/icons
	npm --prefix client run build
	npm --prefix server run build
	@# 主进程的运行依赖（如 ACP 的 SDK）：和打包后 app/node_modules 同一个相对位置，build/server 往上找得到
	@ln -sfn ../server/node_modules build/node_modules

start: build ## 编好并打开隔离开发客户端（~/.deskmate-dev、47900+ 端口、默认不开灵动岛；加 ARGS=--island 测岛、ARGS=--shots=tmp/shots 自查）
	npm --prefix server run start -- $(ARGS)

web-check: ## 界面无头自查（不起 Electron）：宽/中两档与客户端外壳走一遍操作、存截图到 tmp/web-shots；ARGS=--size=wide|mid|client
	npm --prefix client run build
	node scripts/web-check.mjs $(ARGS)

plugin-check: ## 插件无头自查：P=<插件仓库目录>，装上后把它的每个页面在无头浏览器里开一遍、量后台闲着的开销，截图到 tmp/plugin-shots
	npm --prefix client run build
	node scripts/plugin-check.mjs $(P)

perf-idle: build ## 量常驻内存（adr-035）：不出窗口地起整套（临时目录、客户端不建、不开岛），装上 ARGS 里的插件，闲一阵后把所有进程的「内存」加起来；ARGS="--plugins=<仓库>,<仓库> --ref=<分支>"
	node scripts/perf-idle.mjs $(ARGS)

web-serve: ## 起一个测试态的服务（临时目录、假 agent、示例数据），打出 READY <地址>，开在内置浏览器里看；Ctrl-C 停
	npm --prefix client run build
	node server/src/serve.ts --test

serve: ## 纯 Node 起 Deskmate（不带 Electron，界面在浏览器里）：开发态 ~/.deskmate-dev、47900 起；ARGS=--lan 让局域网连
	npm --prefix client run build
	node server/src/serve.ts $(ARGS)

dev-stop: ## 精准停掉隔离开发实例（只认 ~/.deskmate-dev/runtime.json 的 PID，绝不碰正式版 App）
	node scripts/dev-stop.mjs

dev-cli: ## 命令行调本机隔离开发实例，比如 make dev-cli ARGS="status"
	@DESKMATE_HOME="$${DESKMATE_HOME:-$$HOME/.deskmate-dev}" scripts/deskmate $(ARGS)

dev-clone-home: ## 只读拷贝正式版 ~/.deskmate 的配置与插件到 ~/.deskmate-dev 作为开发基线
	@mkdir -p "$$HOME/.deskmate-dev"
	@for sub in config plugins; do \
		if [ -d "$$HOME/.deskmate/$$sub" ]; then \
			rsync -a --delete "$$HOME/.deskmate/$$sub/" "$$HOME/.deskmate-dev/$$sub/"; \
		fi; \
	done
	@echo "已将 ~/.deskmate/{config,plugins} 克隆到 ~/.deskmate-dev（不影响正式版）"

cli: ## 命令行调本机正在跑的正式版 app，比如 make cli ARGS="settings get"（要先 make build）
	@scripts/deskmate $(ARGS)

app: ## 打包成 build/app/Deskmate.app（只在 macOS 上）
	scripts/build-macos-app.sh
