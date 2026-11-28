"use client"

import { useDeferredValue, useEffect, useMemo, useRef, useState } from "react"
import { flushSync } from "react-dom"
import { ArrowLeft, ArrowRight, CalendarCheck, CalendarDays, Check, ChevronDown, ChevronRight, Clock, FileUp, Hourglass, Lock, Search, SlidersHorizontal, Sparkles } from "lucide-react"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { useSheetBack } from "@/lib/use-sheet-back"
import { Button } from "@/components/ui/button"
import { COLORS_PALETTE, type ClassSession, type ColorSwatch, type Subject } from "@/lib/horario-data"
import { DEFAULT_PREFS, clash, optionsOf, parseSchedule, readPdf, solve, type FreeDay, type Opt, type Proposal, type PCourse, type PlanPrefs, type SavedPlan, type WeightKey } from "@/lib/schedule-planner"
import { cn } from "@/lib/utils"

const SHORT = ["Lun", "Mar", "Mié", "Jue", "Vie", "Sáb"]
const FREE: [FreeDay, string][] = [["mon", "Lunes"], ["fri", "Viernes"], ["any", "Lun o vie"], ["none", "Me da igual"]]
const WEIGHTS: [WeightKey, string][] = [["gap", "Evitar huecos"], ["late", "Salir temprano"], ["free", "Tener el día libre"], ["early", "No madrugar"], ["days", "Ir menos días"]]
const spring = "cubic-bezier(.22,1,.36,1)" // la curva de salida suave de la app (la misma de «rise»)
const PX = 40 // px por hora en la vista previa
const norm = (t: string) => t.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase()
/** Vibración muy corta al elegir o cambiar de propuesta (solo donde el teléfono la permite). */
const buzz = () => { try { navigator.vibrate?.(8) } catch {} }
const hours = (min: number) => { const h = min / 60; return `${Number.isInteger(h) ? h : h.toFixed(1)} h` }
const range = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => a + i)
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/** Qué cambia esta propuesta frente a la mejor, en dos o tres palabras (para las miniaturas). */
function diffTrait(p: Proposal, best: Proposal, timeLabel: (min: number) => string) {
  const m = p.m, b = best.m
  if (p === best) return "La mejor"
  if (m.gap > b.gap) return `+${hours(m.gap - b.gap)} de hueco`
  if ((b.mon || b.fri) && !m.mon && !m.fri) return "Sin día libre"
  if (m.last > b.last) return `Sales ${timeLabel(m.last)}`
  if (m.first < b.first) return `Entras ${timeLabel(m.first)}`
  if (m.days > b.days) return `${m.days} días`
  if (m.fri !== b.fri || m.mon !== b.mon) return m.fri ? "Viernes libre" : m.mon ? "Lunes libre" : "Otro día libre"
  // igual de buena: lo que cambia son los grupos
  const n = p.pick.filter((o, i) => o.sig !== best.pick[i].sig).length
  return `Cambia${n === 1 ? "" : "n"} ${plural(n, "grupo", "grupos")}`
}

export type PlanPick = { course: PCourse; opt: Opt }

type Props = {
  plan: SavedPlan | undefined
  subjects: Subject[]
  classes: ClassSession[]
  onChange: (plan: SavedPlan | undefined) => void
  onApply: (plan: SavedPlan, picks: PlanPick[], colors: Record<string, ColorSwatch>) => void
  onClose: () => void
  timeLabel: (min: number) => string
}

/** Arma el horario del semestre desde el PDF de oferta: eliges materias y te propone las mejores combinaciones de grupos. */
export function ArmarHorario({ plan, subjects, classes, onChange, onApply, onClose, timeLabel }: Props) {
  const [reading, setReading] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function load(file: File | undefined) {
    if (!file) return
    setError(null)
    setReading(file.name)
    try {
      const courses = parseSchedule(await readPdf(await file.arrayBuffer()))
      if (!courses.length) throw new Error("No encontré materias con horario en ese PDF. Si es una imagen escaneada, no tiene texto que leer.")
      // al cambiar de PDF se conserva lo que ya estaba elegido (si los códigos siguen existiendo)
      const keep = (plan?.sel ?? []).filter((k) => courses.some((c) => c.code === k))
      onChange({ courses, sel: keep, pins: {}, prefs: plan?.prefs ?? DEFAULT_PREFS, links: plan?.links ?? {}, file: file.name })
    } catch (e) {
      setError(e instanceof Error && e.message.length < 160 ? e.message : "No pude leer ese PDF.")
    } finally {
      setReading(null)
    }
  }

  if (!plan?.courses.length) return <Upload reading={reading} error={error} onFile={load} onClose={onClose} hasClasses={classes.length > 0} />
  return <Planner plan={plan} subjects={subjects} onChange={onChange} onApply={onApply} onFile={load} reading={reading} error={error} timeLabel={timeLabel} />
}

/* ───────────── Paso 1: subir el PDF ───────────── */

const HOW = [
  ["Sube el PDF", "La oferta de horarios que publica tu universidad."],
  ["Marca tus materias", "Solo las que vas a ver este semestre."],
  ["Elige tu semana", "Comparas propuestas sin cruces y te quedas con una."],
] as const

