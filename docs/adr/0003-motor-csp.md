# ADR 0003 · Motor de asignación como problema de satisfacción de restricciones

**Estado:** aceptada

**Decisión.** Búsqueda con retroceso: variable = sesión (1–3 h) por colocar; dominio = (día, hora, profesor, aula). Heurísticas: MRV, verificación hacia adelante, orden de valores por costo de reglas suaves. Si no cabe, deepening iterativo sobre el número de bloques movidos (0…3) con expulsión y recolocación. Varias pasadas con semilla fija producen variantes A/B/C reproducibles.

**Reglas duras (nunca se violan):** D1 profesor, D2 aula, D3 grupo, D4 alumno, D5 disponibilidad/tipo/capacidad/ventana, D6 horas semanales exactas. **Suaves:** huecos, turno, rachas largas, mismo día, balance.

**Seguridad.** Todo resultado se verifica con `validateSchedule`, un validador escrito aparte del buscador; el servidor lo vuelve a ejecutar antes de guardar y usa versión optimista del horario.

**Límites.** Presupuesto de nodos y tiempo; si se agota, responde `SIN_SOLUCION` con diagnóstico en lenguaje claro en vez de una respuesta inventada.
