import fs from "node:fs";
import path from "node:path";

/**
 * 自查截「Codex」那页用的样例配置：主人真的 ~/.codex 里有私有地址和密钥，不能进截图。
 * 有一个自定义服务商（带取密钥的命令）、一份模型表、一个够长能露末尾的假密钥。
 */
export function writeCodexSample(dir: string): string {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(
    path.join(dir, "config.toml"),
    `model = "sample-pro"
model_provider = "proxy"
model_reasoning_effort = "medium"
model_catalog_json = "catalog.json"

[model_providers.proxy]
name = "Proxy"
base_url = "https://proxy.example.com/v1"
wire_api = "responses"
supports_websockets = false

[model_providers.proxy.auth]
command = "/usr/bin/true"

[model_providers.local]
name = "Local"
base_url = "http://127.0.0.1:8080/v1"
wire_api = "chat"
`,
  );
  const levels = (list: string[]) => list.map((effort) => ({ effort }));
  fs.writeFileSync(
    path.join(dir, "catalog.json"),
    JSON.stringify({
      models: [
        {
          slug: "sample-pro",
          display_name: "Sample Pro",
          default_reasoning_level: "medium",
          supported_reasoning_levels: levels([
            "low",
            "medium",
            "high",
            "xhigh",
          ]),
        },
        {
          slug: "sample-mini",
          display_name: "Sample Mini",
          default_reasoning_level: "low",
          supported_reasoning_levels: levels(["minimal", "low", "medium"]),
        },
        {
          slug: "sample-legacy",
          display_name: "Sample Legacy",
          visibility: "hide",
        },
      ],
    }),
  );
  fs.writeFileSync(
    path.join(dir, "auth.json"),
    JSON.stringify({ OPENAI_API_KEY: "sk-sample-not-a-real-key-7f3a" }),
  );
  return dir;
}
