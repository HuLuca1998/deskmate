import { type IconName, PATHS } from "./icon-paths.ts";

export type { IconName } from "./icon-paths.ts";

/** 图标：颜色跟着文字色走 */
export function Icon({ name }: { name: IconName }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      // biome-ignore lint/security/noDangerouslySetInnerHtml: 图标路径是 icon-paths.ts 里写死的常量，不含任何外来内容
      dangerouslySetInnerHTML={{ __html: PATHS[name] }}
    />
  );
}

interface IconButtonProps {
  icon: IconName;
  /** 用途：同时写进悬停提示和无障碍标签（docs/rules/06-ui.md §5） */
  label: string;
  onClick(): void;
  className?: string;
  disabled?: boolean;
  pressed?: boolean;
}

/** 图标按钮：没有文字，用途写在悬停提示和无障碍标签里 */
export function IconButton(props: IconButtonProps) {
  return (
    <button
      type="button"
      className={props.className ?? "icon-btn"}
      title={props.label}
      aria-label={props.label}
      aria-pressed={props.pressed}
      disabled={props.disabled}
      onClick={props.onClick}
    >
      <Icon name={props.icon} />
    </button>
  );
}
