# Horarios UwU · Agenda de asesorías entre estudiantes (ODS 4) + motor de asignación UTM

Proyecto de equipo (7B TI, UTM). **ODS 4 · Educación de calidad**: que los estudiantes puedan publicar horarios de asesoría, consultarlos y reservar un lugar. Incluye un **motor de asignación de horarios** que acomoda grupos nuevos sin cruces, aun con muchos horarios al mismo tiempo.

## Funciones (alcance del producto)

| # | Función | Qué hace |
|---|---------|----------|
| F1 | **Publicar horarios** | Un asesor publica fecha, hora, duración, cupo y modalidad. No puede traslaparse consigo mismo. |
| F2 | **Consultar asesorías** | Filtros (materia, texto, fechas, modalidad, con lugar) y paginación. |
| F3 | **Registrar una reserva** | Atómica: respeta el cupo, evita duplicados y cruces de horario del alumno, y es idempotente. |
| + | **Motor de asignación UTM** | Propone cómo acomodar un grupo nuevo, mueve el mínimo de bloques si es necesario, calcula el impacto en horarios individuales y valida a cada alumno (regla D4). |

> Nota de alcance: la guía del curso pide máximo 3 funciones. El motor UTM es un módulo aislado (`packages/engine`) que requiere visto bueno del docente.

## Ejecutar (reproducible)

Requisitos: Node.js ≥ 20.

```bash
npm install
npm run build      # compila la interfaz web
npm start          # http://localhost:3000  (crea y siembra la BD en data/horarios.db)
```

La primera vez se cargan datos ficticios: 8 asesorías, 10 reservas, 12 grupos UTM, 24 profesores, 14 aulas y 60 alumnos. `npm run seed` reinicia la BD.
Los datos son persistentes (SQLite, archivo `data/horarios.db`).

Desarrollo: `npm run dev` (API en :3000) y en otra terminal `npm run dev -w @horarios/web` (web en :5173 con proxy).

## Usuarios de demostración

No hay contraseñas ni datos reales. Se elige un usuario ficticio en la barra superior (cabecera `x-user-id` en la API):
`A0001…A0008` (estudiantes), `asesor-ana`, `asesor-luis`, `asesor-marta` (asesores), `coord-1` (coordinación, usa el motor).

## Pruebas

```bash
npm test           # motor + API (incluye concurrencia con varios hilos y conexiones)
npm run typecheck
```

## Arquitectura

```
packages/engine   Motor puro (sin I/O): reglas, búsqueda con retroceso, impacto, validador independiente
packages/shared   Esquemas zod compartidos (contrato de la API)
apps/api          Fastify + SQLite (better-sqlite3): servicios, transacciones, errores RFC 7807
apps/web          React + Vite (servida por la API en producción)
docs/adr          Decisiones de arquitectura
```

Principios: monolito modular con puertos y adaptadores; el motor no conoce HTTP ni SQL; el servidor **no confía en el cliente** (revalida y verifica cada propuesta con un validador independiente); escrituras atómicas con `BEGIN IMMEDIATE`, `UPDATE` condicional de cupo, índices únicos parciales, llaves de idempotencia y versión optimista del horario.

## API (resumen)

| Método y ruta | Rol | Descripción |
|---|---|---|
| `POST /api/asesorias` | asesor | F1 · publicar |
| `GET /api/asesorias` | público | F2 · consultar (filtros `q, subject, from, to, modality, onlyAvailable, page, pageSize`) |
| `POST /api/asesorias/:id/reservas` | estudiante | F3 · reservar (`Idempotency-Key` opcional) |
| `DELETE /api/reservas/:id` | estudiante | cancelar reserva |
| `GET /api/utm/resumen · /catalogo · /horario · /reglas` | público | consulta del horario UTM |
| `POST /api/utm/propuestas` | coordinación | propuestas A/B/C |
| `POST /api/utm/propuestas/impacto` | coordinación | impacto en alumnos |
| `POST /api/utm/propuestas/aplicar` | coordinación | aplica con `expectedVersion` (409 si cambió) |
| `POST /api/utm/seleccion/validar` · `PUT /api/utm/alumnos/:id/inscripcion` | alumno | choques y sugerencias |

Errores en formato `application/problem+json` con un `code` estable (`SIN_CUPO`, `RESERVA_DUPLICADA`, `CRUCE_DE_HORARIO`, `VERSION_DESACTUALIZADA`, …).

## Flujo de trabajo del equipo

Scrum adaptado al curso: ramas `feature/HU-xx-descripcion`, Pull Request con revisión de otro integrante (Definición de Hecho), CI obligatorio en verde. Ver `docs/` y el tablero de ClickUp.

## Uso de IA

Se usó Claude como apoyo para diseño, código y documentación. Todo el contenido fue revisado por el equipo; el registro de uso de IA va en el anexo del dossier.
