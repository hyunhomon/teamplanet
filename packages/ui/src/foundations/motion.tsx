import { MotionConfig, motion, useReducedMotion } from 'motion/react';
import type { ComponentPropsWithoutRef, ReactNode } from 'react';

const enterTransition = { duration: .16, ease: 'easeOut' } as const;

export function MotionProvider({ children }: { children: ReactNode }) {
  return <MotionConfig reducedMotion="user">{children}</MotionConfig>;
}

export function Enter({ children, className }: Pick<ComponentPropsWithoutRef<'div'>, 'children' | 'className'>) {
  const reducedMotion = useReducedMotion();

  return (
    <motion.div
      className={className}
      initial={reducedMotion ? false : { opacity: .72, y: 4 }}
      animate={{ opacity: 1, y: 0 }}
      transition={enterTransition}
    >
      {children}
    </motion.div>
  );
}
