import { heatFill } from '../heatColor';

describe('heatFill', () => {
  it('maps every level', () => {
    expect(heatFill(-1)).toBe('transparent');
    expect(heatFill(0)).toBe('#0a1a12');
    expect(heatFill(1)).toBe('#065f3a');
    expect(heatFill(2)).toBe('#0aa864');
    expect(heatFill(3)).toBe('#00ff9c');
    expect(heatFill(4)).toBe('#00ff9c');
  });
});
