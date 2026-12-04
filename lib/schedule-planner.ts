/* ───────────── Armar horario ─────────────
 * Lee el PDF de oferta de horarios de la universidad (texto con posiciones, vía pdf.js) y busca las combinaciones
 * de grupos sin cruces que mejor cumplen tus preferencias. Todo corre en el navegador: el PDF no sale del dispositivo.
 *
 * Lector en dos modos:
 *  · «cuadrícula»: una columna por día (LUNES … SÁBADO) con la franja en la celda («06-08», «7:00 - 8:50»).
 *  · «lista»: una fila por sesión, con el día y la hora como texto («Lunes 8:00 a 10:00», «MI 07-09»).
 * Las columnas de código, grupo, nombre, salón y docente se reconocen por su encabezado y por la forma del contenido. */

export type PSession = { d: number; s: number; e: number; room?: string } // d: 0=Lunes … 5=Sábado · s/e: minutos desde medianoche
export type PGroup = { g: string; virtual?: boolean; teacher?: string; ses: PSession[] }
export type PCourse = { code: string; name: string; cat?: string; groups: PGroup[] }
export type FreeDay = "mon" | "fri" | "any" | "none"
export type PlanPrefs = { end: number; start: number; free: FreeDay; w: Record<WeightKey, number> } // end/start en horas
export type WeightKey = "gap" | "late" | "free" | "early" | "days"
/** Lo que se guarda por semestre: la oferta leída, lo elegido y qué materia de Mi semestre corresponde a cada código. */
export type SavedPlan = { courses: PCourse[]; sel: string[]; pins: Record<string, string>; prefs: PlanPrefs; links: Record<string, string>; file?: string }

export const DEFAULT_PREFS: PlanPrefs = { end: 12, start: 6, free: "any", w: { gap: 4, late: 3, free: 3, early: 1, days: 1 } }

/* ───────────── PDF → texto con posiciones ───────────── */

export type PdfItem = { t: string; x0: number; x1: number; y: number; h: number }

const PDFJS = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/"
type PdfJs = { getDocument: (o: { data: ArrayBuffer }) => { promise: Promise<any> }; GlobalWorkerOptions: { workerSrc: string } } // eslint-disable-line @typescript-eslint/no-explicit-any
let pdfjs: Promise<PdfJs> | null = null

/** pdf.js se descarga solo al abrir un PDF (unos 300 kB), no con la app. */
function loadPdfJs(): Promise<PdfJs> {
  return (pdfjs ??= new Promise<PdfJs>((resolve, reject) => {
    const w = window as unknown as { pdfjsLib?: PdfJs }
    const ready = () => { w.pdfjsLib!.GlobalWorkerOptions.workerSrc = PDFJS + "pdf.worker.min.js"; resolve(w.pdfjsLib!) }
    if (w.pdfjsLib) return ready()
    const s = document.createElement("script")
    s.src = PDFJS + "pdf.min.js"
    s.onload = ready
    s.onerror = () => { pdfjs = null; reject(new Error("No se pudo cargar el lector de PDF. Revisa tu conexión.")) }
    document.head.appendChild(s)
  }))
}

export async function readPdf(buf: ArrayBuffer): Promise<PdfItem[][]> {
  const lib = await loadPdfJs()
  const doc = await lib.getDocument({ data: buf }).promise
  const pages: PdfItem[][] = []
  for (let p = 1; p <= doc.numPages; p++) {
    const tc = await (await doc.getPage(p)).getTextContent()
    pages.push(tc.items
      .filter((i: { str?: string }) => i.str?.trim())
      .map((i: { str: string; width: number; transform: number[] }) => ({ t: i.str.trim(), x0: i.transform[4], x1: i.transform[4] + i.width, y: i.transform[5], h: Math.abs(i.transform[3]) || 8 })))
  }
  return pages
}

/* ───────────── Reconocimiento ───────────── */

type Cell = { t: string; x0: number; x1: number; x: number }
type Col = { kind: "code" | "group" | "name" | "room" | "teacher" | "mod" | "day" | "time" | "start" | "end" | "other"; x: number; d?: number }

