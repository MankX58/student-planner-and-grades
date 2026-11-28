"use client"

import { useDeferredValue, useEffect, useMemo, useRef, useState } from "react"
import { flushSync } from "react-dom"
import { ArrowLeft, ArrowRight, Check, ChevronDown, FileUp, Lock, Search, SlidersHorizontal, Sparkles } from "lucide-react"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { useSheetBack } from "@/lib/use-sheet-back"
import { Button } from "@/components/ui/button"
import { COLORS_PALETTE, type ClassSession, type ColorSwatch, type Subject } from "@/lib/horario-data"
import { DEFAULT_PREFS, clash, optionsOf, parseSchedule, readPdf, solve, type FreeDay, type Opt, type PCourse, type PlanPrefs, type SavedPlan, type WeightKey } from "@/lib/schedule-planner"
import { cn } from "@/lib/utils"

const SHORT = ["Lun", "Mar", "Mié", "Jue", "Vie", "Sáb"]
const FREE: [FreeDay, string][] = [["mon", "Lunes"], ["fri", "Viernes"], ["any", "Lun o Vie"], ["none", "Da igual"]]
const WEIGHTS: [WeightKey, string][] = [["gap", "Evitar huecos"], ["late", "Salir temprano"], ["free", "Tener el día libre"], ["early", "No madrugar"], ["days", "Ir menos días"]]
const spring = "cubic-bezier(.34,1.4,.5,1)"
const PX = 40 // px por hora en la vista previa
const norm = (t: string) => t.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase()
/** Vibración muy corta al elegir o cambiar de propuesta (solo donde el teléfono la permite). */
const buzz = () => { try { navigator.vibrate?.(8) } catch {} }
const hours = (min: number) => { const h = min / 60; return `${Number.isInteger(h) ? h : h.toFixed(1)} h` }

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

