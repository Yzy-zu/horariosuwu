# ADR 0001 · Monolito modular con motor de horarios puro

**Estado:** aceptada

**Contexto.** Equipo de 5 estudiantes, 4 semanas, demo reproducible con un solo comando. El motor de asignación debe poder probarse a fondo y reutilizarse.

**Decisión.** Monorepo con workspaces: `engine` (puro, sin I/O), `shared` (contratos zod), `api`, `web`. Dependencias solo hacia adentro: `api → engine/shared`, `web → engine` (solo constantes/tipos).

**Consecuencias.** (+) Pruebas del motor sin base de datos ni red. (+) Un único proceso que sirve API y web. (−) Escalar horizontalmente exigiría cambiar SQLite por un servidor de BD; el acceso está aislado en servicios, así que el cambio es local.
