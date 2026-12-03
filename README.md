# Mi semestre

Planificador universitario para organizar materias, clases, notas, exámenes y faltas en un solo lugar. La app se adapta a móvil y escritorio, y guarda los datos académicos de cada cuenta en una base de datos PostgreSQL.

## Funcionalidades

- **Hoy:** consulta qué clase está en curso, cuál sigue, el resto del horario del día, los eventos de agenda y avisos sobre notas o faltas.
- **Enfoque:** temporizador de estudio por materia con pausa, descansos y registro del tiempo. Incluye objetivo diario, racha y resúmenes de los últimos siete días.
- **Horario:** crea y edita clases, materias y profesores; consulta la semana y exporta el horario a PDF o a un calendario compatible con Google, Apple y Outlook.
- **Armar horario desde PDF:** importa la oferta de horarios de la universidad, selecciona materias y grupos y compara combinaciones sin cruces según preferencias como evitar huecos, salir temprano, no madrugar o tener días libres. El PDF se procesa en el dispositivo y debe contener texto seleccionable; no se pueden leer horarios en imágenes escaneadas.
- **Profesores y asesorías:** guarda información de contacto, asocia profesores con materias y registra sus horarios de asesoría.
- **Notas:** registra evaluaciones y sus porcentajes, revisa el acumulado y el promedio (ponderado por créditos cuando están configurados), y calcula qué notas necesitas para alcanzar una meta.
- **Agenda:** administra exámenes, tareas, entregas, presentaciones y otros eventos; usa vistas de lista o calendario, filtros por materia y categoría, categorías personalizadas, recordatorios visuales de fechas próximas y exportación `.ics`.
- **Faltas:** lleva el conteo por materia y configura límites calculados a partir de las horas de clase, límites manuales o solo conteo. Las reglas pueden expresarse en clases u horas y ajustarse por materia.
- **Semestres:** crea, cambia, renombra y archiva semestres. Cada uno conserva por separado materias, horario, notas, agenda, faltas y profesores.
- **Ajustes:** elige tema claro/oscuro/sistema, formato de hora, inicio de semana, tamaño del horario, animaciones, pestaña inicial y comportamiento de eventos vencidos.
- **Instalable y adaptable:** interfaz para móvil y escritorio, instalación como aplicación web progresiva (PWA) y soporte para volver a sincronizar cambios pendientes cuando regresa la conexión.
- **Cuenta:** inicia sesión con correo y contraseña o con Google. Los ajustes de interfaz se guardan en el dispositivo; los datos académicos se asocian a la cuenta.

## Tecnologías

- Next.js 16 y React 19
- TypeScript y Tailwind CSS 4
- PostgreSQL con Drizzle ORM
- Better Auth para autenticación

## Requisitos

- Node.js compatible con Next.js 16
- npm
- Una base de datos PostgreSQL

## Configuración local

1. Instala las dependencias:

   ```bash
   npm install
   ```

2. Crea un archivo `.env.local` en la raíz y configura las variables:

   ```env
   DATABASE_URL=postgresql://usuario:contraseña@localhost:5432/mi_semestre
   BETTER_AUTH_URL=http://localhost:3001
   GOOGLE_CLIENT_ID=
   GOOGLE_CLIENT_SECRET=
   ```

   `DATABASE_URL` debe apuntar a una base PostgreSQL disponible. `BETTER_AUTH_URL` define el origen de la app para autenticación; en despliegues, configúralo con la URL pública. `GOOGLE_CLIENT_ID` y `GOOGLE_CLIENT_SECRET` son necesarios para habilitar el inicio de sesión con Google; el acceso por correo y contraseña no depende de ellos.

3. Sincroniza el esquema de la base de datos:

   ```bash
   npx drizzle-kit push
   ```

4. Inicia el servidor de desarrollo:

   ```bash
   npm run dev
   ```

5. Abre [http://localhost:3001](http://localhost:3001).

## Comandos

| Comando | Descripción |
| --- | --- |
| `npm run dev` | Inicia Next.js en el puerto 3001. |
| `npm run build` | Genera la compilación de producción. |
| `npm run start` | Sirve la compilación de producción. |
| `npm run lint` | Ejecuta ESLint. |

## Estructura del proyecto

| Ruta | Contenido |
| --- | --- |
| `app/` | Rutas de Next.js, autenticación, acciones del servidor y manifiesto PWA. |
| `components/` | Vistas del planificador: Hoy, Enfoque, Horario, Notas, Agenda, Faltas, profesores y ajustes. |
| `lib/` | Lógica de datos, persistencia, autenticación, cálculos, exportación de calendarios y armado de horarios. |
| `lib/db/schema.ts` | Esquema PostgreSQL de usuarios, sesiones y datos del planificador. |
| `public/` | Iconos, service worker y documentos legales. |

