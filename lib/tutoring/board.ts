import { z } from 'zod';

export const boardWidth = 1600;
export const boardHeight = 900;
export const maxStrokes = 512;
export const maxPointsPerStroke = 2048;
export const maxBoardPoints = 24000;
export const boardColors = {
  ink: '#162628',
  green: '#047857',
  blue: '#1d4ed8',
  red: '#b91c1c',
} as const;

export const boardColor = z.enum(['ink', 'green', 'blue', 'red']);
export const boardSize = z.union([z.literal(3), z.literal(6), z.literal(10)]);
const point = z.tuple([
  z.number().int().min(0).max(boardWidth),
  z.number().int().min(0).max(boardHeight),
]);
const brush = z.object({
  tool: z.enum(['pen', 'eraser']),
  color: boardColor,
  size: boardSize,
}).strict();
const stroke = brush.extend({ points: z.array(point).min(1).max(maxPointsPerStroke) });
export const boardDrawing = z.object({
  version: z.literal(1),
  strokes: z.array(stroke).max(maxStrokes),
}).strict().refine((drawing) => drawing.strokes.reduce((sum, item) => sum + item.points.length, 0) <= maxBoardPoints);
export type BoardDrawing = z.infer<typeof boardDrawing>;
export type BoardStroke = z.infer<typeof stroke>;
export type BoardBrush = z.infer<typeof brush>;
export type BoardPoint = z.infer<typeof point>;
export const blankBoard: BoardDrawing = { version: 1, strokes: [] };

const timestamp = z.iso.datetime({ offset: true });
export const boardRevision = z.number().int().min(0).max(2147483646);
export const lessonBoard = z.object({
  title: z.string(),
  drawing: boardDrawing.nullable(),
  revision: boardRevision,
  updatedAt: timestamp.nullable(),
});
export const boardArchive = z.object({
  groupName: z.string(),
  boards: z.array(z.object({ id: z.uuid(), title: z.string(), startsAt: timestamp, updatedAt: timestamp })),
});
export const savedBoard = z.discriminatedUnion('status', [
  z.object({ status: z.literal('saved'), revision: boardRevision, updatedAt: timestamp }),
  z.object({ status: z.enum(['denied', 'conflict', 'unavailable', 'invalid']) }),
]);
export type SaveBoardResult = z.infer<typeof savedBoard>;

export const boardMessage = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('request') }),
  z.object({ kind: z.literal('snapshot'), drawing: boardDrawing }),
  z.object({ kind: z.literal('point'), brush, from: point, to: point }),
]);
export type BoardMessage = z.infer<typeof boardMessage>;