const DAY_HEAD = [/^lu(n(es)?)?\.?$/i, /^ma(r(tes)?)?\.?$/i, /^mi([eé](r(c(oles)?)?)?)?\.?$/i, /^ju(e(v(es)?)?)?\.?$/i, /^vi(e(r(nes)?)?)?\.?$/i, /^s[aá](b(ado)?)?\.?$/i]
const DAY_WORD = /(?<!\p{L})(lunes|martes|mi[eé]rcoles|jueves|viernes|s[aá]bado|lun|mar|mi[eé]|jue|vie|s[aá]b|lu|ma|mi|ju|vi|sa)\.?(?!\p{L})/giu
const DAY_OF: Record<string, number> = { lu: 0, ma: 1, mi: 2, ju: 3, vi: 4, sa: 5, sá: 5 }
const dayIndex = (w: string) => DAY_OF[w.toLowerCase().slice(0, 2)] ?? -1
const T = String.raw`(\d{1,2})(?:[:.h]?(\d{2}))?\s*([ap]\.?\s?m\.?)?`
const RANGE = new RegExp(`${T}\\s*(?:-|–|—|a|al|to|hasta)\\s*${T}`, "gi")
const SINGLE = new RegExp(`^${T}$`, "i")

const toMin = (h: string, m: string | undefined, ap: string | undefined) => {
  let hh = Number(h)
  if (ap) { const pm = /p/i.test(ap); if (pm && hh < 12) hh += 12; if (!pm && hh === 12) hh = 0 }
  return hh * 60 + Number(m ?? 0)
}
/** Franja válida de clase (entre 5:00 y 23:59, de 20 min a 6 h). «2-4» sin am/pm se lee como tarde. */
function franja(s: number, e: number): [number, number] | null {
  if (s < 300 && e < 300 + 360) { s += 720; e += 720 }
  if (e <= s && e + 720 > s) e += 720
  return s >= 300 && e <= 1439 && e - s >= 20 && e - s <= 360 ? [s, e] : null
}
export function parseRanges(text: string): [number, number][] {
  const out: [number, number][] = []
  for (const m of text.matchAll(RANGE)) {
    const ap2 = m[6], ap1 = m[3] ?? (ap2 && Number(m[1]) <= Number(m[4]) ? ap2 : undefined)
    const r = franja(toMin(m[1], m[2], ap1), toMin(m[4], m[5], ap2))
    if (r) out.push(r)
  }
  return out
}
/** Una hora suelta («8:00», «2 pm»); un número solo («61») no cuenta: puede ser un grupo. */
const single = (t: string) => {
  const s = t.trim()
  if (!/^\d{1,2}[:.h]\d{2}\s*([ap]\.?\s?m\.?)?$|^\d{1,2}\s*[ap]\.?\s?m\.?$/i.test(s)) return null
  const m = SINGLE.exec(s)!
  return toMin(m[1], m[2], m[3])
}

const letters = (t: string) => (t.match(/\p{L}/gu) ?? []).length
const looksCode = (t: string) => /^(?=.*\d)(?=.*\p{L})[\p{L}\d][\p{L}\d.\-_/]{3,}$/u.test(t) || /^\d{5,}$/.test(t)
const looksGroup = (t: string) => /^[A-Z]{0,2}-?\d{1,4}[A-Z]?$/i.test(t)

function headerKind(t: string): Col["kind"] | null {
  const s = t.trim()
  if (s.length > 28) return null
  if (/nombre|asignatura|materia|curso|actividad/i.test(s) && !/^c[oó]d/i.test(s)) return "name"
  if (/^(c[oó]d(igo)?|clave|sigla|nrc|id)\b/i.test(s)) return "code"
  if (/^(gpr|grupo|grp?|gr\.?|secc?(i[oó]n)?\.?|paralelo|sec\.?)$/i.test(s)) return "group"
  if (/aula|sal[oó]n|^sala$|lugar|ubicaci[oó]n/i.test(s)) return "room"
  if (/docente|profesor|instructor/i.test(s)) return "teacher"
  if (/^(m|mod(alidad)?\.?)$/i.test(s)) return "mod"
  if (/^d[ií]as?$/i.test(s)) return "day"
  if (/^(hora(rio)?s?|franja)$/i.test(s)) return "time"
  if (/^(hora\s*)?(inicio|desde)$/i.test(s)) return "start"
  if (/^(hora\s*)?(fin(al)?|hasta)$/i.test(s)) return "end"
  if (/^(p|per(iodicidad)?|niv(el)?\.?|cr[eé]d(itos)?\.?|cupos?|sem\.?|jornada)$/i.test(s)) return "other"
  return null
}

