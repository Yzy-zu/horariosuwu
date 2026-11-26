# ADR 0002 · SQLite y control de concurrencia

**Estado:** aceptada

**Contexto.** "Registrar una reserva" no puede sobrepasar el cupo ni duplicarse aunque lleguen muchas solicitudes a la vez, incluso desde procesos distintos.

**Decisión.** SQLite en modo WAL con `foreign_keys=ON`. Cada escritura crítica corre en `BEGIN IMMEDIATE`. El cupo se descuenta con `UPDATE … WHERE seats_taken < capacity` (si afecta 0 filas → `SIN_CUPO`). Un índice único parcial `(advisory_id, student_id) WHERE status='ACTIVA'` y `CHECK (seats_taken BETWEEN 0 AND capacity)` son la última barrera. Los reintentos del cliente usan `Idempotency-Key`.

**Verificación.** Pruebas con 8 solicitudes simultáneas y con 4 hilos (`worker_threads`) con conexiones independientes al mismo archivo.