function Upload({ reading, error, onFile, onClose, hasClasses }: { reading: string | null; error: string | null; onFile: (f?: File) => void; onClose: () => void; hasClasses: boolean }) {
  const [over, setOver] = useState(false)
  return (
    <div className="animate-rise space-y-6">
      <label
        onDragOver={(e) => { e.preventDefault(); setOver(true) }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => { e.preventDefault(); setOver(false); onFile(e.dataTransfer.files[0]) }}
        className={cn(
          "group flex cursor-pointer flex-col items-center rounded-2xl border-2 border-dashed bg-card px-6 py-12 text-center transition-colors duration-200 focus-within:border-brand",
          over ? "border-brand bg-brand/[0.06]" : "hover:border-foreground/30"
        )}
      >
        <input type="file" accept="application/pdf" className="sr-only" disabled={!!reading} onChange={(e) => { onFile(e.target.files?.[0]); e.target.value = "" }} />
        {/* la semana que se va a armar, en miniatura */}
        <div aria-hidden className="mb-6 flex h-12 items-end gap-1.5">
          {COLORS_PALETTE.slice(0, 5).map((c, i) => (
            <span key={c.bg} className={cn("w-4 rounded-[5px] transition-transform duration-300 ease-out", reading ? "animate-pulse" : "group-hover:-translate-y-1")}
              style={{ background: c.bg, height: [30, 46, 22, 38, 26][i], transitionDelay: `${i * 30}ms` }} />
          ))}
        </div>
        {reading ? (
          <>
            <h3 className="text-lg font-semibold">Leyendo tu PDF…</h3>
            <p className="mt-1 max-w-xs truncate text-sm text-muted-foreground">{reading}</p>
          </>
        ) : (
          <>
            <h3 className="text-lg font-semibold text-balance">Sube la oferta de horarios de tu universidad</h3>
            <p className="mx-auto mt-1.5 max-w-sm text-sm text-pretty text-muted-foreground">El PDF con códigos, grupos y horas. Lo leo aquí mismo: no sale de tu dispositivo.</p>
            <span className="mt-6 inline-flex h-11 items-center gap-2 rounded-xl bg-foreground px-5 text-sm font-semibold text-background transition-opacity group-hover:opacity-90">
              <FileUp className="size-4" /> Elegir PDF
            </span>
            <p className="mt-3 text-xs text-muted-foreground pointer-coarse:hidden">o arrástralo a este recuadro</p>
          </>
        )}
      </label>
      {error && <p role="alert" className="rounded-xl bg-amber-500/15 px-4 py-3 text-sm text-amber-800 dark:text-amber-300">{error}</p>}

      <ol className="grid gap-4 sm:grid-cols-3 sm:gap-6">
        {HOW.map(([title, text], i) => (
          <li key={title} className="flex gap-3 sm:flex-col sm:gap-2">
            <span className="num grid size-7 shrink-0 place-items-center rounded-full bg-foreground/[0.07] text-xs font-semibold">{i + 1}</span>
            <span>
              <span className="block text-sm font-semibold">{title}</span>
              <span className="block text-sm text-muted-foreground">{text}</span>
            </span>
          </li>
        ))}
      </ol>

      <button type="button" onClick={onClose} className="flex min-h-11 items-center gap-1.5 text-sm text-muted-foreground transition-colors hover:text-foreground">
        <ArrowLeft className="size-4" /> {hasClasses ? "Volver a mi horario" : "Prefiero agregar mis clases a mano"}
      </button>
    </div>
  )
}

/* ───────────── Paso 2: elegir y comparar ───────────── */

