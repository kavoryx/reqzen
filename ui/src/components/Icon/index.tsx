// One icon component for the whole app (step S49). Colour is `currentColor`; the stroke style is set by
// the platform in icon.css (rounded 1.5 on macOS, squarer 1.25 on Windows), so the same name always
// resolves to the right look. Decorative by default (aria-hidden); pass `label` to give it a name.
import { ICONS, type IconName } from './icons.ts';

export type { IconName };
export { ICON_NAMES } from './icons.ts';

export function Icon({ name, size = 16, label, className }: { name: IconName; size?: number; label?: string; className?: string }) {
  const shape: { stroke?: string; fill?: string } = ICONS[name];
  const classes = className ? `icon icon-${name} ${className}` : `icon icon-${name}`;
  return (
    <svg
      className={classes}
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      focusable="false"
      role={label ? 'img' : undefined}
      aria-label={label || undefined}
      aria-hidden={label ? undefined : true}
    >
      {shape.stroke && <path className="icon-stroke" d={shape.stroke} />}
      {shape.fill && <path className="icon-fill" d={shape.fill} />}
    </svg>
  );
}
