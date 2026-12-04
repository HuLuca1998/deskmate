---
paths:
  - "docs/**/*.md"
  - "**/AGENTS.md"
  - "**/CLAUDE.md"
  - "README.md"
---

# 写文档时

真源 [10-docs.md](../../docs/rules/10-docs.md)。

- 怎么干活 → `AGENTS.md` + `docs/rules/`；系统现在什么样 → `README.md`；为什么这么定 → `docs/product.md` + `docs/adr-*`。同一件事只写全一处。
- product.md「已定」每条带日期，关键的带用户原话；你推出来的理解写明是你的理解；你提的方案用户没明确同意的进「默认采用，未被明确确认」。
- ADR 被推翻不改旧文，新增一篇互相链接；补实测结果用带日期的「补记」。
- 根 `AGENTS.md` ≤ 120 行、≤ 10 KB；目录级 `AGENTS.md` ≤ 120 行；目录级 `CLAUDE.md` 只有一行 `@AGENTS.md`。
- 新增、改名规范篇要同时改 `docs/rules/INDEX.md`。`verify` 里的 `scripts/check/docs.mjs` 会查长度、成对、断链、漏列。
- 中文短句，先结论后理由；不写会漂的数字；强调只给硬规矩。