function Planner({ plan, subjects, onChange, onApply, onFile, reading, error, timeLabel }: {
  plan: SavedPlan; subjects: Subject[]; onChange: (p: SavedPlan) => void; onApply: Props["onApply"]
  onFile: (f?: File) => void; reading: string | null; error: string | null; timeLabel: (m: number) => string
}) {
  const { courses, sel, pins } = plan
  const prefs = { ...DEFAULT_PREFS, ...plan.prefs, w: { ...DEFAULT_PREFS.w, ...plan.prefs?.w } }
  const set = (p: Partial<SavedPlan>) => onChange({ ...plan, ...p })
  const setPrefs = (p: Partial<PlanPrefs>) => set({ prefs: { ...prefs, ...p } })

  const [q, setQ] = useState("")
  const [onlySel, setOnlySel] = useState(false)
  useEffect(() => { if (!sel.length) setOnlySel(false) }, [sel.length])
  const [idx, setIdx] = useState(0)
  const [lit, setLit] = useState<number | null>(null)

  const chosen = useMemo(() => sel.map((k) => courses.find((c) => c.code === k)).filter((c): c is PCourse => !!c), [sel, courses])

  // colores: los de la materia que ya existe en Mi semestre; si es nueva, el siguiente de la paleta que no se use
  const colors = useMemo(() => {
    const out: Record<string, ColorSwatch> = {}
    const used = new Set(subjects.map((s) => s.bg))
    for (const c of chosen) {
      const s = subjects.find((x) => x.id === plan.links[c.code]) ?? subjects.find((x) => norm(x.name) === norm(c.name))
      if (s) { out[c.code] = { bg: s.bg, border: s.border }; continue }
      const free = COLORS_PALETTE.find((p) => !used.has(p.bg)) ?? COLORS_PALETTE[Object.keys(out).length % COLORS_PALETTE.length]
      used.add(free.bg)
      out[c.code] = free
    }
    return out
  }, [chosen, subjects, plan.links])

  // las preferencias se aplican «diferidas»: los controles responden al instante aunque haya muchas combinaciones
  const dPrefs = useDeferredValue(prefs)
  const result = useMemo(() => solve(chosen, dPrefs, pins), [chosen, dPrefs, pins]) // eslint-disable-line react-hooks/exhaustive-deps
  const key = (i: number) => result.list[i]?.pick.map((o) => o.sig).join("#") ?? ""
  const shownKey = useRef("")
  useEffect(() => {
    // si la propuesta que estabas viendo sigue existiendo, te quedas en ella
    const k = result.list.findIndex((_, i) => key(i) === shownKey.current)
    setIdx(k >= 0 ? k : 0)
  }, [result]) // eslint-disable-line react-hooks/exhaustive-deps
  const cur = result.list[Math.min(idx, result.list.length - 1)]
  shownKey.current = cur ? cur.pick.map((o) => o.sig).join("#") : ""

  function go(i: number) {
    if (i < 0 || i >= result.list.length || i === idx) return
    const motion = document.documentElement.dataset.motion !== "reduced" && !matchMedia("(prefers-reduced-motion: reduce)").matches
    const doc = document as Document & { startViewTransition?: (cb: () => void) => { ready: Promise<void> } }
    if (motion && doc.startViewTransition) doc.startViewTransition(() => flushSync(() => setIdx(i))).ready.catch(() => {})
    else setIdx(i)
  }
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement | null)?.closest("input, textarea, select, [role=dialog]")) return
      if (e.key === "ArrowRight") go(idx + 1)
      if (e.key === "ArrowLeft") go(idx - 1)
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  })

  const toggle = (code: string) => {
    buzz()
    if (sel.includes(code)) { const { [code]: _p, ...rest } = pins; set({ sel: sel.filter((k) => k !== code), pins: rest }) }
    else set({ sel: [...sel, code] })
  }
  const pin = (code: string, sig: string) => { buzz(); const { [code]: _p, ...rest } = pins; set({ pins: sig ? { ...rest, [code]: sig } : rest }) }

  // lista de materias por categoría, con búsqueda sin tildes
  const groups = useMemo(() => {
    const nq = norm(q.trim())
    const m = new Map<string, PCourse[]>()
    for (const c of courses) {
      if (nq && !norm(`${c.name} ${c.code}`).includes(nq)) continue
      if (onlySel && !sel.includes(c.code)) continue
      const cat = c.cat ?? "Materias"
      m.set(cat, [...(m.get(cat) ?? []), c])
    }
    return [...m]
  }, [courses, q, onlySel, sel])

  const sat = chosen.some((c) => c.groups.some((g) => g.ses.some((s) => s.d === 5)))
  const satInPick = !!cur?.pick.some((o) => o.ses.some((s) => s.d === 5))
  const newCount = chosen.filter((c) => !subjects.some((s) => s.id === plan.links[c.code] || norm(s.name) === norm(c.name))).length

  // ── Móvil y tablet: dos pasos (elegir materias → ver propuestas); en escritorio se ve todo a la vez ──
  const narrow = useNarrow()
  const [step, setStep] = useState<"elegir" | "ver">(() => (sel.length ? "ver" : "elegir"))
  const goStep = (s: "elegir" | "ver") => { setStep(s); window.scrollTo({ top: 0, behavior: "smooth" }) }
  useSheetBack(narrow && step === "ver", () => setStep("elegir")) // «Atrás» del teléfono vuelve a la lista de materias
  useEffect(() => { if (!sel.length) setStep("elegir") }, [sel.length])
  const [prioOpen, setPrioOpen] = useState(false)
  useSheetBack(prioOpen, () => setPrioOpen(false))
  // tocar una clase (o «Cambiar grupo» en la lista) abre sus grupos para elegir uno
  const [sheet, setSheet] = useState<number | null>(null)
  useSheetBack(sheet !== null, () => setSheet(null))

  // deslizar la semana a los lados = cambiar de propuesta; la semana sigue al dedo (con resistencia en los extremos)
  const touch = useRef<{ x: number; y: number } | null>(null)
  const [drag, setDrag] = useState(0)
  const swipe = {
    onTouchStart: (e: React.TouchEvent) => { touch.current = { x: e.touches[0].clientX, y: e.touches[0].clientY } },
    onTouchMove: (e: React.TouchEvent) => {
      const t = touch.current
      if (!t) return
      const dx = e.touches[0].clientX - t.x, dy = e.touches[0].clientY - t.y
      if (Math.abs(dx) < Math.abs(dy)) return
      const edge = (dx > 0 && idx === 0) || (dx < 0 && idx >= result.list.length - 1)
      setDrag(dx * (edge ? 0.12 : 0.35))
    },
    onTouchEnd: (e: React.TouchEvent) => {
      const t = touch.current; touch.current = null
      setDrag(0)
      if (!t) return
      const dx = e.changedTouches[0].clientX - t.x, dy = e.changedTouches[0].clientY - t.y
      const next = idx + (dx < 0 ? 1 : -1)
      if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5 && next >= 0 && next < result.list.length) { buzz(); go(next) }
    },
  }

  const apply = () => cur && onApply(plan, cur.pick.map((opt, ci) => ({ course: chosen[ci], opt })), colors)

  return (
    <div className="grid items-start gap-4 pb-24 lg:grid-cols-[20rem_minmax(0,1fr)] lg:gap-6 lg:pb-0">
      {/* Móvil y tablet: los dos pasos siempre a la vista, fijos bajo la barra superior */}
      <div className="sticky top-[var(--appbar-h)] z-30 -mx-1 bg-background/95 px-1 py-2 backdrop-blur-xl lg:hidden">
        <div className="relative grid grid-cols-2 rounded-xl bg-muted p-1 text-sm font-medium" role="tablist" aria-label="Pasos">
          <span aria-hidden className="absolute inset-y-1 left-1 w-[calc(50%-0.25rem)] rounded-lg bg-background shadow-sm ring-1 ring-border/60"
            style={{ transform: `translateX(${step === "ver" ? 100 : 0}%)`, transition: `transform .35s ${spring}` }} />
          {([["elegir", "Materias", sel.length], ["ver", "Propuestas", cur ? result.list.length : 0]] as const).map(([v, label, n]) => (
            <button key={v} type="button" role="tab" aria-selected={step === v} onClick={() => goStep(v)} disabled={v === "ver" && !sel.length}
              className={cn("relative flex h-10 items-center justify-center gap-1.5 rounded-lg transition-colors disabled:opacity-40", step === v ? "text-foreground" : "text-muted-foreground")}>
              {label}
              {n > 0 && <span className={cn("num grid h-5 min-w-5 place-items-center rounded-full px-1.5 text-[11px]", v === "elegir" ? "bg-brand text-white" : "bg-foreground/10")}>{n}</span>}
            </button>
          ))}
        </div>
      </div>

      {/* ───── Materias (en móvil: paso 1, a pantalla completa y sin scroll anidado) ───── */}
      <aside className={cn("rounded-2xl border bg-card lg:sticky lg:top-6 lg:flex lg:max-h-[calc(100dvh-3rem)] lg:flex-col lg:overflow-hidden", step === "ver" && "max-lg:hidden")}>
        <div className="space-y-3 rounded-t-2xl bg-card px-4 pt-4 pb-2 max-lg:sticky max-lg:top-[calc(var(--appbar-h)+3.5rem)] max-lg:z-20">
          <div className="flex items-baseline justify-between gap-3">
            <h3 className="font-semibold">Tus materias</h3>
            <span className="num text-xs text-muted-foreground">{sel.length} de {courses.length}</span>
          </div>
          <label className="relative block">
            <Search className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted-foreground" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar por nombre o código" type="search" enterKeyHint="search"
              className="h-11 w-full rounded-xl border bg-background pr-3 pl-10 text-base outline-none transition-colors focus:border-foreground/40 lg:h-10 lg:text-sm" />
          </label>
          <div className="flex gap-1.5 text-xs font-medium" role="group" aria-label="Mostrar">
            {([[false, "Todas"], [true, "Elegidas"]] as const).map(([v, label]) => (
              <button key={String(v)} type="button" aria-pressed={onlySel === v} onClick={() => setOnlySel(v)} disabled={v && !sel.length}
                className={cn("tap rounded-full px-3 py-1.5 transition-colors disabled:opacity-40", onlySel === v ? "bg-foreground text-background" : "bg-muted text-muted-foreground hover:text-foreground")}>
                {label}
              </button>
            ))}
          </div>
        </div>
        <div className="min-h-0 flex-1 px-2 pb-2 [scrollbar-width:thin] lg:overflow-auto">
          {groups.map(([cat, list]) => (
            <section key={cat}>
              {groups.length > 1 && (
                <h4 className="flex justify-between bg-card px-3 pt-4 pb-1.5 text-xs font-medium text-muted-foreground lg:sticky lg:top-0 lg:z-10">
                  {cat}<span className="num">{list.length}</span>
                </h4>
              )}
              <ul className="space-y-0.5">
                {list.map((c) => {
                  const on = sel.includes(c.code)
                  const virtual = c.groups.every((g) => !g.ses.length)
                  const col = colors[c.code]
                  return (
                    <li key={c.code}>
                      <button type="button" onClick={() => toggle(c.code)} aria-pressed={on}
                        className={cn("flex min-h-12 w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors duration-200 hover:bg-foreground/[0.04] active:bg-foreground/[0.06] lg:min-h-0 lg:py-2")}>
                        <span className={cn("grid size-6 shrink-0 place-items-center rounded-full border-2 transition-colors duration-200 lg:size-5", on ? "border-transparent" : "border-foreground/25")}
                          style={on ? { background: col?.border } : undefined}>
                          {on && <Check className="size-3.5 text-white" strokeWidth={3} />}
                        </span>
                        <span className={cn("min-w-0 flex-1 text-[15px] leading-snug lg:text-sm", on ? "font-medium text-foreground" : "text-foreground/85")}>{c.name}</span>
                        {virtual && <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-[11px] text-muted-foreground">Virtual</span>}
                      </button>
                    </li>
                  )
                })}
              </ul>
            </section>
          ))}
          {!groups.length && (
            <p className="px-3 py-10 text-center text-sm text-muted-foreground">
              {onlySel ? "Aún no eliges materias." : <>Ninguna materia coincide con «{q}». Prueba con parte del nombre o el código.</>}
            </p>
          )}
        </div>
        <label className="flex min-h-11 cursor-pointer items-center gap-2 border-t px-4 py-3 text-xs text-muted-foreground transition-colors hover:text-foreground">
          <FileUp className="size-3.5 shrink-0" />
          <span className="truncate">{reading ? `Leyendo ${reading}…` : <>{plan.file ?? "PDF cargado"} · <span className="underline underline-offset-2">cambiar</span></>}</span>
          <input type="file" accept="application/pdf" className="sr-only" onChange={(e) => { onFile(e.target.files?.[0]); e.target.value = "" }} />
        </label>
        {error && <p role="alert" className="mx-4 mb-3 rounded-lg bg-amber-500/15 px-3 py-2 text-xs text-amber-800 dark:text-amber-300">{error}</p>}
      </aside>

      {/* Móvil · paso 1: pasar a las propuestas, siempre a la altura del pulgar */}
      {step === "elegir" && (
        <div className="sticky bottom-[calc(4.75rem+env(safe-area-inset-bottom))] z-20 md:bottom-4 lg:hidden">
          <button type="button" onClick={() => goStep("ver")} disabled={!sel.length}
            className="flex h-16 w-full items-center gap-3 rounded-2xl bg-foreground pr-4 pl-5 text-left text-background shadow-lg shadow-black/25 transition active:scale-[0.98] disabled:opacity-60">
            {chosen.length > 0 && (
              <span aria-hidden className="flex shrink-0 -space-x-1.5">
                {chosen.slice(0, 6).map((c) => <span key={c.code} className="size-4 rounded-full ring-2 ring-foreground" style={{ background: colors[c.code]?.bg }} />)}
              </span>
            )}
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-semibold">{sel.length ? `${plural(sel.length, "materia", "materias")}` : "Marca al menos una materia"}</span>
              <span className="block truncate text-xs opacity-70">
                {!sel.length ? "Tócalas en la lista" : cur ? `${plural(result.list.length, "propuesta", "propuestas")} sin cruces` : "Chocan entre sí"}
              </span>
            </span>
            {sel.length > 0 && <span className="flex items-center gap-1.5 text-sm font-semibold">Ver propuestas <ArrowRight className="size-4" /></span>}
          </button>
        </div>
      )}

      {/* ───── Propuestas (en móvil: paso 2) ───── */}
      <section className={cn("min-w-0 space-y-3", step === "elegir" && "max-lg:hidden")}>
        <PrefsBar prefs={prefs} setPrefs={setPrefs} timeLabel={timeLabel} onPriorities={() => setPrioOpen(true)} />

        {!chosen.length ? (
          <div className="rounded-2xl border border-dashed px-6 py-16 text-center">
            <div className="grad mx-auto mb-4 grid size-12 place-items-center rounded-xl"><Sparkles className="size-5" /></div>
            <h3 className="font-semibold">Marca las materias que vas a ver</h3>
            <p className="mx-auto mt-1 max-w-xs text-sm text-muted-foreground">Hay {courses.length} en la oferta. En cuanto elijas, aquí aparece tu mejor semana.</p>
          </div>
        ) : !cur ? (
          <div className="rounded-2xl border border-dashed px-6 py-14 text-center">
            <h3 className="font-semibold">No hay forma de verlas todas sin cruces</h3>
            <p className="mx-auto mt-1 max-w-sm text-sm text-muted-foreground">
              {result.conflicts.length ? "Estas materias chocan en todos sus grupos. Quita una de cada par:" : Object.keys(pins).length ? "Algún grupo fijado lo impide. Suéltalo y vuelve a intentar." : "Quita una materia y vuelve a intentar."}
            </p>
            <div className="mt-3 flex flex-wrap justify-center gap-1.5">
              {result.conflicts.map(([a, b]) => <span key={`${a}-${b}`} className="rounded-full bg-destructive/10 px-3 py-1 text-xs font-medium text-destructive">{chosen[a].name} × {chosen[b].name}</span>)}
            </div>
            <button type="button" onClick={() => goStep("elegir")} className="mt-5 inline-flex h-11 items-center gap-2 rounded-xl border px-4 text-sm font-medium lg:hidden">
              <ArrowLeft className="size-4" /> Cambiar materias
            </button>
          </div>
        ) : (
          <>
            {/* una sola tarjeta: qué propuesta es, sus datos clave y la semana */}
            <div className="overflow-hidden rounded-2xl border bg-card">
              <ProposalHeader result={result} idx={idx} go={go} prefs={prefs} timeLabel={timeLabel} onApply={apply} />
              {result.list.length > 1 && <Strip result={result} idx={idx} go={go} chosen={chosen} colors={colors} sat={sat} timeLabel={timeLabel} />}
              <div {...swipe} className="touch-pan-y border-t">
                <div style={{ transform: `translateX(${drag}px)`, transition: drag ? "none" : `transform .35s ${spring}` }}>
                  <Week pick={cur.pick} chosen={chosen} colors={colors} prefs={prefs} sat={sat} lit={lit ?? sheet} setLit={setLit} onPick={setSheet} timeLabel={timeLabel} />
                </div>
              </div>
            </div>
            <p className="text-center text-xs text-muted-foreground">
              {result.list.length > 1 && <span className="lg:hidden">Desliza la semana o toca una miniatura · </span>}Toca una clase para cambiar su grupo
            </p>

            {/* la lista final (lo que vas a inscribir): una línea por materia */}
            <div className="rounded-2xl border bg-card">
              <h3 className="px-4 pt-4 pb-1 text-sm font-semibold">Tu selección</h3>
              <ul className="px-1.5">
                {cur.pick.map((o, ci) => {
                  const c = chosen[ci]
                  return (
                    <li key={c.code}>
                      <button type="button" onClick={() => setSheet(ci)} aria-label={`${c.name}, grupo ${o.groups[0]}. Cambiar grupo`}
                        onPointerEnter={(e) => e.pointerType === "mouse" && setLit(ci)} onPointerLeave={(e) => e.pointerType === "mouse" && setLit(null)}
                        className={cn("flex min-h-12 w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left transition-colors hover:bg-foreground/[0.04] lg:min-h-10", lit === ci && "bg-foreground/[0.04]")}>
                        <span className="size-2.5 shrink-0 rounded-full" style={{ background: colors[c.code]?.border }} />
                        <span className="min-w-0 flex-1 truncate text-sm">{c.name}</span>
                        {pins[c.code] && <Lock aria-label="Grupo fijado" className="size-3.5 shrink-0 text-muted-foreground" />}
                        <span className="num shrink-0 text-sm font-semibold">G{o.groups[0]}</span>
                        <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
                      </button>
                    </li>
                  )
                })}
              </ul>
              <p className="px-4 pt-1 pb-4 text-xs text-muted-foreground">
                {newCount ? `Al usarlo se crean ${plural(newCount, "materia nueva", "materias nuevas")}. ` : ""}Tus notas, faltas y agenda no se tocan.
                {satInPick && " Las clases del sábado no se agregan."}
              </p>
            </div>
          </>
        )}

        {/* móvil y tablet: la acción principal fija a la altura del pulgar (en PC vive en el encabezado de la propuesta) */}
        {cur && (
          <div className="sticky bottom-[calc(4.75rem+env(safe-area-inset-bottom))] z-20 md:bottom-4 lg:hidden">
            <Button onClick={apply} className="h-12 w-full rounded-2xl text-[15px] shadow-lg shadow-black/25">
              <Check className="size-4" /> Usar este horario
            </Button>
          </div>
        )}
      </section>

      {/* Grupos de una materia: cada opción con sus horas y si encaja con el resto de esta propuesta */}
      <Dialog open={sheet !== null && !!cur && !!chosen[sheet]} onOpenChange={(o) => !o && setSheet(null)}>
        <DialogContent className="gap-4 sm:max-w-md">
          {sheet !== null && cur && chosen[sheet] && (() => {
            const c = chosen[sheet], now = cur.pick[sheet]
            const others = cur.pick.map((o, i) => ({ o, i })).filter((x) => x.i !== sheet)
            return (
              <>
                <DialogHeader>
                  <DialogTitle className="flex items-center gap-2.5 pr-6">
                    <span className="size-3 shrink-0 rounded-full" style={{ background: colors[c.code]?.border }} />{c.name}
                  </DialogTitle>
                  <DialogDescription>Elige el grupo que prefieras. El resto del horario se acomoda alrededor.</DialogDescription>
                </DialogHeader>
                <ul className="-mx-1 max-h-[55dvh] space-y-2 overflow-auto px-1">
                  {optionsOf(c).map((a) => {
                    const isNow = a.sig === now.sig
                    const hits = others.filter((x) => clash(a, x.o))
                    const blocked = hits.filter((x) => pins[chosen[x.i].code])
                    return (
                      <li key={a.sig}>
                        <button type="button" onClick={() => { pin(c.code, a.sig); setSheet(null) }} aria-current={isNow}
                          className={cn("w-full rounded-xl border p-3.5 text-left transition-colors", isNow ? "border-foreground/40 bg-foreground/[0.04]" : "hover:bg-foreground/[0.03]")}>
                          <span className="flex items-center justify-between gap-3">
                            <span className="num font-semibold">Grupo {a.groups.join(" / ")}</span>
                            {isNow ? <span className="flex items-center gap-1 text-xs font-medium text-brand"><Check className="size-3.5" />{pins[c.code] ? "Fijado" : "El actual"}</span>
                              : blocked.length ? <span className="text-right text-xs text-destructive">Choca con {chosen[blocked[0].i].name}, que fijaste</span>
                              : hits.length ? <span className="text-right text-xs text-amber-700 dark:text-amber-400">Mueve {hits.length === 1 ? chosen[hits[0].i].name : `${hits.length} materias`}</span>
                              : <span className="text-xs text-emerald-700 dark:text-emerald-400">Encaja sin mover nada</span>}
                          </span>
                          <span className="mt-2.5 flex flex-wrap gap-1.5">
                            {a.ses.length ? a.ses.map((s) => <span key={`${s.d}${s.s}`} className="num rounded-md bg-muted px-2 py-1 text-xs">{SHORT[s.d]} {timeLabel(s.s)}–{timeLabel(s.e)}</span>)
                              : <span className="text-xs text-muted-foreground">Virtual, sin horario fijo</span>}
                          </span>
                          {a.teacher && <span className="mt-2 block truncate text-xs text-muted-foreground">{a.teacher}</span>}
                        </button>
                      </li>
                    )
                  })}
                </ul>
                {pins[c.code] && (
                  <Button variant="outline" onClick={() => { pin(c.code, ""); setSheet(null) }} className="h-11 w-full rounded-xl">Que lo elija automáticamente</Button>
                )}
              </>
            )
          })()}
        </DialogContent>
      </Dialog>

      {/* Prioridades: cuánto pesa cada criterio al ordenar (lo avanzado; lo común vive en los chips) */}
      <Dialog open={prioOpen} onOpenChange={setPrioOpen}>
        <DialogContent className="gap-5 sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Prioridades</DialogTitle>
            <DialogDescription>Cuánto pesa cada cosa al ordenar las propuestas.</DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            {WEIGHTS.map(([k, label]) => (
              <label key={k} className="grid grid-cols-[1fr_8rem] items-center gap-3 text-sm">
                {label}
                <input type="range" min={0} max={5} value={prefs.w[k]} onChange={(e) => setPrefs({ w: { ...prefs.w, [k]: Number(e.target.value) } })} className="h-8 accent-brand" />
              </label>
            ))}
          </div>
          <div className="flex gap-2">
            <Button variant="ghost" onClick={() => setPrefs(DEFAULT_PREFS)} className="h-11 rounded-xl">Restablecer</Button>
            <Button onClick={() => setPrioOpen(false)} className="h-11 flex-1 rounded-xl">Listo</Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}

/** ¿Pantalla de teléfono o tablet? (por debajo de lg, donde la app usa la barra inferior o el riel) */
function useNarrow() {
  const [narrow, setNarrow] = useState(false)
  useEffect(() => {
    const mq = matchMedia("(max-width: 1023px)")
    const sync = () => setNarrow(mq.matches)
    sync()
    mq.addEventListener("change", sync)
    return () => mq.removeEventListener("change", sync)
  }, [])
  return narrow
}

/* ───────────── Preferencias: chips siempre visibles, con el selector nativo del sistema ───────────── */

function Chip({ label, value, options, onChange }: { label: string; value: string; options: (readonly [string, string])[]; onChange: (v: string) => void }) {
  return (
    <label className="relative flex h-10 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border bg-card pr-8 pl-3.5 text-sm transition-colors focus-within:ring-2 focus-within:ring-ring/50 hover:border-foreground/30 lg:h-9">
      <span className="text-muted-foreground">{label}</span>
      <span className="font-medium">{options.find(([v]) => v === value)?.[1]}</span>
      <ChevronDown className="pointer-events-none absolute right-3 size-3.5 text-muted-foreground" />
      {/* la lista que abre el sistema toma estos colores: sin ellos salía blanca con texto claro en modo oscuro */}
      <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} className="absolute inset-0 cursor-pointer bg-popover text-popover-foreground opacity-0 [&>option]:bg-popover [&>option]:text-popover-foreground">
        {options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </select>
    </label>
  )
}

function PrefsBar({ prefs, setPrefs, timeLabel, onPriorities }: { prefs: PlanPrefs; setPrefs: (p: Partial<PlanPrefs>) => void; timeLabel: (m: number) => string; onPriorities: () => void }) {
  const hoursOpts = (a: number, b: number) => range(a, b).map((h) => [String(h), timeLabel(h * 60)] as const)
  return (
    <div className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4 sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0">
      <Chip label="Salir antes de" value={String(prefs.end)} options={hoursOpts(8, 22)} onChange={(v) => setPrefs({ end: Number(v) })} />
      <Chip label="Día libre" value={prefs.free} options={FREE} onChange={(v) => setPrefs({ free: v as FreeDay })} />
      <Chip label="Entrar desde" value={String(prefs.start)} options={hoursOpts(6, 14)} onChange={(v) => setPrefs({ start: Number(v) })} />
      <button type="button" onClick={onPriorities}
        className="flex h-10 shrink-0 items-center gap-1.5 rounded-full border bg-card px-3.5 text-sm transition-colors hover:border-foreground/30 lg:h-9">
        <SlidersHorizontal className="size-4 text-muted-foreground" /> Prioridades
      </button>
    </div>
  )
}

/* ───────────── Encabezado de la propuesta: cuál es, qué la distingue, sus datos clave y cómo moverse ───────────── */

function ProposalHeader({ result, idx, go, prefs, timeLabel, onApply }: {
  result: ReturnType<typeof solve>; idx: number; go: (i: number) => void; prefs: PlanPrefs; timeLabel: (m: number) => string; onApply: () => void
}) {
  const p = result.list[idx], m = p.m
  const facts: { Icon: typeof Clock; ok: boolean | null; text: string }[] = [
    { Icon: Hourglass, ok: !m.gap, text: m.gap ? `${hours(m.gap)} de huecos` : "Sin huecos" },
    { Icon: Clock, ok: m.last <= prefs.end * 60, text: `Sales ${timeLabel(m.last)}` },
    { Icon: CalendarCheck, ok: prefs.free === "none" ? null : m.mon || m.fri, text: m.mon && m.fri ? "Lun y vie libres" : m.mon ? "Lunes libre" : m.fri ? "Viernes libre" : "Sin día libre" },
    { Icon: CalendarDays, ok: null, text: plural(m.days, "día", "días") },
  ]
  return (
    <div className="flex items-center gap-3 p-4">
      <div className="min-w-0 flex-1">
        <h3 className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
          <span className="text-base font-semibold">Propuesta <span className="num">{idx + 1}</span> <span className="font-normal text-muted-foreground">de <span className="num">{result.list.length}</span></span></span>
          <span className={cn("text-xs font-medium", idx === 0 ? "text-brand" : "text-muted-foreground")}>{idx === 0 ? "Mejor opción" : diffTrait(p, result.list[0], timeLabel)}</span>
        </h3>
        <ul className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-[13px] text-muted-foreground">
          {facts.map(({ Icon, ok, text }) => (
            <li key={text} className="flex items-center gap-1.5 whitespace-nowrap">
              <Icon className={cn("size-3.5 shrink-0", ok === true ? "text-emerald-600 dark:text-emerald-400" : ok === false ? "text-amber-600 dark:text-amber-400" : "")} />
              <span className={cn(ok === false && "text-foreground")}>{text}</span>
            </li>
          ))}
        </ul>
      </div>
      <div className="flex shrink-0 items-center gap-1.5">
        {([[-1, ArrowLeft, "Propuesta anterior"], [1, ArrowRight, "Siguiente propuesta"]] as const).map(([d, Icon, label]) => (
          <button key={label} type="button" onClick={() => go(idx + d)} disabled={idx + d < 0 || idx + d >= result.list.length} aria-label={label}
            className="grid size-11 place-items-center rounded-full border transition-colors hover:bg-foreground hover:text-background disabled:pointer-events-none disabled:opacity-30 sm:size-10">
            <Icon className="size-4" />
          </button>
        ))}
        <Button onClick={onApply} className="ml-1.5 h-10 rounded-xl px-4 max-lg:hidden">
          <Check className="size-4" /> Usar este horario
        </Button>
      </div>
    </div>
  )
}

/* ───────────── Vista previa de las propuestas: miniaturas de la semana para saltar a cualquiera ─────────────
 * Móvil: fila deslizable con «imán» (scroll-snap) y tarjetas un poco más grandes para el dedo.
 * PC: la misma fila, más compacta; la actual siempre queda a la vista. */

function Strip({ result, idx, go, chosen, colors, sat, timeLabel }: {
  result: ReturnType<typeof solve>; idx: number; go: (i: number) => void; chosen: PCourse[]; colors: Record<string, ColorSwatch>; sat: boolean; timeLabel: (m: number) => string
}) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const strip = ref.current, el = strip?.querySelector<HTMLElement>("[aria-selected=true]")
    if (strip && el) strip.scrollTo({ left: el.offsetLeft - strip.clientWidth / 2 + el.clientWidth / 2, behavior: "smooth" })
  }, [idx])
  const nd = sat ? 6 : 5
  // la miniatura usa el mismo rango de horas que la semana: así las clases llenan el recuadro
  const all = chosen.flatMap((c) => c.groups.flatMap((g) => g.ses))
  const h0 = Math.min(...all.map((s) => Math.floor(s.s / 60)), 7), h1 = Math.max(...all.map((s) => Math.ceil(s.e / 60)), h0 + 6)
  const k = 36 / (h1 - h0)
  return (
    <div ref={ref} role="listbox" aria-label="Propuestas" className="no-scrollbar flex snap-x snap-mandatory scroll-px-4 gap-2 overflow-x-auto border-t px-4 py-3">
      {result.list.slice(0, 30).map((p, i) => (
        <button key={p.pick.map((o) => o.sig).join("#")} type="button" role="option" aria-selected={i === idx} onClick={() => go(i)}
          aria-label={`Propuesta ${i + 1}: ${i === 0 ? "la mejor" : diffTrait(p, result.list[0], timeLabel)}`}
          className={cn("flex w-[5.25rem] shrink-0 snap-start flex-col gap-1.5 rounded-xl p-1.5 text-left transition-colors duration-200 lg:w-[4.75rem]",
            i === idx ? "bg-foreground/[0.06] ring-1 ring-foreground/30" : "hover:bg-foreground/[0.04]")}>
          <svg viewBox={`0 0 ${nd * 12} 40`} className="h-auto w-full rounded-md bg-muted" aria-hidden>
            {p.pick.flatMap((o, ci) => o.ses.map((s, j) => (
              <rect key={`${ci}-${j}`} x={s.d * 12 + 1.5} y={(s.s / 60 - h0) * k + 2} width={9} height={Math.max(2, ((s.e - s.s) / 60) * k - 1)} rx={1.5} fill={colors[chosen[ci].code]?.bg} />
            )))}
          </svg>
          <span className="flex gap-1 px-0.5 text-[11px] leading-tight">
            <span className={cn("num font-semibold", i === idx ? "text-foreground" : "text-muted-foreground")}>{i + 1}</span>
            <span className={cn("line-clamp-2", i === idx ? "text-foreground" : "text-muted-foreground")}>{i === 0 ? "La mejor" : diffTrait(p, result.list[0], timeLabel)}</span>
          </span>
        </button>
      ))}
    </div>
  )
}

