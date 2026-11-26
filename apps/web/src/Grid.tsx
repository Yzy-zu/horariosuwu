import { DAY_NAMES, FIRST_HOUR, SLOTS_PER_DAY, type Block } from '@horarios/engine';

const PALETTE = ['#DCE7FF', '#E9E1FA', '#E6F2CC', '#FBE3D3', '#D9F0F2', '#FCE8F3', '#FFF3C4', '#E4E9F2'];
const colorOf = (s: string) => PALETTE[[...s].reduce((a, c) => a + c.charCodeAt(0), 0) % PALETTE.length];

export interface GridBlock extends Pick<Block, 'day' | 'start' | 'len' | 'subjectId' | 'roomId'> { label?: string; sub?: string; mark?: 'new' | 'moved' }

/** Cuadrícula semanal (lun–vie, 07:00–20:00). */
export function Grid({ blocks, from = 0, to = SLOTS_PER_DAY }: { blocks: GridBlock[]; from?: number; to?: number }) {
  const at = (d: number, s: number) => blocks.find((b) => b.day === d && b.start === s);
  const covered = (d: number, s: number) => blocks.some((b) => b.day === d && s > b.start && s < b.start + b.len);
  const rows = Array.from({ length: to - from }, (_, i) => from + i);
  return (
    <table className="tt" aria-label="Horario semanal">
      <thead><tr><th />{DAY_NAMES.map((d) => <th key={d}>{d}</th>)}</tr></thead>
      <tbody>
        {rows.map((s) => (
          <tr key={s}>
            <td className="h">{String(FIRST_HOUR + s).padStart(2, '0')}:00</td>
            {DAY_NAMES.map((_, d) => {
              if (covered(d, s)) return null;
              const b = at(d, s);
              if (!b) return <td key={d} />;
              return (
                <td key={d} rowSpan={Math.min(b.len, to - s)}>
                  <div className={`blk ${b.mark ?? ''}`} style={{ background: colorOf(b.subjectId), height: '100%' }} title={`${b.label ?? b.subjectId} · ${b.roomId}`}>
                    <b>{b.label ?? b.subjectId}</b><br />{b.sub ?? b.roomId}
                  </div>
                </td>
              );
            })}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
