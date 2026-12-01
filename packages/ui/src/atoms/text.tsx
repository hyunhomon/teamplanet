import type { ComponentPropsWithoutRef, CSSProperties } from 'react';
import { cn } from '../foundations/cn';

type TextRole = 'display' | 'headline' | 'title' | 'body' | 'label';
export type TextVariant = `${TextRole}-${'lg' | 'md' | 'sm'}` | 'description';
type TextElement = 'p' | 'span' | 'div' | 'h1' | 'h2' | 'h3' | 'h4' | 'h5' | 'h6';

type TextProps = ComponentPropsWithoutRef<TextElement> & {
  as?: TextElement;
  variant?: TextVariant;
};

export function Text({ as: Component = 'span', variant = 'body-md', className, style, ...props }: TextProps) {
  const role = variant === 'description' ? 'body' : variant.slice(0, -3);
  return (
    <Component
      {...props}
      className={cn('baro-text [font:var(--baro-text-font)] [letter-spacing:var(--baro-text-tracking)]', className)}
      data-type={variant}
      style={{
        '--baro-text-font': `var(--baro-type-${variant})`,
        '--baro-text-tracking': `var(--baro-tracking-${role})`,
        ...style,
      } as CSSProperties}
    />
  );
}
