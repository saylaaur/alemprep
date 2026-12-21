'use client';

import { useEffect, useRef } from 'react';
import { useTranslations } from 'next-intl';
import { boardMessage, type BoardDrawing, type BoardMessage } from '@/lib/tutoring/board';
import { BoardCanvas } from './BoardCanvas';
import { boardChannelName, paintBoard, paintPoint } from './paint';

export function BoardPresentation({ lessonId, session, drawing }: {
  lessonId: string;
  session?: string;
  drawing: BoardDrawing;
}) {
  const t = useTranslations('tutoring.board');
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    paintBoard(canvas.current, drawing.strokes);
    if (!session || typeof BroadcastChannel === 'undefined') return;
    const channel = new BroadcastChannel(boardChannelName(lessonId, session));
    channel.onmessage = (event) => {
      const parsed = boardMessage.safeParse(event.data);
      if (!parsed.success) return;
      const message = parsed.data;
      if (message.kind === 'snapshot') paintBoard(canvas.current, message.drawing.strokes);
      if (message.kind === 'point') paintPoint(canvas.current, message.brush, message.from, message.to);
    };
    channel.postMessage({ kind: 'request' } satisfies BoardMessage);
    return () => channel.close();
  }, [drawing, lessonId, session]);

  return <main className="grid min-h-dvh place-items-center bg-slate-950 p-2">
    <BoardCanvas ref={canvas} className="w-[min(calc(100vw_-_1rem),calc((100dvh_-_1rem)*16/9))]" aria-label={t('canvas')} />
  </main>;
}
