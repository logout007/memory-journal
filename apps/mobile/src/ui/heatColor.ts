import type { HeatDay } from '@memory-journal/core';
import { c } from './theme';

type Level = HeatDay['level'];

/** Fill colour per heatmap level. -1 (no entry) is transparent. */
export function heatFill(level: Level): string {
  switch (level) {
    case 0:
      return '#0a1a12';
    case 1:
      return '#065f3a';
    case 2:
      return '#0aa864';
    case 3:
    case 4:
      return c.glow;
    default:
      return 'transparent';
  }
}
