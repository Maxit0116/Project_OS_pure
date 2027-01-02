/**
 * History swimlane chrome helpers: activity series, row filter, change bars, gravatar.
 */

export type SwimlaneActivityBucket = {
  /** YYYY-MM-DD (UTC) */
  day: string
  count: number
}

export function dayKeyFromIso(iso: string | undefined): string | null {
  if (!iso) return null
  const ms = Date.parse(iso)
  if (!Number.isFinite(ms)) return null
  return new Date(ms).toISOString().slice(0, 10)
}

/** Build a contiguous day series covering all commit dates (max 60 days). */
export function buildSwimlaneActivitySeries(
  authoredAts: readonly (string | undefined)[],
  maxDays = 60,
): SwimlaneActivityBucket[] {
  const counts = new Map<string, number>()
  let minDay: string | null = null
  let maxDay: string | null = null
  for (const iso of authoredAts) {
    const day = dayKeyFromIso(iso)
    if (!day) continue
    counts.set(day, (counts.get(day) ?? 0) + 1)
    if (!minDay || day < minDay) minDay = day
    if (!maxDay || day > maxDay) maxDay = day
  }
  if (!minDay || !maxDay) return []

  const start = Date.parse(`${minDay}T00:00:00.000Z`)
  const end = Date.parse(`${maxDay}T00:00:00.000Z`)
  if (!Number.isFinite(start) || !Number.isFinite(end)) return []

  const spanDays = Math.floor((end - start) / 86_400_000) + 1
  const clippedStart =
    spanDays > maxDays ? end - (maxDays - 1) * 86_400_000 : start

  const buckets: SwimlaneActivityBucket[] = []
  for (let t = clippedStart; t <= end; t += 86_400_000) {
    const day = new Date(t).toISOString().slice(0, 10)
    buckets.push({ day, count: counts.get(day) ?? 0 })
  }
  return buckets
}

export function rowMatchesSwimlaneFilter(
  row: {
    subject: string
    authorName?: string
    authorEmail?: string
    sha?: string
    refLabels: string[]
  },
  query: string,
): boolean {
  const q = query.trim().toLowerCase()
  if (!q) return true
  const hay = [
    row.subject,
    row.authorName ?? '',
    row.authorEmail ?? '',
    row.sha ?? '',
    ...row.refLabels,
  ]
    .join(' ')
    .toLowerCase()
  return hay.includes(q)
}

export function changeBarWidths(
  additions: number | undefined,
  deletions: number | undefined,
  maxTotal = 120,
): { addPct: number; delPct: number; total: number } {
  const add = Math.max(0, additions ?? 0)
  const del = Math.max(0, deletions ?? 0)
  const total = add + del
  if (total <= 0) return { addPct: 0, delPct: 0, total: 0 }
  const scale = Math.min(1, total / maxTotal)
  const addShare = add / total
  const delShare = del / total
  return {
    addPct: Math.round(addShare * scale * 100),
    delPct: Math.round(delShare * scale * 100),
    total,
  }
}

