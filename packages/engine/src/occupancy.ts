import { CELLS } from './grid';
import type { Block } from './types';

/**
 * Índice de ocupación: para cada recurso (grupo, profesor, aula) guarda qué bloque
 * ocupa cada celda de la semana. Comprobar disponibilidad es O(duración).
 * Está pensado para la búsqueda con retroceso: add/pop siguen disciplina de pila.
 */
export class Occupancy {
  private owner = new Map<string, Int32Array>();
  readonly store: Block[] = [];
  private active: boolean[] = [];
  private load = new Map<string, number>();
  private byGroup = new Map<string, Set<number>>();

  constructor(blocks: Block[] = []) {
    for (const b of blocks) this.add(b);
  }

  private arr(key: string): Int32Array {
    let a = this.owner.get(key);
    if (!a) {
      a = new Int32Array(CELLS).fill(-1);
      this.owner.set(key, a);
    }
    return a;
  }

  private mark(i: number): void {
    const b = this.store[i];
    const base = b.day * 13 + b.start;
    for (const key of [`g:${b.groupId}`, `t:${b.teacherId}`, `r:${b.roomId}`]) {
      const a = this.arr(key);
      for (let k = 0; k < b.len; k++) a[base + k] = i;
    }
    this.load.set(b.teacherId, (this.load.get(b.teacherId) ?? 0) + b.len);
    let set = this.byGroup.get(b.groupId);
    if (!set) this.byGroup.set(b.groupId, (set = new Set()));
    set.add(i);
    this.active[i] = true;
  }

  private unmark(i: number): void {
    const b = this.store[i];
    const base = b.day * 13 + b.start;
    for (const key of [`g:${b.groupId}`, `t:${b.teacherId}`, `r:${b.roomId}`]) {
      const a = this.arr(key);
      for (let k = 0; k < b.len; k++) if (a[base + k] === i) a[base + k] = -1;
    }
    this.load.set(b.teacherId, (this.load.get(b.teacherId) ?? 0) - b.len);
    this.byGroup.get(b.groupId)?.delete(i);
    this.active[i] = false;
  }

  /** Agrega un bloque nuevo y devuelve su índice. */
  add(b: Block): number {
    const i = this.store.length;
    this.store.push(b);
    this.mark(i);
    return i;
  }

  /** Deshace el último add (disciplina de pila). */
  pop(): void {
    const i = this.store.length - 1;
    this.unmark(i);
    this.store.pop();
    this.active.pop();
  }

  /** Libera temporalmente un bloque existente (expulsión). */
  release(i: number): void {
    this.unmark(i);
  }

  /** Restaura un bloque liberado con release. */
  restore(i: number): void {
    this.mark(i);
  }

  isFree(key: string, base: number, len: number): boolean {
    const a = this.owner.get(key);
    if (!a) return true;
    for (let k = 0; k < len; k++) if (a[base + k] !== -1) return false;
    return true;
  }

  /** Índices de bloques que ocupan alguna celda del rango. */
  owners(key: string, base: number, len: number, into: Set<number>): void {
    const a = this.owner.get(key);
    if (!a) return;
    for (let k = 0; k < len; k++) {
      const o = a[base + k];
      if (o !== -1) into.add(o);
    }
  }

  teacherLoad(teacherId: string): number {
    return this.load.get(teacherId) ?? 0;
  }

  groupBlocks(groupId: string): Block[] {
    const set = this.byGroup.get(groupId);
    if (!set) return [];
    const out: Block[] = [];
    for (const i of set) out.push(this.store[i]);
    return out;
  }

  isActive(i: number): boolean {
    return this.active[i] === true;
  }
}
