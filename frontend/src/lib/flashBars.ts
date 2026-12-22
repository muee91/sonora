// Flash forks only exact source prefixes. Keep offsets in the unnormalized text.
export function flashBars(source: string) {
  const key = /^K:[^\n]*\n/m.exec(source)
  if (!key || /\[V:|^X:.*\n[\s\S]*^X:/m.test(source)) return []
  const start = key.index + key[0].length
  const voices = [...new Set(Array.from(source.matchAll(/^\s*V:\s*(\S+)/gm), m => m[1]))]
  if (!voices.length) voices.push('default')
  let voice = 0
  const counts = voices.map(() => 0)
  const pending = voices.map(() => false)
  const points = [{ bar: 1, end: start }]
  for (const line of source.slice(start).matchAll(/[^\n]+/g)) {
    const id = line[0].match(/^\s*V:\s*(\S+)/)
    if (id) voice = voices.indexOf(id[1])
    if (/^\s*[A-Za-z]:/.test(line[0])) continue
    for (const token of line[0].matchAll(/%.*|"[^"]*"|![^!]*!|\[[^\]]*\]|[:|]*\|[:|\]]*|Z\d+|[A-Ga-gzZx]/g)) {
      const t = token[0]
      if (/^["!%]/.test(t)) continue
      if (/^Z\d/.test(t)) return []
      if (!/^[:|]/.test(t)) {
        if (!/^\[[A-Za-z]:/.test(t)) pending[voice] = true
        continue
      }
      if (!pending[voice]) continue
      pending[voice] = false
      counts[voice]++
      if (!pending.some(Boolean) && counts.every(n => n === counts[0]))
        points.push({bar: counts[0]+1, end: start + line.index + token.index + t.length})
    }
  }
  return points.filter(p => counts.every((n,i) => n + Number(pending[i]) >= p.bar))
}
