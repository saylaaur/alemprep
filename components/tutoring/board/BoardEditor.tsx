'use client';

import { useCallback, useEffect, useRef, useState, type PointerEvent } from 'react';
import { Eraser, ExternalLink, Pencil, Trash2, Undo2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { saveLessonBoard } from '@/lib/tutoring/board-actions';
import {
  boardColor, boardColors, boardHeight, boardMessage, boardWidth, maxBoardPoints, maxPointsPerStroke, maxStrokes,
  type BoardBrush, type BoardDrawing, type BoardMessage, type BoardPoint, type BoardStroke, type SaveBoardResult,
} from '@/lib/tutoring/board';
import { BoardCanvas } from './BoardCanvas';
import { boardChannelName, paintBoard, paintPoint } from './paint';

type ActiveStroke = { pointerId: number; stroke: BoardStroke; brush: BoardBrush };
type SaveProblem = Exclude<SaveBoardResult['status'], 'saved'>;
const sizes: BoardBrush['size'][] = [3, 6, 10];

function canvasPoint(event: PointerEvent<HTMLCanvasElement>): BoardPoint {
  const rect = event.currentTarget.getBoundingClientRect();
  return [
    Math.round(Math.min(boardWidth, Math.max(0, (event.clientX - rect.left) * boardWidth / rect.width))),
    Math.round(Math.min(boardHeight, Math.max(0, (event.clientY - rect.top) * boardHeight / rect.height))),
  ];
}

export function BoardEditor({ lessonId, session, drawing, revision, shareHref }: {
  lessonId: string;
  session: string;
  drawing: BoardDrawing;
  revision: number;
  shareHref: string;
}) {
  const t = useTranslations('tutoring.board');
  const canvas = useRef<HTMLCanvasElement>(null);
  const channel = useRef<BroadcastChannel | null>(null);
  const active = useRef<ActiveStroke | null>(null);
  const current = useRef(drawing);
  const savedRevision = useRef(revision);
  const inFlight = useRef(false);
  const [draft, setDraft] = useState(drawing);
  const [saved, setSaved] = useState(drawing);
  const [presentation] = useState({ session, href: shareHref });
  const [hasSaved, setHasSaved] = useState(revision > 0);
  const [brush, setBrush] = useState<BoardBrush>({ tool: 'pen', color: 'ink', size: 6 });
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<SaveProblem | null>(null);
  const [clearPrompt, setClearPrompt] = useState(false);
  const usedPoints = draft.strokes.reduce((total, stroke) => total + stroke.points.length, 0);
  const full = draft.strokes.length >= maxStrokes || usedPoints >= maxBoardPoints;
  const dirty = draft !== saved;

  function send(message: BoardMessage) {
    channel.current?.postMessage(message);
  }

  useEffect(() => {
    paintBoard(canvas.current, current.current.strokes);
  }, []);

  useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') return;
    const connection = new BroadcastChannel(boardChannelName(lessonId, presentation.session));
    channel.current = connection;
    connection.postMessage({ kind: 'snapshot', drawing: current.current } satisfies BoardMessage);
    connection.onmessage = (event) => {
      const incoming = boardMessage.safeParse(event.data);
      if (!incoming.success || incoming.data.kind !== 'request') return;
      const snapshot = active.current
        ? { ...current.current, strokes: [...current.current.strokes, active.current.stroke] }
        : current.current;
      connection.postMessage({ kind: 'snapshot', drawing: snapshot } satisfies BoardMessage);
    };
    return () => {
      channel.current = null;
      connection.close();
    };
  }, [lessonId, presentation.session]);

  const persist = useCallback(async () => {
    if (inFlight.current || problem === 'conflict' || current.current === saved) return;
    const submitted = current.current;
    inFlight.current = true;
    setBusy(true);
    setProblem(null);
    try {
      const result = await saveLessonBoard({ lessonId, revision: savedRevision.current, drawing: submitted });
      if (result.status === 'saved') {
        savedRevision.current = result.revision;
        setSaved(submitted);
        setHasSaved(true);
      } else {
        setProblem(result.status);
      }
    } catch {
      setProblem('unavailable');
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }, [lessonId, problem, saved]);

  useEffect(() => {
    if (!dirty || busy || problem) return;
    const timeout = window.setTimeout(() => void persist(), 800);
    return () => window.clearTimeout(timeout);
  }, [dirty, busy, draft, problem, persist]);

  useEffect(() => {
    if (!dirty) return;
    const protectDraft = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', protectDraft);
    return () => window.removeEventListener('beforeunload', protectDraft);
  }, [dirty]);

  function commit(strokes: BoardStroke[]) {
    const next = { version: 1, strokes } satisfies BoardDrawing;
    current.current = next;
    setDraft(next);
    paintBoard(canvas.current, strokes);
    send({ kind: 'snapshot', drawing: next });
  }

  function startStroke(event: PointerEvent<HTMLCanvasElement>) {
    if (active.current || full || event.button !== 0 || !event.isPrimary) return;
    const point = canvasPoint(event);
    active.current = { pointerId: event.pointerId, brush, stroke: { ...brush, points: [point] } };
    event.currentTarget.setPointerCapture(event.pointerId);
    paintPoint(canvas.current, brush, point, point);
    send({ kind: 'point', brush, from: point, to: point });
  }

  function extendStroke(event: PointerEvent<HTMLCanvasElement>) {
    const ink = active.current;
    if (!ink || ink.pointerId !== event.pointerId || ink.stroke.points.length >= maxPointsPerStroke
      || usedPoints + ink.stroke.points.length >= maxBoardPoints) return;
    const last = ink.stroke.points[ink.stroke.points.length - 1];
    const point = canvasPoint(event);
    if (Math.abs(point[0] - last[0]) + Math.abs(point[1] - last[1]) < 2) return;
    ink.stroke.points.push(point);
    paintPoint(canvas.current, ink.brush, last, point);
    send({ kind: 'point', brush: ink.brush, from: last, to: point });
  }

  function finishStroke(event: PointerEvent<HTMLCanvasElement>) {
    const ink = active.current;
    if (!ink || ink.pointerId !== event.pointerId) return;
    active.current = null;
    commit([...current.current.strokes, ink.stroke]);
  }

  return <div className="grid gap-4">
    <div className="flex flex-wrap items-center gap-2 rounded-2xl border bg-card p-2.5" role="group" aria-label={t('tools')}>
      <Button type="button" variant={brush.tool === 'pen' ? 'default' : 'outline'} size="sm" aria-pressed={brush.tool === 'pen'}
        onClick={() => setBrush((previous) => ({ ...previous, tool: 'pen' }))}>
        <Pencil className="size-4" aria-hidden /> {t('pen')}
      </Button>
      <Button type="button" variant={brush.tool === 'eraser' ? 'default' : 'outline'} size="sm" aria-pressed={brush.tool === 'eraser'}
        onClick={() => setBrush((previous) => ({ ...previous, tool: 'eraser' }))}>
        <Eraser className="size-4" aria-hidden /> {t('eraser')}
      </Button>
      <div className="flex gap-1.5 px-1" role="group" aria-label={t('color')}>
        {boardColor.options.map((name) => {
          const selected = brush.tool === 'pen' && brush.color === name;
          return <button key={name} type="button" aria-pressed={selected}
            aria-label={t(`colors.${name}`)} title={t(`colors.${name}`)}
            onClick={() => setBrush((previous) => ({ ...previous, tool: 'pen', color: name }))}
            className={`grid size-8 place-items-center rounded-full border ${selected ? 'border-primary ring-2 ring-primary/20' : 'border-border'}`}>
            <span className="size-4 rounded-full" style={{ backgroundColor: boardColors[name] }} />
          </button>;
        })}
      </div>
      <label className="flex items-center gap-2 px-1 text-sm">{t('size')}
        <select className="rounded-lg border bg-background px-2 py-1" value={brush.size}
          onChange={(event) => {
            const size = sizes.find((item) => String(item) === event.target.value);
            if (size) setBrush((previous) => ({ ...previous, size }));
          }}>
          {sizes.map((size, index) => <option key={size} value={size}>{t(`sizes.${index}`)}</option>)}
        </select>
      </label>
      <Button type="button" variant="outline" size="sm" disabled={draft.strokes.length === 0}
        onClick={() => { if (!active.current) commit(current.current.strokes.slice(0, -1)); }}>
        <Undo2 className="size-4" aria-hidden /> {t('undo')}
      </Button>
      <Button type="button" variant="ghost" size="sm" disabled={draft.strokes.length === 0}
        onClick={() => setClearPrompt(true)}>
        <Trash2 className="size-4" aria-hidden /> {t('clear')}
      </Button>
    </div>
    {clearPrompt && <div className="flex flex-wrap items-center gap-2 rounded-xl border bg-card p-3">
      <p className="text-sm">{t('clearPrompt')}</p>
      <Button variant="destructive" size="sm" onClick={() => { if (!active.current) commit([]); setClearPrompt(false); }}>{t('confirmClear')}</Button>
      <Button variant="ghost" size="sm" onClick={() => setClearPrompt(false)}>{t('cancel')}</Button>
    </div>}
    <div className="rounded-2xl border bg-card p-2 shadow-sm">
      <BoardCanvas ref={canvas} className="touch-none cursor-crosshair" aria-label={t('canvas')}
        onPointerDown={startStroke} onPointerMove={extendStroke} onPointerUp={finishStroke}
        onPointerCancel={finishStroke} onLostPointerCapture={finishStroke} />
    </div>
    {full && <p className="text-sm text-muted-foreground">{t('full')}</p>}
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="flex flex-wrap gap-2">
        <Button type="button" onClick={() => void persist()} disabled={!dirty || busy || problem === 'conflict'}>
          {t('save')}
        </Button>
        <Button asChild variant="outline">
          <a href={presentation.href} target="_blank" rel="noopener noreferrer" onClick={() => {
            const currentUrl = new URL(window.location.href);
            if (currentUrl.searchParams.get('session') === presentation.session) return;
            currentUrl.searchParams.set('session', presentation.session);
            window.history.replaceState(window.history.state, '', currentUrl);
          }}>
            {t('present')} <ExternalLink className="size-4" aria-hidden />
          </a>
        </Button>
      </div>
      <p role={problem ? 'alert' : 'status'} className="text-sm text-muted-foreground">
        {problem ? t(`errors.${problem}`) : t(busy ? 'saving' : dirty ? 'unsaved' : hasSaved ? 'saved' : 'autoSave')}
      </p>
    </div>
    <p className="text-sm text-muted-foreground">{t('meetHelp')}</p>
  </div>;
}
