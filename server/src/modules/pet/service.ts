import { ApiError, ERRORS } from "../../contract/api/errors.ts";
import {
  type PetActionTarget,
  type PetActivityInput,
  type PetActivityState,
  type PetActivityView,
  type PetLinkagePrefs,
  type PetPresentation,
  type PetReactionInput,
  type PetReactionView,
  patchPetLinkage,
  resolvePetLinkage,
} from "../../contract/pet.ts";
import type { PluginManifest } from "../../contract/plugins/manifest.ts";
import type { EventHub } from "../../http/events-hub.ts";
import type { JsonFile } from "../../store/json-file.ts";

/** 多插件同时驱动宠物时的优先级：决策 > 异常 > 忙碌 > 伴随/听歌 > 小憩（adr-013 §4） */
const PRIORITY: Record<PetActivityState, number> = {
  waiting: 50,
  error: 40,
  working: 30,
  vibing: 20,
  sleeping: 10,
};

interface StoredActivity {
  view: PetActivityView;
  updatedSeq: number;
}

export interface PetServiceDeps {
  file: JsonFile;
  events: EventHub;
  /** 全局宠物总开关（settings.island.pet） */
  petEnabled: () => boolean;
  /** 查询任意已安装插件的清单（用于解析联动事件默认开关与权限校验） */
  manifestOf: (pluginId: string) => PluginManifest | undefined;
  /** 仅返回当前运行中且启用的插件清单 */
  activeManifestOf: (pluginId: string) => PluginManifest | undefined;
  /** 用户点击宠物气泡/决策时打开对应插件页面或桌面卡片 */
  onAction?: (
    pluginId: string,
    manifest: PluginManifest,
    action: PetActionTarget,
  ) => void;
}

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

/**
 * 灵动岛宠物联动服务（docs/adr-013-宠物接口与动作系统.md）：
 * 统一管三件事：每插件联动开关存盘与闸门、多插件活动态优先级仲裁、瞬时反应定时回收。
 */
export class PetService {
  private readonly d: PetServiceDeps;
  private linkages: Record<string, unknown>;
  private readonly activities = new Map<string, StoredActivity>();
  private reaction: PetReactionView | null = null;
  private reactionTimer: NodeJS.Timeout | undefined;
  private reactionSeq = 0;
  private activitySeq = 0;
  private lastPublished = "";

  constructor(deps: PetServiceDeps) {
    this.d = deps;
    this.linkages = record(deps.file.read()) ?? {};
  }

  /** 当前仲裁后的宠物展示态（灵动岛窗口启动时拉一次，之后跟 pet.changed 推送） */
  getState(): PetPresentation {
    if (!this.d.petEnabled()) return { activity: null, reaction: null };
    return {
      activity: this.pickActivity(),
      reaction: this.reaction,
    };
  }

  /** 读某个插件的宠物联动开关（按清单补齐默认值） */
  getLinkage(pluginId: string): PetLinkagePrefs {
    const manifest = this.d.manifestOf(pluginId);
    if (!manifest) throw new ApiError(ERRORS.pluginNotFound, { id: pluginId });
    return resolvePetLinkage(manifest.petEvents, this.linkages[pluginId]);
  }

  /** 更新某个插件的宠物联动开关；关掉的联动立刻清掉正在进行的活动或反应 */
  updateLinkage(pluginId: string, patch: unknown): PetLinkagePrefs {
    const manifest = this.d.manifestOf(pluginId);
    if (!manifest) throw new ApiError(ERRORS.pluginNotFound, { id: pluginId });
    const current = resolvePetLinkage(
      manifest.petEvents,
      this.linkages[pluginId],
    );
    const next = patchPetLinkage(manifest.petEvents, current, patch);
    if (!next) throw new ApiError(ERRORS.invalid, { field: "linkage" });
    this.linkages = { ...this.linkages, [pluginId]: next };
    this.d.file.write(this.linkages);
    this.d.events.publish("pet.linkagesChanged", {
      plugin: pluginId,
      linkage: next,
    });
    this.pruneDisallowed();
    return next;
  }

  /** 全局宠物开关变化时调用：关掉就清空展示，打开则立刻把允许中的插件活动推给灵动岛 */
  syncGlobalEnabled(): void {
    if (!this.d.petEnabled()) this.clearReactionTimer();
    this.publish();
  }

