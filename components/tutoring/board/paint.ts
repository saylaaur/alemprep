import { boardColors, type BoardBrush, type BoardPoint, type BoardStroke } from '@/lib/tutoring/board';

function paintPath(context: CanvasRenderingContext2D, brush: BoardBrush, points: BoardPoint[]) {
  const first = points[0];
  if (!first) return;
  context.save();
  const erasing = brush.tool === 'eraser';
  context.globalCompositeOperation = erasing ? 'destination-out' : 'source-over';
  context.lineWidth = erasing ? brush.size * 5 : brush.size;
  context.strokeStyle = boardColors[brush.color];
  context.fillStyle = boardColors[brush.color];
  context.lineJoin = 'round';
  context.lineCap = 'round';
  context.beginPath();
  if (points.length === 1 || (points.length === 2 && first[0] === points[1][0] && first[1] === points[1][1])) {
    context.arc(first[0], first[1], context.lineWidth / 2, 0, 2 * Math.PI);
    context.fill();
  } else {
    context.moveTo(first[0], first[1]);
    for (let index = 1; index < points.length; index++) {
      context.lineTo(points[index][0], points[index][1]);
    }
    context.stroke();
  }
  context.restore();
}

export function paintBoard(canvas: HTMLCanvasElement | null, strokes: BoardStroke[]) {
  const context = canvas?.getContext('2d');
  if (!canvas || !context) return;
  context.clearRect(0, 0, canvas.width, canvas.height);
  for (const stroke of strokes) paintPath(context, stroke, stroke.points);
}

export function paintPoint(canvas: HTMLCanvasElement | null, brush: BoardBrush, from: BoardPoint, to: BoardPoint) {
  const context = canvas?.getContext('2d');
  if (context) paintPath(context, brush, [from, to]);
}

export function boardChannelName(lessonId: string, session: string) {
  return `alemprep-lesson-board:${lessonId}:${session}`;
}
