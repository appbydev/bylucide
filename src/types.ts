import type { ComponentType, ForwardRefExoticComponent, RefAttributes } from 'react';
import type { LucideProps as UpstreamLucideProps } from 'lucide-react';

export interface IconDriver {
  play(signal: AbortSignal): Promise<void>;
  reset(): void;
  /** One-way entrance that finishes on the resting drawing. Drivers without it use play(). */
  enter?(signal: AbortSignal): Promise<void>;
  /** Animates from the current frame back to rest. Drivers without it are reset instantly. */
  rewind?(signal: AbortSignal): Promise<void>;
}

export interface IconSvgProps {
  size: number | string;
  color?: string;
  strokeWidth: number | string;
  reduced?: boolean;
  register(driver: IconDriver | null): void;
}

export type IconSvg = ComponentType<IconSvgProps>;

export type NamedIconProps = Omit<IconProps, 'name'>;
export type IconComponent = ForwardRefExoticComponent<NamedIconProps & RefAttributes<SVGSVGElement>>;
export type LucideIcon = IconComponent;
export type LucideProps = NamedIconProps;
export interface IconProps extends Omit<UpstreamLucideProps, 'ref'> {
  name?: string;
  loop?: 'hover' | 'always' | false;
  /** With `loop="hover"`, plays one cycle the first time the icon is on screen. Defaults to true. */
  animateOnMount?: boolean;
  /** Defaults to 'system' (follows prefers-reduced-motion); 'ignore' forces animations. */
  reducedMotion?: 'system' | 'ignore';
  /**
   * What starts a `loop="hover"` animation. 'parent' (default) uses the nearest interactive
   * ancestor (button, link, menu item, option, tab, `[data-icon-trigger]`) plus keyboard focus;
   * 'self' only reacts to the pointer over the icon itself.
   */
  trigger?: 'parent' | 'self';
}