/** Agrupa por renglón (misma altura) y une en celdas los trozos de texto pegados. */
function rowsOf(items: PdfItem[]): Cell[][] {
  const sorted = [...items].sort((a, b) => b.y - a.y || a.x0 - b.x0)
  const rows: { y: number; items: PdfItem[] }[] = []
  for (const i of sorted) {
    const r = rows.at(-1)
    if (r && Math.abs(r.y - i.y) < Math.min(3, i.h * 0.4 + 0.5)) r.items.push(i)
    else rows.push({ y: i.y, items: [i] })
  }
  return rows.map((r) => {
    const cells: Cell[] = []
    for (const i of r.items.sort((a, b) => a.x0 - b.x0)) {
      const c = cells.at(-1)
      if (c && i.x0 - c.x1 < Math.max(2.2, i.h * 0.28)) { c.t += (i.x0 - c.x1 > 0.8 ? " " : "") + i.t; c.x1 = i.x1 }
      else cells.push({ t: i.t, x0: i.x0, x1: i.x1, x: 0 })
    }
    for (const c of cells) c.x = (c.x0 + c.x1) / 2
    return cells
  })
}

/** ¿Es un renglón de encabezado? Cuadrícula: 3+ días y alguna columna de datos. Lista: 3+ columnas conocidas. */
function headerOf(row: Cell[]): Col[] | null {
  if (row.some((c) => parseRanges(c.t).length)) return null // un renglón con horas es de datos
  const cols: Col[] = []
  for (const c of row) {
    const d = DAY_HEAD.findIndex((re) => re.test(c.t))
    const k = d >= 0 ? "day" : headerKind(c.t)
    if (k) cols.push(d >= 0 ? { kind: k, x: c.x, d } : { kind: k, x: c.x })
  }
  const data = new Set(cols.filter((c) => c.kind !== "day" && c.kind !== "other").map((c) => c.kind))
  if (new Set(cols.filter((c) => c.kind === "day").map((c) => c.d)).size >= 3 && data.size >= 1) return cols
  return data.size >= 3 ? cols.filter((c) => c.kind !== "day" || false) : null
}

type Row = { code: string; group: string; name: string[]; room: string; teacher: string; virtual: boolean; ses: PSession[]; dayText: { d: number; t: string }[] }

function nearest(cols: Col[], x: number, pred: (c: Col) => boolean = () => true) {
  let best: Col | null = null
  for (const c of cols) if (pred(c) && (!best || Math.abs(c.x - x) < Math.abs(best.x - x))) best = c
  return best
}

