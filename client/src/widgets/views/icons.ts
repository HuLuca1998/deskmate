import {
  BatteryMedium,
  Bluetooth,
  Folder,
  Globe,
  type LucideIcon,
  Moon,
  Music,
  Settings,
  SquareTerminal,
  Sun,
  Volume2,
  Wifi,
} from "lucide-react";
import type { IconName } from "../registry.ts";

/** 组件挑的图标名 → 画出来的图（组件只给名字，adr-004 §8） */
export const ICONS: Record<IconName, LucideIcon> = {
  moon: Moon,
  wifi: Wifi,
  bluetooth: Bluetooth,
  volume: Volume2,
  sun: Sun,
  battery: BatteryMedium,
  folder: Folder,
  globe: Globe,
  terminal: SquareTerminal,
  settings: Settings,
  music: Music,
};
