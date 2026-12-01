# Deskmate 唯一的命令入口（adr-007）。make help 列出全部。
# server/ 和 client/ 各有自己的 package.json 和依赖；这里只是把两边串起来。

.PHONY: help install check lint format typecheck test verify icons build start app cli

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

start: build ## 编好并打开客户端；传参数用 ARGS，比如 make start ARGS=--shots=tmp/shots
	npm --prefix server run start -- $(ARGS)

cli: ## 命令行调本机正在跑的 app，比如 make cli ARGS="settings get"（要先 make build）
	@scripts/deskmate $(ARGS)

app: ## 打包成 build/app/Deskmate.app（只在 macOS 上）
	scripts/build-macos-app.sh