/** Una fila → sus partes, según las columnas del encabezado y la forma de cada celda. */
function readRow(cells: Cell[], cols: Col[], grid: boolean): Row {
  const r: Row = { code: "", group: "", name: [], room: "", teacher: "", virtual: false, ses: [], dayText: [] }
  const dayCols = cols.filter((c) => c.kind === "day")
  const firstDayX = grid ? Math.min(...dayCols.map((c) => c.x)) : Infinity
  let pendingDays: number[] = []
  let pendingStart: number | null = null
  for (const c of cells) {
    const near = nearest(cols, c.x)
    const ranges = parseRanges(c.t)
    if (grid && ranges.length && c.x > firstDayX - 30) {
      const d = nearest(dayCols, c.x)!.d!
      for (const [s, e] of ranges) r.ses.push({ d, s, e })
      continue
    }
    if (grid && near?.kind === "day") { if (letters(c.t) && c.t.length >= 3) r.dayText.push({ d: near.d!, t: c.t }); continue }
    if (!grid) {
      // modo lista: días y horas como texto dentro de celdas cortas («Lunes», «MI 07-09», «8:00» + «10:00»)
      const rest = c.t.replace(DAY_WORD, "").replace(RANGE, "").replace(/\d{1,2}([:.]\d{2})?\s*([ap]\.?\s?m\.?)?/gi, "")
      if ((DAY_WORD.test(c.t) || ranges.length || single(c.t) !== null) && letters(rest) <= 3) {
        DAY_WORD.lastIndex = 0
        const tokens = [...c.t.matchAll(new RegExp(`${DAY_WORD.source}|${RANGE.source}`, "giu"))]
        for (const m of tokens) {
          if (m[1]) { pendingDays.push(dayIndex(m[1])); continue }
          const [rg] = parseRanges(m[0])
          if (!rg) continue
          for (const d of pendingDays.length ? pendingDays : [r.ses.at(-1)?.d ?? -1]) if (d >= 0) r.ses.push({ d, s: rg[0], e: rg[1] })
          pendingDays = []
        }
        const one = single(c.t)
        if (one !== null) {
          if (pendingStart === null) pendingStart = one
          else { const rg = franja(pendingStart, one); pendingStart = null; if (rg) for (const d of pendingDays) r.ses.push({ d, s: rg[0], e: rg[1] }); pendingDays = [] }
        }
        continue
      }
    }
    const kind = near?.kind
    if (kind === "room") { r.room = c.t; continue }
    if (kind === "teacher") { r.teacher = c.t; continue }
    if (kind === "mod" && c.t.length <= 12) { r.virtual ||= /^v|virtual|remot|online|en l[ií]nea/i.test(c.t); continue }
    if (looksCode(c.t) && !r.code && (kind === "code" || !cols.some((x) => x.kind === "code"))) { r.code = c.t; continue }
    if (looksGroup(c.t) && kind === "group" && !r.group) { r.group = c.t; continue }
    if (letters(c.t) >= 4 && !r.code.includes(c.t)) { r.name.push(c.t); continue }
    if (kind === "code" && /^\d{1,3}$/.test(c.t)) r.code += c.t // código partido en dos renglones
  }
  if (!r.group) {
    const re = /(?<!\p{L})(?:grupo|gr|secc?i[oó]n|sec)\.?\s*:?\s*([A-Z]?\d{1,4}[A-Z]?)(?![\p{L}\d])/iu
    const m = re.exec(r.name.join(" "))
    if (m) { r.group = m[1]; r.name = r.name.map((n) => n.replace(re, "").trim()).filter((n) => letters(n) >= 3) }
  }
  return r
}