/* ───────────── Vista previa de la semana ───────────── */

function Week({ pick, chosen, colors, prefs, sat, lit, setLit, onPick, timeLabel }: {
  pick: Opt[]; chosen: PCourse[]; colors: Record<string, ColorSwatch>; prefs: PlanPrefs; sat: boolean; lit: number | null; setLit: (i: number | null) => void
  onPick: (ci: number) => void; timeLabel: (m: number) => string
}) {
  // rango fijo según todas las opciones elegibles: al pasar de propuesta la cuadrícula no «salta»
  const all = chosen.flatMap((c) => c.groups.flatMap((g) => g.ses))
  const h0 = Math.min(...all.map((s) => Math.floor(s.s / 60)), 7)
  const h1 = Math.max(...all.map((s) => Math.ceil(s.e / 60)), h0 + 6)
  const nd = sat ? 6 : 5
  const y = (min: number) => ((min - h0 * 60) / 60) * PX
  // en el teléfono el eje de horas es mínimo («7», «1p») para dejarle el ancho a las clases
  const twelve = /M$/.test(timeLabel(0))
  const shortHour = (h: number) => (twelve ? `${h % 12 || 12}${h < 12 ? "a" : "p"}` : String(h))
  const byDay = Array.from({ length: nd }, (_, d) => pick.flatMap((o, ci) => o.ses.filter((s) => s.d === d).map((s, k) => ({ s, ci, k }))).sort((a, b) => a.s.s - b.s.s))

  return (
    <div className="pb-2">
      <div>
        <div className="flex px-1 pt-3 pb-2">
          <div className="w-7 shrink-0 sm:w-14" />
          {byDay.map((list, d) => (
            <div key={d} className="flex-1 text-center">
              <span className={cn("text-xs font-semibold", list.length ? "text-muted-foreground" : "text-brand")}>{SHORT[d]}</span>
              <span className={cn("block h-4 text-[11px] text-brand transition-opacity duration-200", list.length && "opacity-0")}>libre</span>
            </div>
          ))}
        </div>
        <div className="relative flex border-t" style={{ height: (h1 - h0) * PX + 12 }}>
          <div className="relative w-7 shrink-0 sm:w-14">
            {range(0, h1 - h0).map((i) => (
              <span key={i} className="num absolute right-1.5 text-[10px] whitespace-nowrap text-muted-foreground sm:right-2.5" style={{ top: i * PX }}>
                <span className="sm:hidden">{shortHour(h0 + i)}</span>
                <span className="max-sm:hidden">{timeLabel((h0 + i) * 60).replace(/:00 (AM|PM)$/, " $1")}</span>
              </span>
            ))}
          </div>
          {byDay.map((list, d) => {
            const gaps: { s: number; e: number }[] = []
            let end = -1
            for (const { s } of list) { if (end >= 0 && s.s > end) gaps.push({ s: end, e: s.s }); end = Math.max(end, s.e) }
            return (
              <div key={d} className={cn("relative flex-1 border-l border-border/60 transition-colors duration-200", !list.length && "bg-brand/[0.04]")}>
                {range(0, h1 - h0).map((i) => <div key={i} className="absolute inset-x-0 border-t border-dashed border-border/50" style={{ top: i * PX + 6 }} />)}
                {gaps.map((g) => (
                  <div key={g.s} className="absolute inset-x-0.5 grid place-items-center rounded-lg border border-dashed border-amber-500/50 bg-amber-500/[0.06] text-[10px] font-medium text-amber-700 sm:inset-x-1.5 dark:text-amber-300"
                    style={{ top: y(g.s) + 6 + 2, height: y(g.e) - y(g.s) - 4 }}>
                    <span className="num"><span className="max-sm:hidden">Hueco </span>{hours(g.e - g.s)}</span>
                  </div>
                ))}
                {list.map(({ s, ci, k }) => {
                  const c = chosen[ci], col = colors[c.code]
                  const h = y(s.e) - y(s.s) - 3
                  return (
                    <div key={`${ci}-${k}`} role="button" tabIndex={0} aria-label={`${c.name}, ${SHORT[s.d]} ${timeLabel(s.s)}: cambiar grupo`}
                      onPointerEnter={(e) => e.pointerType === "mouse" && setLit(ci)} onPointerLeave={(e) => e.pointerType === "mouse" && setLit(null)}
                      onClick={() => onPick(ci)} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onPick(ci) } }}
                      className={cn("absolute inset-x-0.5 z-[1] cursor-pointer overflow-hidden rounded-lg py-1 pr-1 pl-2 text-left text-neutral-900 shadow-[inset_3px_0_0_var(--c)] transition-[opacity,filter,transform] duration-200 outline-none focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.97] sm:inset-x-1.5 sm:py-1.5 sm:pr-2 sm:pl-3",
                        lit !== null && (lit === ci ? "z-10" : "opacity-40 saturate-50"))}
                      style={{ "--c": col?.border, background: col?.bg, top: y(s.s) + 6 + 1, height: h, viewTransitionName: `pv-${ci}-${k}` } as React.CSSProperties}>
                      <p className="line-clamp-3 text-[10px] leading-tight font-semibold sm:line-clamp-2 sm:text-[11px] lg:text-xs">{c.name}</p>
                      {h > 44 && <p className="num mt-0.5 text-[10px] opacity-70 max-sm:hidden">G{pick[ci].groups[0]} · {timeLabel(s.s)}</p>}
                    </div>
                  )
                })}
              </div>
            )
          })}
          {prefs.end > h0 && prefs.end < h1 && (
            <div aria-hidden className="pointer-events-none absolute right-0 left-7 z-[5] border-t-2 border-dashed border-brand/60 transition-[top] duration-300 sm:left-14" style={{ top: y(prefs.end * 60) + 6, viewTransitionName: "pv-end" }}>
              <span className="num absolute -top-2.5 right-1.5 rounded-full bg-brand px-2 py-px text-[10px] font-semibold text-white">{timeLabel(prefs.end * 60)}</span>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
