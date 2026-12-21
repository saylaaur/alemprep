import type { ComponentProps } from 'react';
import { boardHeight, boardWidth } from '@/lib/tutoring/board';
import { cn } from '@/lib/utils';

export function BoardCanvas({ className, ...props }: ComponentProps<'canvas'>) {
  return <canvas
    {...props}
    width={boardWidth}
    height={boardHeight}
    className={cn('block aspect-video w-full rounded-xl bg-white [background-image:radial-gradient(#d8e2e1_1px,transparent_1px)] [background-size:20px_20px]', className)}
  />;
}
