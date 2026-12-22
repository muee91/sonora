import { expect, test } from 'vitest'
import { flashBars } from '../flashBars'

test('preserves the exact prefix only at aligned voice boundaries', () => {
  const header = 'X:1\r\nV: A\r\nV: B\r\nK:C\r\n'
  const first = 'V: A\n"G|7"C|D| % |\nw: a|b\nV: B\nE|F||'
  const abc = header + first + '\nV: A\nG|\nV: B\nz|'
  expect(flashBars(abc)).toEqual([{bar:1,end:header.length},{bar:3,end:header.length+first.length}])
  expect(flashBars('K:C\n[V:A]C|[V:B]D|')).toEqual([])
  expect(flashBars('K:C\nC|D|').map(p=>p.bar)).toEqual([1,2])
})