  /** 插件设置或清除自己的持续活动态（null 为清除） */
  setActivity(
    pluginId: string,
    manifest: PluginManifest,
    input: PetActivityInput | null,
  ): void {
    if (input === null) {
      if (this.activities.delete(pluginId)) this.publish();
      return;
    }
    if (!this.isAllowed(pluginId, manifest, input.event)) {
      if (this.activities.delete(pluginId)) this.publish();
      return;
    }
    this.activitySeq += 1;
    this.activities.set(pluginId, {
      view: { plugin: pluginId, ...input },
      updatedSeq: this.activitySeq,
    });
    this.publish();
  }

  /** 插件触发一次瞬时反应（通知、庆祝、跳一下、歪头等），到期自动清除 */
  react(
    pluginId: string,
    manifest: PluginManifest,
    input: PetReactionInput,
  ): void {
    if (!this.isAllowed(pluginId, manifest, input.event)) return;
    this.clearReactionTimer();
    this.reactionSeq += 1;
    const seq = this.reactionSeq;
    this.reaction = { seq, plugin: pluginId, ...input };
    this.reactionTimer = setTimeout(() => {
      if (this.reaction?.seq !== seq) return;
      this.reaction = null;
      this.reactionTimer = undefined;
      this.publish();
    }, input.durationMs);
    this.reactionTimer.unref();
    this.publish();
  }

  /** 用户点击宠物气泡或决策项：二次核对插件仍在运行且目标在清单内 */
  triggerAction(pluginId: string, action: PetActionTarget): void {
    const manifest = this.d.activeManifestOf(pluginId);
    if (!manifest?.permissions.pet) {
      throw new ApiError(ERRORS.pluginNotFound, { id: pluginId });
    }
    const valid =
      action.type === "openPanel"
        ? manifest.menu.some((m) => m.id === action.target)
        : manifest.desktop.some((c) => c.id === action.target);
    if (!valid) throw new ApiError(ERRORS.invalid, { field: "target" });
    this.d.onAction?.(pluginId, manifest, action);
  }

  /** 插件停用、卸载、升级或崩溃时立即清掉它挂在宠物上的所有状态 */
  clearPlugin(pluginId: string): void {
    let changed = this.activities.delete(pluginId);
    if (this.reaction?.plugin === pluginId) {
      this.clearReactionTimer();
      this.reaction = null;
      changed = true;
    }
    if (changed) this.publish();
  }

  /** 插件卸载且不留数据时连带清掉它的联动开关记录 */
  forgetPlugin(pluginId: string): void {
    this.clearPlugin(pluginId);
    if (!(pluginId in this.linkages)) return;
    const { [pluginId]: _drop, ...rest } = this.linkages;
    this.linkages = rest;
    this.d.file.write(this.linkages);
  }

  stop(): void {
    this.clearReactionTimer();
    this.d.file.flush();
  }

  private isAllowed(
    pluginId: string,
    manifest: PluginManifest,
    eventId: string,
  ): boolean {
    if (!this.d.petEnabled() || !manifest.permissions.pet) return false;
    const prefs = resolvePetLinkage(
      manifest.petEvents,
      this.linkages[pluginId],
    );
    if (!prefs.enabled) return false;
    if (eventId in prefs.events) return prefs.events[eventId] === true;
    return true;
  }

  private pruneDisallowed(): void {
    let changed = false;
    for (const [pluginId, stored] of [...this.activities]) {
      const m = this.d.activeManifestOf(pluginId);
      if (!m || !this.isAllowed(pluginId, m, stored.view.event)) {
        this.activities.delete(pluginId);
        changed = true;
      }
    }
    if (this.reaction) {
      const m = this.d.activeManifestOf(this.reaction.plugin);
      if (!m || !this.isAllowed(this.reaction.plugin, m, this.reaction.event)) {
        this.clearReactionTimer();
        this.reaction = null;
        changed = true;
      }
    }
    if (changed) this.publish();
  }

  private pickActivity(): PetActivityView | null {
    let best: StoredActivity | undefined;
    for (const entry of this.activities.values()) {
      if (!best) {
        best = entry;
        continue;
      }
      const pDiff = PRIORITY[entry.view.state] - PRIORITY[best.view.state];
      if (pDiff > 0 || (pDiff === 0 && entry.updatedSeq > best.updatedSeq)) {
        best = entry;
      }
    }
    return best ? best.view : null;
  }

  private clearReactionTimer(): void {
    if (!this.reactionTimer) return;
    clearTimeout(this.reactionTimer);
    this.reactionTimer = undefined;
  }

  private publish(): void {
    const next = this.getState();
    const serialized = JSON.stringify(next);
    if (serialized === this.lastPublished) return;
    this.lastPublished = serialized;
    this.d.events.publish("pet.changed", next);
  }
}
