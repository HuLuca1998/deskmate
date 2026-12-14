import { ChevronsUpDown, History, Languages, Monitor, Moon, Palette, Settings, Sun } from "lucide-react";
import { useState } from "react";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { COLOR_MODES, LANGUAGES } from "../../../../server/src/contract/settings.ts";
import { CUSTOM_ID, PALETTES, resolveTheme } from "../../../../server/src/contract/theme/themes.ts";
import { useT } from "../../i18n/use-t.ts";
import { UpdateDot } from "../settings/update-dot.tsx";
import { Tip } from "../tooltip.tsx";
import { useShell } from "./shell-context.ts";

const MODE_ICONS = { light: Sun, dark: Moon, system: Monitor } as const;

/** 主题方案的小圆点：左半边是面板底，右半边是强调色（参考图里那种双色圆点） */
function Swatch({ palette }: { palette: string }) {
  const { settings } = useShell();
  const theme = resolveTheme(palette, "dark", settings.custom);
  return (
    <span
      aria-hidden
      className="size-3.5 shrink-0 rounded-full ring-1 ring-foreground/15"
      style={{
        background: `linear-gradient(90deg, ${theme.panel} 50%, ${theme.accent} 50%)`,
      }}
    />
  );
}

/**
 * 菜单左下角的主人菜单（用户 2026-12-01 给的参考图）：头像、名字、连接状态；
 * 点开是设置、外观（明暗 + 主题方案）、语言、关于与更新，最底下一行是连接状态和版本。
 * 只有图标那一档只露头像。
 */
export function OwnerMenu({ compact, touch }: { compact: boolean; touch?: boolean }) {
  const { t } = useT();
  const { settings, patch, openSettings, appInfo, connected } = useShell();
  const [open, setOpen] = useState(false);
  const owner = appInfo?.owner ?? "…";
  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <Tip label={compact ? owner : undefined} side="right" disabled={open}>
        <DropdownMenuTrigger
          data-owner-menu-trigger=""
          aria-label={t("shell:owner.menu")}
          className={cn(
            "dm-press-row flex w-full items-center gap-2 rounded-lg px-1.5 text-left outline-none hover:bg-sidebar-accent focus-visible:ring-2 focus-visible:ring-ring data-popup-open:bg-sidebar-accent",
            touch ? "min-h-11" : "h-10",
            compact && "justify-center px-0",
          )}
        >
          <span className="relative shrink-0">
            <Avatar size="sm">
              <AvatarFallback>{owner.slice(0, 1).toUpperCase()}</AvatarFallback>
            </Avatar>
            <UpdateDot className="absolute -top-0.5 -right-0.5 size-2 ring-2 ring-sidebar" />
          </span>
          {compact ? null : (
            <>
              <span className="min-w-0 flex-1 truncate text-body font-medium">{owner}</span>
              <span className={cn("size-1.5 rounded-full", connected ? "bg-ok" : "bg-muted-foreground")} />
              <ChevronsUpDown className="size-3.5 text-muted-foreground" />
            </>
          )}
        </DropdownMenuTrigger>
      </Tip>
      <DropdownMenuContent side="top" align="start" className="w-56">
        <DropdownMenuGroup>
          <DropdownMenuLabel>{owner}</DropdownMenuLabel>
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={() => openSettings()}>
          <Settings />
          {t("shell:owner.settings")}
        </DropdownMenuItem>
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>
            <Palette />
            {t("shell:owner.appearance")}
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent className="w-48">
            <DropdownMenuGroup>
              <DropdownMenuLabel>{t("shell:owner.mode")}</DropdownMenuLabel>
              <DropdownMenuRadioGroup
                value={settings.appearance.mode}
                onValueChange={(mode) => patch({ appearance: { mode } })}
              >
                {COLOR_MODES.map((mode) => {
                  const Icon = MODE_ICONS[mode];
                  return (
                    <DropdownMenuRadioItem key={mode} value={mode} closeOnClick={false}>
                      <Icon />
                      {t(`theme:mode.${mode}`)}
                    </DropdownMenuRadioItem>
                  );
                })}
              </DropdownMenuRadioGroup>
            </DropdownMenuGroup>
            <DropdownMenuSeparator />
            <DropdownMenuGroup>
              <DropdownMenuLabel>{t("shell:owner.palette")}</DropdownMenuLabel>
              <DropdownMenuRadioGroup
                value={settings.appearance.palette}
                onValueChange={(palette) => patch({ appearance: { palette } })}
              >
                {[...PALETTES.map((p) => p.id), CUSTOM_ID].map((id) => (
                  <DropdownMenuRadioItem key={id} value={id} closeOnClick={false}>
                    <Swatch palette={id} />
                    {t(`theme:palette.${id}`)}
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuGroup>
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>
            <Languages />
            {t("shell:owner.language")}
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent className="w-40">
            <DropdownMenuRadioGroup value={settings.language} onValueChange={(language) => patch({ language })}>
              {LANGUAGES.map((language) => (
                <DropdownMenuRadioItem key={language} value={language} closeOnClick={false}>
                  {t(`theme:language.${language}`)}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={() => openSettings("about")}>
          <History />
          {t("shell:owner.about")}
          <UpdateDot className="ml-auto" />
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <div className="flex items-center gap-1.5 px-1.5 py-1 text-xs text-muted-foreground">
          <span className={cn("size-1.5 rounded-full", connected ? "bg-ok" : "bg-muted-foreground")} />
          <span className="flex-1">{t(connected ? "shell:owner.connected" : "shell:owner.disconnected")}</span>
          <span className="font-mono">{appInfo ? `v${appInfo.version}` : ""}</span>
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