function Upload({ reading, error, onFile, onClose, hasClasses }: { reading: string | null; error: string | null; onFile: (f?: File) => void; onClose: () => void; hasClasses: boolean }) {
  const [over, setOver] = useState(false)
  return (
    <div className="animate-rise space-y-4">
      <label
        onDragOver={(e) => { e.preventDefault(); setOver(true) }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => { e.preventDefault(); setOver(false); onFile(e.dataTransfer.files[0]) }}
        className={cn(
          "group relative flex cursor-pointer flex-col items-center overflow-hidden rounded-2xl border-2 border-dashed bg-card px-6 py-14 text-center transition duration-300",
          over ? "scale-[1.01] border-brand bg-brand/[0.06]" : "hover:border-foreground/30"
        )}
      >
        <input type="file" accept="application/pdf" className="sr-only" disabled={!!reading} onChange={(e) => { onFile(e.target.files?.[0]); e.target.value = "" }} />
        {/* bloques de colores que «flotan»: anticipan la semana que se va a armar */}
        <div aria-hidden className="mb-5 flex h-14 items-end gap-1.5">
          {COLORS_PALETTE.slice(0, 5).map((c, i) => (
            <span key={c.bg} className={cn("w-5 rounded-md shadow-[inset_0_-3px_0_var(--b)] transition-transform duration-500", reading ? "animate-pulse" : "group-hover:-translate-y-1")}
              style={{ background: c.bg, "--b": c.border, height: [34, 52, 26, 44, 30][i], transitionDelay: `${i * 40}ms`, animation: reading ? undefined : `rise .5s ${i * 70}ms both` } as React.CSSProperties} />
          ))}
        </div>
        {reading ? (
          <>
            <h3 className="text-lg font-semibold">Leyendo tu PDF…</h3>
            <p className="mt-1 max-w-xs truncate text-sm text-muted-foreground">{reading}</p>
          </>
        ) : (
          <>
            <h3 className="text-lg font-semibold">Arma tu horario desde la oferta de la U</h3>
            <p className="mx-auto mt-1.5 max-w-sm text-sm text-muted-foreground">
              Sube el PDF de horarios con códigos, grupos y horas. Eliges tus materias y te propongo las combinaciones con menos huecos.
            </p>
            <span className="mt-5 inline-flex h-11 items-center gap-2 rounded-xl bg-foreground px-5 text-sm font-semibold text-background transition group-hover:opacity-90 group-active:scale-[0.97]">
              <FileUp className="size-4" /> Elegir PDF
            </span>
            <p className="mt-3 text-xs text-muted-foreground"><span className="pointer-coarse:hidden">o arrástralo aquí · </span>se lee en tu dispositivo, no se sube a ningún lado</p>
          </>
        )}
      </label>
      {error && <p role="alert" className="animate-rise rounded-xl bg-amber-500/15 px-4 py-3 text-sm text-amber-800 dark:text-amber-300">{error}</p>}
      <button type="button" onClick={onClose} className="mx-auto flex items-center gap-1.5 text-sm text-muted-foreground transition hover:text-foreground">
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

  const [panel, setPanel] = useState<"materias" | "prefs">("materias")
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
  const [prefsOpen, setPrefsOpen] = useState(false)
  useSheetBack(prefsOpen, () => setPrefsOpen(false))
  useEffect(() => { if (!sel.length) setStep("elegir") }, [sel.length])

  // deslizar la semana a los lados = cambiar de propuesta. La semana sigue al dedo (con resistencia en los extremos) para que se sienta física.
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

  // tocar una clase (o «Cambiar» en la lista) abre sus grupos para elegir uno
  const [sheet, setSheet] = useState<number | null>(null)
  useSheetBack(sheet !== null, () => setSheet(null))
  const prefsSummary = `Salir ${timeLabel(prefs.end * 60)} · ${FREE.find(([v]) => v === prefs.free)?.[1]}`

  const prefsUI = (
    <div className="space-y-6">
      <Range label="Salir antes de" value={prefs.end} min={8} max={22} show={timeLabel(prefs.end * 60)} onChange={(end) => setPrefs({ end })} />
      <Range label="No entrar antes de" value={prefs.start} min={6} max={14} show={timeLabel(prefs.start * 60)} onChange={(start) => setPrefs({ start })} />
      <div>
        <p className="mb-2 text-sm">Día libre preferido</p>
        <div className="relative grid grid-cols-4 rounded-xl bg-muted p-1 text-xs font-medium">
          <span aria-hidden className="absolute inset-y-1 left-1 w-[calc(25%-0.125rem)] rounded-lg bg-background shadow-sm ring-1 ring-border/60"
            style={{ transform: `translateX(${FREE.findIndex(([v]) => v === prefs.free) * 100}%)`, transition: `transform .45s ${spring}` }} />
          {FREE.map(([v, label]) => (
            <button key={v} type="button" aria-pressed={prefs.free === v} onClick={() => setPrefs({ free: v })}
              className={cn("relative h-10 rounded-lg transition-colors lg:h-9", prefs.free === v ? "text-foreground" : "text-muted-foreground hover:text-foreground")}>{label}</button>
          ))}
        </div>
      </div>
      <details className="group/w rounded-xl border px-3">
        <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between text-sm font-medium">
          Qué pesa más <ChevronDown className="size-4 text-muted-foreground transition-transform group-open/w:rotate-180" />
        </summary>
        <div className="space-y-4 pb-3">
          {WEIGHTS.map(([k, label]) => (
            <label key={k} className="grid grid-cols-[1fr_7rem] items-center gap-3 text-[13px] text-muted-foreground">
              {label}
              <input type="range" min={0} max={5} value={prefs.w[k]} onChange={(e) => setPrefs({ w: { ...prefs.w, [k]: Number(e.target.value) } })} className="h-7 accent-brand" />
            </label>
          ))}
        </div>
      </details>
      <button type="button" onClick={() => setPrefs(DEFAULT_PREFS)} className="text-xs text-muted-foreground underline underline-offset-4 hover:text-foreground">Restablecer</button>
    </div>
  )

  return (
    <div className="grid animate-rise items-start gap-5 pb-24 lg:grid-cols-[21rem_minmax(0,1fr)] lg:pb-0">
      {/* Móvil y tablet: los dos pasos siempre a la vista (y a un toque), fijos bajo la barra superior */}
      <div className="sticky top-[var(--appbar-h)] z-30 -mx-1 -mb-2 bg-background/95 px-1 py-2 backdrop-blur-xl lg:hidden">
        <div className="relative grid grid-cols-2 rounded-xl bg-muted p-1 text-sm font-medium" role="tablist" aria-label="Pasos">
          <span aria-hidden className="absolute inset-y-1 left-1 w-[calc(50%-0.25rem)] rounded-lg bg-background shadow-sm ring-1 ring-border/60"
            style={{ transform: `translateX(${step === "ver" ? 100 : 0}%)`, transition: `transform .45s ${spring}` }} />
          {([["elegir", "Materias", sel.length], ["ver", "Propuestas", cur ? result.list.length : 0]] as const).map(([v, label, n]) => (
            <button key={v} type="button" role="tab" aria-selected={step === v} onClick={() => goStep(v)} disabled={v === "ver" && !sel.length}
              className={cn("relative flex h-10 items-center justify-center gap-1.5 rounded-lg transition-colors disabled:opacity-40", step === v ? "text-foreground" : "text-muted-foreground")}>
              {label}
              {n > 0 && <span key={n} className={cn("num grid h-5 min-w-5 animate-pop place-items-center rounded-full px-1.5 text-[11px]", v === "elegir" ? "bg-brand text-white" : "bg-foreground/10")}>{n}</span>}
            </button>
          ))}
        </div>
      </div>

      {/* ───── Panel: materias y preferencias (en móvil: paso «elegir», a pantalla completa sin scroll anidado) ───── */}
      <aside className={cn("rounded-2xl border bg-card lg:sticky lg:top-6 lg:flex lg:max-h-[calc(100dvh-3rem)] lg:flex-col lg:overflow-hidden", step === "ver" && "max-lg:hidden")}>
        <div className="relative m-3 mb-1 grid grid-cols-2 rounded-xl bg-muted p-1 text-sm font-medium max-lg:hidden" role="tablist">
          <span aria-hidden className="absolute inset-y-1 left-1 w-[calc(50%-0.25rem)] rounded-lg bg-background shadow-sm ring-1 ring-border/60"
            style={{ transform: `translateX(${panel === "prefs" ? 100 : 0}%)`, transition: `transform .45s ${spring}` }} />
          {([["materias", "Materias"], ["prefs", "Preferencias"]] as const).map(([v, label]) => (
            <button key={v} type="button" role="tab" aria-selected={panel === v} onClick={() => setPanel(v)}
              className={cn("relative flex h-9 items-center justify-center gap-1.5 rounded-lg transition-colors", panel === v ? "text-foreground" : "text-muted-foreground hover:text-foreground")}>
              {label}
              {v === "materias" && sel.length > 0 && <span key={sel.length} className="num grid h-5 min-w-5 animate-pop place-items-center rounded-full bg-brand px-1.5 text-[11px] text-white">{sel.length}</span>}
            </button>
          ))}
        </div>

        <div className={cn("flex min-h-0 flex-1 animate-fade-in flex-col", panel === "prefs" && "lg:hidden")}>
          {/* en móvil el buscador se queda pegado bajo la barra superior mientras recorres la lista */}
          <div className="space-y-2.5 rounded-t-2xl bg-card px-4 pt-4 pb-2 max-lg:sticky max-lg:top-[calc(var(--appbar-h)+4rem)] max-lg:z-20 lg:pt-3">
            <p className="text-sm text-muted-foreground lg:hidden">Marca las materias que vas a ver este semestre.</p>
            <label className="relative block">
              <Search className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted-foreground" />
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar materia o código" type="search" enterKeyHint="search"
                className="h-11 w-full rounded-xl border bg-background pr-3 pl-10 text-base outline-none transition focus:border-foreground/40 lg:text-sm" />
            </label>
            {/* filtro: todas o solo las elegidas */}
            <div className="flex gap-1.5 text-xs font-medium">
              {([[false, `Todas · ${courses.length}`], [true, `Elegidas · ${sel.length}`]] as const).map(([v, label]) => (
                <button key={String(v)} type="button" aria-pressed={onlySel === v} onClick={() => setOnlySel(v)} disabled={v && !sel.length}
                  className={cn("tap rounded-full px-3 py-1.5 transition duration-300 disabled:opacity-40", onlySel === v ? "bg-foreground text-background" : "bg-muted text-muted-foreground hover:text-foreground")}>
                  {label}
                </button>
              ))}
            </div>
          </div>
          <div className="min-h-0 flex-1 px-2 pb-2 [scrollbar-width:thin] lg:overflow-auto">
            {groups.map(([cat, list]) => (
              <section key={cat}>
                {groups.length > 1 && (
                  <h4 className="bg-card/95 px-3 pt-4 pb-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground backdrop-blur lg:sticky lg:top-0 lg:z-10">
                    {cat} <span className="font-normal opacity-70">· {list.length}</span>
                  </h4>
                )}
                <ul key={`${q}${onlySel}`} className="stagger space-y-0.5">
                  {list.map((c) => {
                    const on = sel.includes(c.code)
                    const virtual = c.groups.every((g) => !g.ses.length)
                    const col = colors[c.code]
                    return (
                      <li key={c.code}>
                        <button type="button" onClick={() => toggle(c.code)} aria-pressed={on}
                          className={cn("flex min-h-14 w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition duration-300 active:scale-[0.99] lg:min-h-0", on ? "" : "hover:bg-foreground/[0.04]")}
                          style={on ? { background: `color-mix(in oklab, ${col?.bg} 16%, transparent)` } : undefined}>
                          <span className={cn("grid size-6 shrink-0 place-items-center rounded-md border-2 transition duration-300 lg:size-5", on ? "scale-110 -rotate-6 border-transparent" : "border-foreground/25")}
                            style={on ? { background: col?.border } : undefined}>
                            {on && <Check className="size-3.5 animate-pop text-white" strokeWidth={3} />}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block text-[15px] leading-snug lg:text-sm">{c.name}</span>
                            <span className="num mt-0.5 block text-[11px] text-muted-foreground">{virtual ? "Virtual" : `${c.groups.length} grupo${c.groups.length === 1 ? "" : "s"}`}</span>
                          </span>
                        </button>
                      </li>
                    )
                  })}
                </ul>
              </section>
            ))}
            {!groups.length && <p className="px-3 py-8 text-center text-sm text-muted-foreground">{onlySel ? "Aún no eliges materias." : <>Nada coincide con «{q}».</>}</p>}
          </div>
          <label className="flex min-h-11 cursor-pointer items-center gap-2 border-t px-4 py-3 text-xs text-muted-foreground transition hover:text-foreground">
            <FileUp className="size-3.5 shrink-0" />
            <span className="truncate">{reading ? `Leyendo ${reading}…` : <>{plan.file ?? "PDF cargado"} · <u className="underline-offset-2">cambiar</u></>}</span>
            <input type="file" accept="application/pdf" className="sr-only" onChange={(e) => { onFile(e.target.files?.[0]); e.target.value = "" }} />
          </label>
          {error && <p className="mx-4 mb-3 rounded-lg bg-amber-500/15 px-3 py-2 text-xs text-amber-800 dark:text-amber-300">{error}</p>}
        </div>

        {/* escritorio: preferencias en el mismo panel (en móvil van en una hoja inferior) */}
        <div className={cn("animate-fade-in overflow-auto px-4 pt-3 pb-4", panel === "prefs" ? "max-lg:hidden" : "hidden")}>{prefsUI}</div>
      </aside>

      {/* Móvil · paso 1: el botón para pasar a las propuestas, siempre a mano del pulgar */}
      {step === "elegir" && (
        <div className="sticky bottom-[calc(4.75rem+env(safe-area-inset-bottom))] z-20 -mt-2 md:bottom-4 lg:hidden">
          <button type="button" onClick={() => goStep("ver")} disabled={!sel.length}
            className="flex h-16 w-full animate-rise items-center gap-3 rounded-2xl bg-foreground pr-4 pl-5 text-left text-background shadow-lg shadow-black/25 transition active:scale-[0.98] disabled:opacity-60">
            {chosen.length > 0 && (
              <span aria-hidden className="flex shrink-0 -space-x-1.5">
                {chosen.slice(0, 6).map((c) => <span key={c.code} className="size-4 animate-pop rounded-full ring-2 ring-foreground" style={{ background: colors[c.code]?.bg }} />)}
              </span>
            )}
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-semibold">{sel.length ? `${sel.length} materia${sel.length === 1 ? "" : "s"} elegida${sel.length === 1 ? "" : "s"}` : "Elige al menos una materia"}</span>
              <span className="block truncate text-xs opacity-70">
                {!sel.length ? "Toca las de la lista" : cur ? `${result.list.length} propuesta${result.list.length === 1 ? "" : "s"} sin cruces` : "Chocan entre sí: revisa cuáles"}
              </span>
            </span>
            {sel.length > 0 && <span className="flex items-center gap-1.5 text-sm font-semibold">Ver <ArrowRight className="size-4" /></span>}
          </button>
        </div>
      )}

      {/* ───── Propuestas (en móvil: paso «ver») ───── */}
      <section className={cn("min-w-0 space-y-4", step === "elegir" && "max-lg:hidden")}>
        {/* Móvil: preferencias a un toque, con su resumen a la vista */}
        <div className="lg:hidden">
          <button type="button" onClick={() => setPrefsOpen(true)}
            className="flex h-12 w-full items-center gap-3 rounded-2xl border bg-card px-4 text-left transition active:scale-[0.99]">
            <SlidersHorizontal className="size-4 shrink-0 text-brand" />
            <span className="text-sm font-medium">Preferencias</span>
            <span className="num ml-auto truncate text-xs text-muted-foreground">{prefsSummary}</span>
            <ChevronDown className="size-4 shrink-0 -rotate-90 text-muted-foreground" />
          </button>
        </div>

        {!chosen.length ? (
          <div className="animate-scale-in rounded-2xl border border-dashed bg-card/60 px-6 py-16 text-center">
            <div className="grad mx-auto mb-4 grid size-12 place-items-center rounded-xl"><Sparkles className="size-5" /></div>
            <h3 className="font-semibold">Elige las materias que vas a ver</h3>
            <p className="mx-auto mt-1 max-w-xs text-sm text-muted-foreground">{courses.length} materias en la oferta. Al marcar las tuyas aparece aquí tu mejor semana.</p>
          </div>
        ) : !cur ? (
          <div className="animate-scale-in rounded-2xl border border-dashed bg-card/60 px-6 py-14 text-center">
            <h3 className="font-semibold">No hay forma de verlas todas sin cruces</h3>
            <p className="mx-auto mt-1 max-w-sm text-sm text-muted-foreground">
              {result.conflicts.length ? "Estas materias chocan en todos sus grupos:" : Object.keys(pins).length ? "Prueba soltando un grupo fijado." : "Prueba quitando una materia."}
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
            <ProposalBar result={result} idx={idx} go={go} prefs={prefs} chosen={chosen} colors={colors} sat={sat} />
            <div {...swipe} className="touch-pan-y">
              <div style={{ transform: `translateX(${drag}px)`, transition: drag ? "none" : `transform .4s ${spring}` }}>
                <Week pick={cur.pick} chosen={chosen} colors={colors} prefs={prefs} sat={sat} lit={lit ?? sheet} setLit={setLit} onPick={setSheet} timeLabel={timeLabel} />
              </div>
              <p className="mt-2 text-center text-[11px] text-muted-foreground lg:hidden">
                {result.list.length > 1 && <span className="sm:hidden">Desliza para ver otra propuesta · </span>}Toca una clase para cambiar su grupo
              </p>
            </div>
            <div className="overflow-hidden rounded-2xl border bg-card">
              <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 px-4 pt-3.5 pb-1">
                <h3 className="text-sm font-semibold">Grupos de esta propuesta</h3>
                <span className="text-xs text-muted-foreground">Fija un grupo y lo demás se acomoda</span>
              </div>
              <ul className="divide-y">
                {cur.pick.map((o, ci) => {
                  const c = chosen[ci]
                  return (
                    <li key={c.code} onPointerEnter={(e) => e.pointerType === "mouse" && setLit(ci)} onPointerLeave={(e) => e.pointerType === "mouse" && setLit(null)}
                      className={cn("grid animate-rise grid-cols-[0.25rem_minmax(0,1fr)] gap-x-3 gap-y-2.5 px-4 py-3.5 transition-colors sm:grid-cols-[0.25rem_minmax(0,1fr)_auto] sm:items-center sm:gap-y-1.5 sm:py-3", lit === ci && "bg-foreground/[0.04]")}
                      style={{ animationDelay: `${ci * 40}ms` }}>
                      <span className="row-span-2 h-full rounded-full sm:row-span-1" style={{ background: colors[c.code]?.border }} />
                      <div className="min-w-0">
                        <p className="text-sm font-semibold max-sm:leading-snug sm:truncate">{c.name}</p>
                        <p className="num text-xs text-muted-foreground sm:truncate">
                          {o.ses.length ? o.ses.map((s) => `${SHORT[s.d]} ${timeLabel(s.s)}–${timeLabel(s.e)}`).join(" · ") : "Virtual · sin horario fijo"}
                          {o.teacher ? ` · ${o.teacher}` : ""}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="num shrink-0 text-sm font-semibold">G{o.groups[0]}{o.groups.length > 1 && <span className="ml-1 text-[11px] font-normal text-muted-foreground">o {o.groups.slice(1).join(", ")}</span>}</span>
                        {/* en el teléfono: un botón que abre la hoja con los grupos (horarios a la vista y si encajan) */}
                        <button type="button" onClick={() => setSheet(ci)}
                          className={cn("flex h-10 flex-1 items-center justify-center gap-1.5 rounded-lg border text-sm font-medium transition active:scale-[0.98] sm:hidden", pins[c.code] && "border-foreground bg-foreground text-background")}>
                          {pins[c.code] ? <><Lock className="size-3.5" /> Fijado</> : "Cambiar grupo"}
                        </button>
                        <span className="relative max-sm:hidden">
                          <select value={pins[c.code] ?? ""} onChange={(e) => pin(c.code, e.target.value)} aria-label={`Grupo de ${c.name}`}
                            className={cn("h-10 w-full appearance-none rounded-lg border pr-8 pl-3 text-sm transition sm:h-8 sm:max-w-36 sm:pl-2.5 sm:text-xs", pins[c.code] ? "border-foreground bg-foreground text-background" : "bg-background")}>
                            <option value="">Grupo automático</option>
                            {optionsOf(c).map((a) => <option key={a.sig} value={a.sig}>Fijar G{a.groups.join("/")}{a.ses.length ? ` · ${a.ses.map((s) => `${SHORT[s.d]} ${timeLabel(s.s)}`).join(", ")}` : " · virtual"}</option>)}
                          </select>
                          {pins[c.code] ? <Lock className="pointer-events-none absolute top-1/2 right-2.5 size-3.5 -translate-y-1/2 text-background" /> : <ChevronDown className="pointer-events-none absolute top-1/2 right-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />}
                        </span>
                      </div>
                    </li>
                  )
                })}
              </ul>
            </div>
          </>
        )}

        {cur && (
          <div className="sticky bottom-[calc(4.75rem+env(safe-area-inset-bottom))] z-20 flex animate-rise items-center gap-3 rounded-2xl border bg-card p-2.5 pl-4 shadow-(--card-shadow) md:bottom-4">
            <p className="min-w-0 flex-1 text-xs leading-snug text-muted-foreground">
              {newCount ? `Crea ${newCount} materia${newCount === 1 ? "" : "s"} y ` : ""}reemplaza sus clases en tu horario.
              {satInPick && " Las del sábado no se agregan."}
            </p>
            <Button onClick={() => onApply(plan, cur.pick.map((opt, ci) => ({ course: chosen[ci], opt })), colors)} className="h-11 shrink-0 rounded-xl px-4 lg:h-10">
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
                    <span className="size-3.5 shrink-0 rounded" style={{ background: colors[c.code]?.border }} />{c.name}
                  </DialogTitle>
                  <DialogDescription>Elige el grupo que prefieras; lo demás se reacomoda solo.</DialogDescription>
                </DialogHeader>
                <ul className="-mx-1 max-h-[55dvh] space-y-2 overflow-auto px-1">
                  {optionsOf(c).map((a, i) => {
                    const isNow = a.sig === now.sig
                    const hits = others.filter((x) => clash(a, x.o))
                    const blocked = hits.filter((x) => pins[chosen[x.i].code])
                    return (
                      <li key={a.sig} className="animate-rise" style={{ animationDelay: `${i * 40}ms` }}>
                        <button type="button" onClick={() => { pin(c.code, a.sig); setSheet(null) }}
                          className={cn("w-full rounded-xl border p-3.5 text-left transition active:scale-[0.99]", isNow ? "border-foreground/50 bg-foreground/[0.04]" : "hover:bg-foreground/[0.03]")}>
                          <span className="flex items-center justify-between gap-3">
                            <span className="num font-semibold">G{a.groups.join(" / ")}</span>
                            {isNow ? <span className="flex items-center gap-1 text-xs font-medium text-brand"><Check className="size-3.5" />{pins[c.code] ? "Fijado" : "En esta propuesta"}</span>
                              : blocked.length ? <span className="text-right text-xs text-destructive">Choca con {chosen[blocked[0].i].name} (fijada)</span>
                              : hits.length ? <span className="text-right text-xs text-amber-600 dark:text-amber-400">Mueve {hits.length === 1 ? chosen[hits[0].i].name : `${hits.length} materias`}</span>
                              : <span className="text-xs text-emerald-600 dark:text-emerald-400">Encaja</span>}
                          </span>
                          <span className="mt-2.5 flex flex-wrap gap-1.5">
                            {a.ses.length ? a.ses.map((s) => <span key={`${s.d}${s.s}`} className="num rounded-md bg-muted px-2 py-1 text-xs">{SHORT[s.d]} {timeLabel(s.s)}–{timeLabel(s.e)}</span>)
                              : <span className="text-xs text-muted-foreground">Virtual · sin horario fijo</span>}
                          </span>
                          {a.teacher && <span className="mt-2 block truncate text-xs text-muted-foreground">{a.teacher}</span>}
                        </button>
                      </li>
                    )
                  })}
                </ul>
                {pins[c.code] && (
                  <Button variant="outline" onClick={() => { pin(c.code, ""); setSheet(null) }} className="h-11 w-full rounded-xl">Volver a grupo automático</Button>
                )}
              </>
            )
          })()}
        </DialogContent>
      </Dialog>

      {/* Móvil: preferencias en una hoja inferior; los cambios se ven al instante detrás */}
      <Dialog open={prefsOpen} onOpenChange={setPrefsOpen}>
        <DialogContent className="gap-5 sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Preferencias</DialogTitle>
            <DialogDescription>Qué hace bueno a un horario para ti.</DialogDescription>
          </DialogHeader>
          {prefsUI}
          <Button onClick={() => setPrefsOpen(false)} className="h-11 w-full rounded-xl">
            Ver {result.list.length ? `${result.list.length} propuesta${result.list.length === 1 ? "" : "s"}` : "propuestas"}
          </Button>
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

function Range({ label, value, min, max, show, onChange }: { label: string; value: number; min: number; max: number; show: string; onChange: (v: number) => void }) {
  return (
    <label className="block">
      <span className="mb-2 flex items-center justify-between text-sm">
        {label}
        <span key={value} className="num animate-pop rounded-full bg-foreground px-2 py-0.5 text-xs font-semibold text-background">{show}</span>
      </span>
      <input type="range" min={min} max={max} value={value} onChange={(e) => onChange(Number(e.target.value))} className="w-full accent-brand" />
    </label>
  )
}

/* ───────────── Barra de propuestas: número, métricas, flechas y miniaturas ───────────── */

function ProposalBar({ result, idx, go, prefs, chosen, colors, sat }: {
  result: ReturnType<typeof solve>; idx: number; go: (i: number) => void; prefs: PlanPrefs; chosen: PCourse[]; colors: Record<string, ColorSwatch>; sat: boolean
}) {
  const m = result.list[idx].m
  const dir = useRef({ idx, d: 1 })
  if (dir.current.idx !== idx) dir.current = { idx, d: idx > dir.current.idx ? 1 : -1 }
  const stripRef = useRef<HTMLDivElement>(null)
  useEffect(() => { stripRef.current?.querySelector("[aria-current=true]")?.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "smooth" }) }, [idx])
  const pills: [string, "ok" | "no" | ""][] = [
    [m.gap ? `${hours(m.gap)} de huecos` : "Sin huecos", m.gap ? "no" : "ok"],
    [`Sales máx. ${Math.floor(m.last / 60)}:${String(m.last % 60).padStart(2, "0")}`, m.last <= prefs.end * 60 ? "ok" : "no"],
    [m.mon && m.fri ? "Lunes y viernes libres" : m.mon ? "Lunes libre" : m.fri ? "Viernes libre" : "Sin lunes ni viernes libre", m.mon || m.fri ? "ok" : prefs.free === "none" ? "" : "no"],
    [`${m.days} día${m.days === 1 ? "" : "s"} a la U`, ""],
  ]
  const nd = sat ? 6 : 5
  return (
    <div className="overflow-hidden rounded-2xl border bg-card p-4">
      <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
        <div className="flex items-baseline gap-2">
          <span key={idx} className="num inline-block text-4xl leading-none font-semibold tracking-tighter sm:text-5xl"
            style={{ animation: `${dir.current.d < 0 ? "drop" : "rise"} .45s ${spring} both` }}>
            {String(idx + 1).padStart(2, "0")}
          </span>
          <span className="text-xs leading-tight text-muted-foreground">de {result.list.length}{result.count > result.list.length ? " mejores" : ""}<br />propuestas</span>
        </div>
        <div key={idx} className="stagger no-scrollbar flex gap-1.5 max-sm:order-last max-sm:-mx-4 max-sm:basis-[calc(100%+2rem)] max-sm:overflow-x-auto max-sm:px-4 sm:flex-1 sm:flex-wrap">
          {pills.map(([t, st]) => (
            <span key={t} className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-muted px-2.5 py-1.5 text-xs font-medium sm:py-1">
              <span className={cn("size-1.5 rounded-full", st === "ok" ? "bg-emerald-500" : st === "no" ? "bg-amber-500" : "bg-muted-foreground/50")} />{t}
            </span>
          ))}
        </div>
        <div className="ml-auto flex gap-1.5">
          {[[-1, ArrowLeft, "Anterior"], [1, ArrowRight, "Siguiente"]].map(([d, Icon, label]) => {
            const I = Icon as typeof ArrowLeft
            const next = idx + (d as number)
            return (
              <button key={label as string} type="button" onClick={() => go(next)} disabled={next < 0 || next >= result.list.length} aria-label={label as string}
                className="grid size-11 place-items-center rounded-full border transition duration-300 hover:bg-foreground hover:text-background active:scale-90 disabled:pointer-events-none disabled:opacity-30 sm:size-10">
                <I className="size-4" />
              </button>
            )
          })}
        </div>
      </div>
      {result.list.length > 1 && (
        <div ref={stripRef} className="no-scrollbar -mx-1 mt-3.5 flex gap-2 overflow-x-auto border-t px-1 pt-3.5 max-sm:hidden">
          {result.list.slice(0, 30).map((p, i) => (
            <button key={p.pick.map((o) => o.sig).join("#")} type="button" onClick={() => go(i)} aria-current={i === idx} aria-label={`Propuesta ${i + 1}`}
              className={cn("flex shrink-0 animate-pop flex-col items-center gap-1 rounded-xl border p-1.5 transition duration-300 hover:-translate-y-0.5", i === idx ? "border-foreground/60 bg-foreground/[0.04]" : "border-transparent")}
              style={{ animationDelay: `${Math.min(i, 12) * 30}ms` }}>
              <svg width={58} height={38} viewBox={`0 0 ${nd * 12} 38`} className="rounded-md bg-muted/60">
                {p.pick.flatMap((o, ci) => o.ses.map((s, k) => (
                  <rect key={`${ci}-${k}`} x={s.d * 12 + 1.5} y={((s.s - 360) / 60) * 2.4 + 1} width={9} height={Math.max(2, ((s.e - s.s) / 60) * 2.4 - 1)} rx={1.5} fill={colors[chosen[ci].code]?.bg} />
                )))}
              </svg>
              <span className="num text-[10px] text-muted-foreground">{String(i + 1).padStart(2, "0")}</span>
            </button>
          ))}
        </div>
      )}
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
    <div className="overflow-hidden rounded-2xl border bg-card">
      <div className="pb-2">
        <div className="flex px-1 pt-2.5 pb-2">
          <div className="w-7 shrink-0 sm:w-14" />
          {byDay.map((list, d) => (
            <div key={d} className="flex-1 text-center">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground sm:tracking-[0.16em]">{SHORT[d]}</span>
              <span className={cn("block h-3.5 text-[10px] font-semibold uppercase tracking-wider text-brand transition-opacity duration-500", list.length && "opacity-0")}>libre</span>
            </div>
          ))}
        </div>
        <div className="relative flex border-t" style={{ height: (h1 - h0) * PX + 12 }}>
          <div className="relative w-7 shrink-0 sm:w-14">
            {Array.from({ length: h1 - h0 + 1 }, (_, i) => (
              // eje compacto: «6:00» (24 h) o «6 AM» (12 h), siempre en una línea
              <span key={i} className="num absolute right-1.5 whitespace-nowrap text-[10px] text-muted-foreground/80 sm:right-2.5" style={{ top: i * PX }}>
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
              <div key={d} className="relative flex-1 border-l border-border/50">
                {Array.from({ length: h1 - h0 + 1 }, (_, i) => <div key={i} className="absolute inset-x-0 border-t border-dashed border-border/40" style={{ top: i * PX + 6 }} />)}
                {!list.length && (
                  <div aria-hidden className="absolute inset-0.5 grid animate-fade-in place-items-center rounded-xl bg-brand/[0.05] sm:inset-1.5">
                    <span className="text-xl sm:text-3xl font-semibold tracking-[0.2em] text-brand/25 uppercase [writing-mode:vertical-rl] rotate-180">Libre</span>
                  </div>
                )}
                {gaps.map((g) => (
                  <div key={g.s} className="absolute inset-x-0.5 grid animate-fade-in sm:inset-x-1.5 place-items-center rounded-lg border border-dashed border-amber-500/60 text-[10px] font-medium text-amber-700 dark:text-amber-300"
                    style={{ top: y(g.s) + 6 + 2, height: y(g.e) - y(g.s) - 4, background: "repeating-linear-gradient(-45deg,transparent 0 5px,color-mix(in oklab,var(--color-amber-500) 12%,transparent) 5px 10px)" }}>
                    <span className="num"><span className="max-sm:hidden">Hueco </span>{hours(g.e - g.s)}</span>
                  </div>
                ))}
                {list.map(({ s, ci, k }, i) => {
                  const c = chosen[ci], col = colors[c.code]
                  const h = y(s.e) - y(s.s) - 3
                  return (
                    <div key={`${ci}-${k}`} onPointerEnter={(e) => e.pointerType === "mouse" && setLit(ci)} onPointerLeave={(e) => e.pointerType === "mouse" && setLit(null)}
                      onClick={() => onPick(ci)} role="button" tabIndex={0} aria-label={`${c.name}: cambiar grupo`}
                      onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onPick(ci) } }}
                      className={cn("absolute inset-x-0.5 z-[1] animate-pop cursor-pointer overflow-hidden rounded-lg active:scale-95 py-1 pr-1 pl-2 text-left sm:inset-x-1.5 sm:py-1.5 sm:pr-2 sm:pl-3 text-neutral-900 shadow-[inset_3px_0_0_var(--c)] transition duration-300",
                        lit !== null && (lit === ci ? "z-10 scale-[1.04]" : "opacity-40 saturate-50"))}
                      style={{ "--c": col?.border, background: col?.bg, top: y(s.s) + 6 + 1, height: h, animationDelay: `${(d * 3 + i) * 35}ms`, viewTransitionName: `pv-${ci}-${k}` } as React.CSSProperties}>
                      <p className="line-clamp-3 text-[10px] leading-tight font-semibold sm:line-clamp-2 sm:text-[11px] lg:text-xs">{c.name}</p>
                      {h > 44 && <p className="num mt-0.5 text-[10px] opacity-70 max-sm:hidden">G{pick[ci].groups[0]} · {timeLabel(s.s)}</p>}
                    </div>
                  )
                })}
              </div>
            )
          })}
          {prefs.end > h0 && prefs.end < h1 && (
            <div aria-hidden className="pointer-events-none absolute right-0 left-7 z-[5] sm:left-14 border-t-2 border-dashed border-brand/70 transition-[top] duration-500" style={{ top: y(prefs.end * 60) + 6, viewTransitionName: "pv-end" }}>
              <span className="num absolute -top-2.5 right-1.5 rounded-full bg-brand px-2 py-px text-[10px] font-semibold text-white">{timeLabel(prefs.end * 60)}</span>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
