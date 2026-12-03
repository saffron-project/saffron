import { expect, it } from 'vitest';
import { inTriangle } from '../src/ui-kit/menu';

it('recognizes pointer motion through the submenu safety triangle in both directions', () => {
  const apex = { x: 100, y: 150 },
    top = { x: 220, y: 100 },
    bottom = { x: 220, y: 260 };
  expect(inTriangle({ x: 160, y: 170 }, apex, top, bottom)).toBe(true);
  expect(inTriangle({ x: 110, y: 230 }, apex, top, bottom)).toBe(false);
  expect(
    inTriangle(
      { x: 160, y: 170 },
      { x: 220, y: 150 },
      { x: 100, y: 100 },
      { x: 100, y: 260 },
    ),
  ).toBe(true);
});
