// Prueba rápida del lector y el optimizador: node --experimental-strip-types lib/schedule-planner.check.ts
import assert from "node:assert/strict"
// @ts-expect-error -- Node ejecuta el .ts directamente (sin compilar)
import { parseSchedule, solve, DEFAULT_PREFS, parseRanges } from "./schedule-planner.ts"

const cell = (t: string, x: number, y: number) => ({ t, x0: x, x1: x + t.length * 4.5, y, h: 9 })
const page = (rows: [string, number][][]) => rows.flatMap((r, i) => r.map(([t, x]) => cell(t, x, 700 - i * 14)))

// Cuadrícula (una columna por día), código partido en dos renglones y grupo virtual
const grid = parseSchedule([page([
  [["CODIGO", 60], ["GPR", 130], ["M", 155], ["NOMBRE ASIGNATURA", 260], ["LUNES", 420], ["MARTES", 470], ["MIERC.", 520], ["JUEVES", 570], ["VIERNES", 620]],
  [["CM0050798", 40], ["61", 130], ["P", 155], ["DISEÑO DE SOFTWARE", 180], ["06-08", 420], ["06-08", 520]],
  [["7", 60]],
  [["62", 130], ["P", 155], ["06-08", 470], ["06-08", 570]],
  [["LN0060376", 40], ["1", 130], ["V", 155], ["LIBRE ELECCIÓN:ÉTICA", 180]],
])])
assert.deepEqual(grid.map((c) => [c.code, c.name]), [["CM00507987", "Diseño de Software"], ["LN0060376", "Libre Elección: Ética"]])
assert.deepEqual(grid[0].groups.map((g) => [g.g, g.ses.map((s) => [s.d, s.s, s.e])]), [["61", [[0, 360, 480], [2, 360, 480]]], ["62", [[1, 360, 480], [3, 360, 480]]]])
assert.equal(grid[1].groups[0].virtual, true)

// Lista con encabezado, sesiones en varias filas, salón y 12 h
const list = parseSchedule([page([
  [["Código", 50], ["Asignatura", 150], ["Grupo", 300], ["Día", 360], ["Hora", 420], ["Salón", 520]],
  [["MAT101", 50], ["Cálculo Diferencial", 150], ["01", 300], ["Lunes", 360], ["7:00 - 8:50", 420], ["A-201", 520]],
  [["Miércoles", 360], ["7:00 - 8:50", 420], ["A-201", 520]],
  [["MAT101", 50], ["Cálculo Diferencial", 150], ["02", 300], ["Martes", 360], ["9:00 - 10:50", 420], ["B-105", 520]],
  [["FIS102", 50], ["Física Mecánica", 150], ["01", 300], ["Lunes", 360], ["7:00 - 8:50", 420], ["Lab 3", 520]],
])])
assert.deepEqual(list[0].groups.map((g) => [g.g, g.ses.map((s) => [s.d, s.s, s.e, s.room])]), [["01", [[0, 420, 530, "A-201"], [2, 420, 530, "A-201"]]], ["02", [[1, 540, 650, "B-105"]]]])

// Todo en línea, sin encabezado
const inline = parseSchedule([[cell("IS-301", 40, 500), cell("Bases de Datos", 100, 500), cell("Grupo 2", 220, 500), cell("LU 08:00-10:00 MI 08:00-10:00", 300, 500)]])
assert.deepEqual([inline[0].name, inline[0].groups[0].g, inline[0].groups[0].ses.length], ["Bases de Datos", "2", 2])

assert.deepEqual(parseRanges("0700-0850"), [[420, 530]])
assert.deepEqual(parseRanges("2-4 pm"), [[840, 960]])
assert.deepEqual(parseRanges("22/06/2026"), [])

// Optimizador: Física solo cabe el lunes 7-9 → Cálculo debe tomar el grupo 02
const r = solve(list, DEFAULT_PREFS, {})
assert.deepEqual(r.list.map((p) => p.pick[0].groups[0]), ["02"])
assert.equal(solve(list, DEFAULT_PREFS, { MAT101: "0.420.530,2.420.530" }).list.length, 0)
console.log("OK")