/** Tiny MD5 for Gravatar (public emails only; offline fails → letter avatar). */
export function md5Hex(input: string): string {
  // Compact implementation (RFC 1321) — sufficient for avatar URLs.
  function cmn(q: number, a: number, b: number, x: number, s: number, t: number) {
    a = (a + q + x + t) | 0
    return (((a << s) | (a >>> (32 - s))) + b) | 0
  }
  function ff(a: number, b: number, c: number, d: number, x: number, s: number, t: number) {
    return cmn((b & c) | (~b & d), a, b, x, s, t)
  }
  function gg(a: number, b: number, c: number, d: number, x: number, s: number, t: number) {
    return cmn((b & d) | (c & ~d), a, b, x, s, t)
  }
  function hh(a: number, b: number, c: number, d: number, x: number, s: number, t: number) {
    return cmn(b ^ c ^ d, a, b, x, s, t)
  }
  function ii(a: number, b: number, c: number, d: number, x: number, s: number, t: number) {
    return cmn(c ^ (b | ~d), a, b, x, s, t)
  }

  const bytes = new TextEncoder().encode(input)
  const withLen = new Uint8Array(((bytes.length + 8) >> 6 << 6) + 64)
  withLen.set(bytes)
  withLen[bytes.length] = 0x80
  const bitLen = bytes.length * 8
  const view = new DataView(withLen.buffer)
  view.setUint32(withLen.length - 8, bitLen >>> 0, true)
  view.setUint32(withLen.length - 4, Math.floor(bitLen / 0x1_0000_0000), true)

  let a0 = 0x67452301
  let b0 = 0xefcdab89
  let c0 = 0x98badcfe
  let d0 = 0x10325476

  for (let i = 0; i < withLen.length; i += 64) {
    const x = new Int32Array(16)
    for (let j = 0; j < 16; j += 1) {
      x[j] = view.getInt32(i + j * 4, true)
    }
    let a = a0
    let b = b0
    let c = c0
    let d = d0

    a = ff(a, b, c, d, x[0]!, 7, -680876936)
    d = ff(d, a, b, c, x[1]!, 12, -389564586)
    c = ff(c, d, a, b, x[2]!, 17, 606105819)
    b = ff(b, c, d, a, x[3]!, 22, -1044525330)
    a = ff(a, b, c, d, x[4]!, 7, -176418897)
    d = ff(d, a, b, c, x[5]!, 12, 1200080426)
    c = ff(c, d, a, b, x[6]!, 17, -1473231341)
    b = ff(b, c, d, a, x[7]!, 22, -45705983)
    a = ff(a, b, c, d, x[8]!, 7, 1770035416)
    d = ff(d, a, b, c, x[9]!, 12, -1958414417)
    c = ff(c, d, a, b, x[10]!, 17, -42063)
    b = ff(b, c, d, a, x[11]!, 22, -1990404162)
    a = ff(a, b, c, d, x[12]!, 7, 1804603682)
    d = ff(d, a, b, c, x[13]!, 12, -40341101)
    c = ff(c, d, a, b, x[14]!, 17, -1502002290)
    b = ff(b, c, d, a, x[15]!, 22, 1236535329)

    a = gg(a, b, c, d, x[1]!, 5, -165796510)
    d = gg(d, a, b, c, x[6]!, 9, -1069501632)
    c = gg(c, d, a, b, x[11]!, 14, 643717713)
    b = gg(b, c, d, a, x[0]!, 20, -373897302)
    a = gg(a, b, c, d, x[5]!, 5, -701558691)
    d = gg(d, a, b, c, x[10]!, 9, 38016083)
    c = gg(c, d, a, b, x[15]!, 14, -660478335)
    b = gg(b, c, d, a, x[4]!, 20, -405537848)
    a = gg(a, b, c, d, x[9]!, 5, 568446438)
    d = gg(d, a, b, c, x[14]!, 9, -1019803690)
    c = gg(c, d, a, b, x[3]!, 14, -187363961)
    b = gg(b, c, d, a, x[8]!, 20, 1163531501)
    a = gg(a, b, c, d, x[13]!, 5, -1444681467)
    d = gg(d, a, b, c, x[2]!, 9, -51403784)
    c = gg(c, d, a, b, x[7]!, 14, 1735328473)
    b = gg(b, c, d, a, x[12]!, 20, -1926607734)

    a = hh(a, b, c, d, x[5]!, 4, -378558)
    d = hh(d, a, b, c, x[8]!, 11, -2022574463)
    c = hh(c, d, a, b, x[11]!, 16, 1839030562)
    b = hh(b, c, d, a, x[14]!, 23, -35309556)
    a = hh(a, b, c, d, x[1]!, 4, -1530992060)
    d = hh(d, a, b, c, x[4]!, 11, 1272893353)
    c = hh(c, d, a, b, x[7]!, 16, -155497632)
    b = hh(b, c, d, a, x[10]!, 23, -1094730640)
    a = hh(a, b, c, d, x[13]!, 4, 681279174)
    d = hh(d, a, b, c, x[0]!, 11, -358537222)
    c = hh(c, d, a, b, x[3]!, 16, -722521979)
    b = hh(b, c, d, a, x[6]!, 23, 76029189)
    a = hh(a, b, c, d, x[9]!, 4, -640364487)
    d = hh(d, a, b, c, x[12]!, 11, -421815835)
    c = hh(c, d, a, b, x[15]!, 16, 530742520)
    b = hh(b, c, d, a, x[2]!, 23, -995338651)

    a = ii(a, b, c, d, x[0]!, 6, -198630844)
    d = ii(d, a, b, c, x[7]!, 10, 1126891415)
    c = ii(c, d, a, b, x[14]!, 15, -1416354905)
    b = ii(b, c, d, a, x[5]!, 21, -57434055)
    a = ii(a, b, c, d, x[12]!, 6, 1700485571)
    d = ii(d, a, b, c, x[3]!, 10, -1894986606)
    c = ii(c, d, a, b, x[10]!, 15, -1051523)
    b = ii(b, c, d, a, x[1]!, 21, -2054922799)
    a = ii(a, b, c, d, x[8]!, 6, 1873313359)
    d = ii(d, a, b, c, x[15]!, 10, -30611744)
    c = ii(c, d, a, b, x[6]!, 15, -1560198380)
    b = ii(b, c, d, a, x[13]!, 21, 1309151649)
    a = ii(a, b, c, d, x[4]!, 6, -145523070)
    d = ii(d, a, b, c, x[11]!, 10, -1120210379)
    c = ii(c, d, a, b, x[2]!, 15, 718787259)
    b = ii(b, c, d, a, x[9]!, 21, -343485551)

    a0 = (a0 + a) | 0
    b0 = (b0 + b) | 0
    c0 = (c0 + c) | 0
    d0 = (d0 + d) | 0
  }

  function toBytes(n: number) {
    return [
      n & 0xff,
      (n >>> 8) & 0xff,
      (n >>> 16) & 0xff,
      (n >>> 24) & 0xff,
    ]
  }
  const digest = [...toBytes(a0), ...toBytes(b0), ...toBytes(c0), ...toBytes(d0)]
  return digest.map((b) => b.toString(16).padStart(2, '0')).join('')
}

export function gravatarUrl(email: string, size = 36): string {
  const hash = md5Hex(email.trim().toLowerCase())
  return `https://www.gravatar.com/avatar/${hash}?s=${size}&d=404`
}