const SMALL = new Set("de del la las el los y e en a para con por o u al in of the and to su sus".split(" "))
/** «DISEÑO DE SOFTWARE» → «Diseño de Software» (solo si viene en mayúsculas). */
function tidyName(raw: string) {
  const s = raw.replace(/\s+/g, " ").replace(/,(?=\S)/g, ", ").replace(/(\S)\(/g, "$1 (").trim()
  if (letters(s.replace(/[^\p{Lu}]/gu, "")) < letters(s) * 0.7) return s
  return s.toLowerCase().split(/(\s+)/)
    .map((w, i) => (i && SMALL.has(w) ? w : w.replace(/^([^\p{L}]*)(\p{L})/u, (_, a, b) => a + b.toUpperCase())))
    .join("").replace(/:\s*(\p{L})/gu, (_, a) => ": " + a.toUpperCase()).replace(/(?<![\p{L}'])(i{1,3}|iv|vi{0,3})(?![\p{L}'])/giu, (m) => m.toUpperCase())
}

/** Texto con posiciones (una lista por página) → materias con sus grupos y sesiones. */
export function parseSchedule(pages: PdfItem[][]): PCourse[] {
  const grid = parseWith(pages, true)
  const list = grid.length ? [] : parseWith(pages, false)
  const courses = grid.length ? grid : list
  // prefijos tipo «LIBRE ELECCIÓN: …» que comparten varias materias → categoría
  const prefix = (n: string) => /^([^:]{3,24}):\s*(.+)$/.exec(n)
  const counts: Record<string, number> = {}
  for (const c of courses) { const p = prefix(c.name)?.[1].toLowerCase(); if (p) counts[p] = (counts[p] ?? 0) + 1 }
  const cats = courses.map((c) => { const p = prefix(c.name); return p && counts[p[1].toLowerCase()] > 1 ? p : null })
  const anyCat = cats.some(Boolean)
  return courses.map((c, i) => {
    const p = cats[i]
    const cat = p ? p[1].trim().toLowerCase().replace(/^\p{L}/u, (a) => a.toUpperCase()) : anyCat ? "Del programa" : undefined
    return { ...c, name: tidyName(p ? p[2] : c.name) || c.code, cat }
  })
}

function parseWith(pages: PdfItem[][], grid: boolean): PCourse[] {
  const out: PCourse[] = []
  let cols: Col[] | null = null
  let cur: PCourse | null = null
  for (const items of pages) {
    const rows = rowsOf(items)
    const isHead = (h: Col[] | null): h is Col[] => !!h && h.some((c) => c.kind === "day") === grid
    // si la página repite el encabezado, lo de arriba (membrete, datos del estudiante…) no es parte de la tabla
    const headAt = rows.findIndex((r) => isHead(headerOf(r)))
    for (const row of headAt >= 0 ? rows.slice(headAt) : rows) {
      const head = headerOf(row)
      if (isHead(head)) { cols = head; continue }
      if (!cols) {
        if (grid) continue
        cols = [] // lista sin encabezado: todo se reconoce por la forma del texto
      }
      if (row.some((c) => /^(p[aá]gina|page)\b/i.test(c.t) || /:\s*(modalidad|periodicidad|presencial)/i.test(c.t))) break // pie de página
      const r = readRow(row, cols, grid)
      const name = r.name.join(" ").trim()
      const key = r.code || (!cols.some((c) => c.kind === "code") ? name : "")
      const isNew = key && /\p{L}/u.test(key) && (looksCode(r.code) || !r.code) && key !== (r.code ? cur?.code : cur?.name)
      if (isNew) {
        cur = out.find((c) => (r.code ? c.code === r.code : c.name === name)) ?? null
        if (!cur) { cur = { code: r.code || name, name, groups: [] }; out.push(cur) }
        if (!cur.name && name) cur.name = name
      } else if (cur && !r.group && !r.ses.length) {
        if (r.code && /^\d+$/.test(r.code)) cur.code += r.code
        if (name) cur.name = `${cur.name} ${name}`.trim()
        const last = cur.groups.at(-1)
        for (const { d, t } of r.dayText) { const s = last?.ses.find((x) => x.d === d && !x.room); if (s) s.room = t }
        continue
      }
      if (!cur) continue
      const last = cur.groups.at(-1)
      const sameGroup = !r.group && last && !isNew && r.ses.every((s) => !last.ses.some((x) => x.d === s.d && x.s < s.e && s.s < x.e))
      if (r.group || r.ses.length || isNew) {
        const g: PGroup = sameGroup ? last! : cur.groups.find((x) => r.group && x.g === r.group) ?? { g: r.group || String(cur.groups.length + 1), ses: [] }
        if (!cur.groups.includes(g)) cur.groups.push(g)
        for (const s of r.ses) if (!g.ses.some((x) => x.d === s.d && x.s === s.s)) g.ses.push({ ...s, room: r.room || r.dayText.find((t) => t.d === s.d)?.t || undefined })
        if (r.virtual) g.virtual = true
        if (r.teacher) g.teacher = r.teacher
      }
    }
  }
  return out.filter((c) => c.groups.length && (c.groups.some((g) => g.ses.length) || c.groups.some((g) => g.virtual)))
}

/* ───────────── Optimizador ───────────── */

export type Opt = { sig: string; groups: string[]; ses: PSession[]; virtual: boolean; teacher?: string }
export type Metrics = { gap: number; late: number; early: number; days: number; first: number; last: number; mon: boolean; fri: boolean; cost: number }
export type Proposal = { pick: Opt[]; m: Metrics }

/** Grupos con el mismo horario se tratan como una sola opción («G402 o 404»). */
export function optionsOf(c: PCourse): Opt[] {
  const m = new Map<string, Opt>()
  for (const g of c.groups) {
    const ses = [...g.ses].sort((a, b) => a.d - b.d || a.s - b.s)
    const sig = (g.virtual ? "V|" : "") + ses.map((s) => `${s.d}.${s.s}.${s.e}`).join(",")
    const o = m.get(sig) ?? { sig, groups: [], ses, virtual: !!g.virtual || !ses.length, teacher: g.teacher }
    o.groups.push(g.g)
    m.set(sig, o)
  }
  return [...m.values()]
}

const overlaps = (a: PSession, b: PSession) => a.d === b.d && a.s < b.e && b.s < a.e
export const clash = (a: Opt, b: Opt) => a.ses.some((s) => b.ses.some((t) => overlaps(s, t)))

export function metrics(byDay: PSession[][], p: PlanPrefs): Metrics {
  let gap = 0, late = 0, early = 0, days = 0, last = 0, first = 24 * 60
  for (const list of byDay) {
    if (!list.length) continue
    days++
    const ss = [...list].sort((a, b) => a.s - b.s)
    let busy = 0, end = -1
    for (const s of ss) { busy += Math.max(0, s.e - Math.max(s.s, end)); end = Math.max(end, s.e) }
    const f = ss[0].s
    gap += end - f - busy
    late += Math.max(0, end - p.end * 60)
    early += Math.max(0, p.start * 60 - f)
    last = Math.max(last, end); first = Math.min(first, f)
  }
  const mon = !byDay[0].length, fri = !byDay[4].length
  const fp = { mon: mon ? 0 : 1, fri: fri ? 0 : 1, any: mon ? 0 : fri ? 0.15 : 1, none: 0 }[p.free]
  const w = p.w
  return { gap, late, early, days, first, last, mon, fri, cost: (w.gap * gap + w.late * late + w.early * early) / 60 + w.free * fp * 3 + w.days * days * 0.6 }
}

/** Todas las combinaciones sin cruces (con poda), ordenadas de mejor a peor; se guardan las 60 mejores. */
export function solve(courses: PCourse[], prefs: PlanPrefs, pins: Record<string, string>) {
  const opts = courses.map((c) => { const all = optionsOf(c), f = all.filter((o) => o.sig === pins[c.code]); return f.length ? f : all })
  const order = opts.map((_, i) => i).sort((a, b) => opts[a].length - opts[b].length)
  const byDay: PSession[][] = [[], [], [], [], [], []]
  const pick: Opt[] = []
  const LIMIT = 300_000, KEEP = 60 // ponytail: búsqueda exhaustiva con tope; sobra para ~9 materias × 5 grupos
  let top: Proposal[] = [], count = 0
  const rec = (i: number) => {
    if (count >= LIMIT) return
    if (i === order.length) {
      count++
      top.push({ pick: pick.slice(), m: metrics(byDay, prefs) })
      if (top.length > 3000) { top.sort((a, b) => a.m.cost - b.m.cost); top.length = KEEP }
      return
    }
    const ci = order[i]
    for (const o of opts[ci]) {
      if (o.ses.some((s) => byDay[s.d].some((t) => overlaps(s, t)))) continue
      for (const s of o.ses) byDay[s.d].push(s)
      pick[ci] = o
      rec(i + 1)
      for (const s of o.ses) byDay[s.d].pop()
    }
  }
  if (courses.length) rec(0)
  top.sort((a, b) => a.m.cost - b.m.cost)
  top = top.slice(0, KEEP)
  const conflicts: [number, number][] = []
  if (!top.length) for (let i = 0; i < opts.length; i++) for (let j = i + 1; j < opts.length; j++)
    if (opts[i].every((a) => opts[j].every((b) => clash(a, b)))) conflicts.push([i, j])
  return { list: top, count, capped: count >= LIMIT, opts, conflicts }
}
