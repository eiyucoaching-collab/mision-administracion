/**
 * @file src/config/final_sprint_plan.js
 * @description Plan Operativo Día a Día Rumbo a la Plaza (05/12/2026 -> 19/12/2026)
 * Diseñado sobre la auditoría real de rendimiento (Grupo E1 Servicios Administrativos - Defensa Murcia).
 */

export const FINAL_SPRINT_14_PLAN = [
  {
    day: 1,
    dateKey: '2026-12-05',
    dateLabel: 'Sáb 05 Dic',
    daysLeft: 14,
    phase: 'FASE 1 • Reseteo y Diagnóstico Real',
    phaseBadge: 'bg-sky-500/20 text-sky-300 border border-sky-500/40',
    title: 'Día 1 (05/12): Reseteo Real & Simulacro Oficial Inédito',
    ventana: 'Bloque Único (90 min)',
    objetivoPlaza: 'Medir tu nivel real tras 15 días sin tests frenando el ritmo a ≥ 42 min (42-45 s/preg) para eliminar fallos en [🟢 Segura].',
    focusTopics: [1, 2, 3, 8],
    primaryAction: { label: '🎖️ Lanzar Simulacro Inédito', call: "window.app.startNewExam('inedito')" },
    secondaryAction: { label: '🗄️ Tanda 15 SRS', call: 'window.app.startSRSSession(15)' },
    tareas: [
      { id: 'fs_05_sim', tipo: 'simulacro', meta: 1, actual: 0, desc: 'Completar 1 Simulacro Oficial Inédito (60+6) gastando ≥ 42 min (sin prisas)', actionMode: 'inedito', actionLabel: 'Simulacro Inédito' },
      { id: 'fs_05_srs', tipo: 'srs', meta: 15, actual: 0, desc: 'Limpiar 1 tanda controlada de 15 tarjetas en Caja 1 SRS (sin dejar en blanco por prisa)', actionTab: 'errores', actionLabel: 'Tanda 15 SRS' },
      { id: 'fs_05_bak', tipo: 'backup', meta: 1, actual: 0, desc: 'Exportar/sincronizar copia JSON tras el simulacro de hoy', actionTab: 'dashboard', actionLabel: 'Backup JSON' }
    ]
  },
  {
    day: 2,
    dateKey: '2026-12-06',
    dateLabel: 'Dom 06 Dic',
    daysLeft: 13,
    phase: 'FASE 1 • Cirugía Tema 2 (48,7%)',
    phaseBadge: 'bg-rose-500/20 text-rose-300 border border-rose-500/40',
    title: 'Día 2 (06/12): Cirugía Tema 2 — Gobierno y AGE (Parte I)',
    ventana: '09:30 - 11:30 | 17:00 - 17:30',
    objetivoPlaza: 'Atacar tu mayor fuga de puntos (Tema 2 al 48,7%): órganos superiores vs directivos (Art. 55 Ley 40/2015) y nombramientos A1 (Art. 63).',
    focusTopics: [2],
    primaryAction: { label: '📖 Abrir Guía Tema 2', call: "window.app.openStudyTopic(2)" },
    secondaryAction: { label: '🎯 Test Tema 2', call: "window.app.startNewExam('tema:2')" },
    tareas: [
      { id: 'fs_06_study', tipo: 'estudio', meta: 1, actual: 0, desc: 'Estudiar Guía Tema 2 completa (Ley 50/1997 + Ley 40/2015: órganos, nombramientos y rangos)', actionTab: 'estudio', actionTopicId: 2, actionLabel: 'Guía Tema 2' },
      { id: 'fs_06_t2', tipo: 'tema_test', meta: 1, actual: 0, desc: 'Superar Test íntegro de Tema 2 (34 preg.) buscando ≥ 75% de acierto', actionMode: 'tema:2', actionLabel: 'Test Tema 2' },
      { id: 'fs_06_srs', tipo: 'srs', meta: 15, actual: 0, desc: 'Limpiar segunda tanda de 15 tarjetas de Caja 1 SRS', actionTab: 'errores', actionLabel: 'Tanda 15 SRS' }
    ]
  },
  {
    day: 3,
    dateKey: '2026-12-07',
    dateLabel: 'Lun 07 Dic',
    daysLeft: 12,
    phase: 'FASE 1 • Cirugía Tema 2 (Parte II)',
    phaseBadge: 'bg-rose-500/20 text-rose-300 border border-rose-500/40',
    title: 'Día 3 (07/12): Moción, Confianza, Subdelegados y 50 Cifras BOE',
    ventana: '09:00 - 11:30',
    objetivoPlaza: 'Fijar Art. 112-113 CE, Gobierno en funciones, Actas (Art. 18) y activar el Drill de 50 Cifras BOE (actualmente en 0).',
    focusTopics: [2],
    primaryAction: { label: '🎯 Test Tema 2 (Consolidar)', call: "window.app.startNewExam('tema:2')" },
    secondaryAction: { label: '⭐ Drill 50 Cifras', call: "window.app.setTab('cifras')" },
    tareas: [
      { id: 'fs_07_t2', tipo: 'tema_test', meta: 1, actual: 0, desc: 'Repetir Test Tema 2 fijando mayorías (1/10, 5 días, absoluta vs simple) y Subdelegados', actionMode: 'tema:2', actionLabel: 'Test Tema 2' },
      { id: 'fs_07_cifras', tipo: 'cifras', meta: 1, actual: 0, desc: 'Completar Drill de 50 Cifras Sagradas BOE (meta: ≥ 85% acierto)', actionTab: 'cifras', actionLabel: '50 Cifras' },
      { id: 'fs_07_srs', tipo: 'srs', meta: 15, actual: 0, desc: 'Vaciar 15 tarjetas más de la Bóveda SRS (Caja 1 → Caja 2)', actionTab: 'errores', actionLabel: 'Tanda 15 SRS' }
    ]
  },
  {
    day: 4,
    dateKey: '2026-12-08',
    dateLabel: 'Mar 08 Dic',
    daysLeft: 11,
    phase: 'FASE 1 • Blindaje Tema 1 (70,4%)',
    phaseBadge: 'bg-indigo-500/20 text-indigo-300 border border-indigo-500/40',
    title: 'Día 4 (08/12): Constitución Española y Literalidad CE (T1 → ≥ 85%)',
    ventana: '08:30 - 10:00 | 11:30 - 13:00',
    objetivoPlaza: 'Blindar Art. 1.1, 9.3, 16.1 (orden público), 53.2 (Amparo + Art. 30.2), 103.1 (descentralización), 159 (TC 9 años) y 167 vs 168.',
    focusTopics: [1],
    primaryAction: { label: '👁️ Literalidad Cloze', call: "window.app.setTab('literalidad')" },
    secondaryAction: { label: '🎯 Test Tema 1', call: "window.app.startNewExam('tema:1')" },
    tareas: [
      { id: 'fs_08_study', tipo: 'estudio', meta: 1, actual: 0, desc: 'Repasar Guía Tema 1 (Título Preliminar, Derechos/Amparo, TC y Reforma CE)', actionTab: 'estudio', actionTopicId: 1, actionLabel: 'Guía Tema 1' },
      { id: 'fs_08_cloze', tipo: 'cloze', meta: 10, actual: 0, desc: 'Completar 10 extractos en Entrenador de Literalidad BOE', actionTab: 'literalidad', actionLabel: 'Literalidad' },
      { id: 'fs_08_t1', tipo: 'tema_test', meta: 1, actual: 0, desc: 'Superar Test de Tema 1 (30 preg.) con ≥ 85% de precisión', actionMode: 'tema:1', actionLabel: 'Test Tema 1' }
    ]
  },
  {
    day: 5,
    dateKey: '2026-12-09',
    dateLabel: 'Mié 09 Dic',
    daysLeft: 10,
    phase: 'FASE 1 • Blindaje Tema 3 (69,1%)',
    phaseBadge: 'bg-indigo-500/20 text-indigo-300 border border-indigo-500/40',
    title: 'Día 5 (09/12): Personal Laboral IV CUAGE / ET / TREBEP (T3 → ≥ 85%)',
    ventana: '08:30 - 11:30',
    objetivoPlaza: 'Asegurar causas de suspensión Art. 45 ET (IT y cargo público), negociación colectiva Art. 31 TREBEP y audiencia sindical.',
    focusTopics: [3],
    primaryAction: { label: '🎯 Test Tema 3', call: "window.app.startNewExam('tema:3')" },
    secondaryAction: { label: '🗄️ Tanda 15 SRS', call: 'window.app.startSRSSession(15)' },
    tareas: [
      { id: 'fs_09_study', tipo: 'estudio', meta: 1, actual: 0, desc: 'Repasar Guía Tema 3 (IV CUAGE, Art. 45 ET y TREBEP arts. 15 y 31)', actionTab: 'estudio', actionTopicId: 3, actionLabel: 'Guía Tema 3' },
      { id: 'fs_09_t3', tipo: 'tema_test', meta: 1, actual: 0, desc: 'Completar Test Tema 3 (35 preg.) superando el 85% sin precipitarte', actionMode: 'tema:3', actionLabel: 'Test Tema 3' },
      { id: 'fs_09_srs', tipo: 'srs', meta: 15, actual: 0, desc: 'Limpiar tanda de 15 tarjetas SRS para dejar Caja 1 bajo control', actionTab: 'errores', actionLabel: 'Tanda 15 SRS' }
    ]
  },
  {
    day: 6,
    dateKey: '2026-12-10',
    dateLabel: 'Jue 10 Dic',
    daysLeft: 9,
    phase: 'FASE 2 • Exámenes Oficiales 2025',
    phaseBadge: 'bg-sky-500/20 text-sky-300 border border-sky-500/40',
    title: 'Día 6 (10/12): Examen Oficial Íntegro Defensa (01/02/2025)',
    ventana: '08:30 - 10:00 | 11:30 - 13:30',
    objetivoPlaza: 'Superar las 59 preguntas reales de la convocatoria anterior con ≥ 46 netos en ≥ 40 minutos reales.',
    focusTopics: [1, 2, 3, 8],
    primaryAction: { label: '⚔️ Examen Defensa 2025', call: "window.app.startNewExam('oficial_defensa_2025')" },
    secondaryAction: { label: '⭐ 50 Cifras BOE', call: "window.app.setTab('cifras')" },
    tareas: [
      { id: 'fs_10_def', tipo: 'simulacro', meta: 1, actual: 0, desc: 'Ejecutar Examen Oficial Íntegro Defensa (01/02/2025) — 59 preg. en ≥ 40 min', actionMode: 'oficial_defensa_2025', actionLabel: 'Defensa 2025' },
      { id: 'fs_10_srs', tipo: 'srs', meta: 15, actual: 0, desc: 'Auditar errores del examen Defensa y repasar 15 tarjetas en Bóveda SRS', actionTab: 'errores', actionLabel: 'Tanda 15 SRS' },
      { id: 'fs_10_cifras', tipo: 'cifras', meta: 1, actual: 0, desc: '1 ronda rápida de Drill 50 Cifras BOE (meta: ≥ 90%)', actionTab: 'cifras', actionLabel: '50 Cifras' }
    ]
  },
  {
    day: 7,
    dateKey: '2026-12-11',
    dateLabel: 'Vie 11 Dic',
    daysLeft: 8,
    phase: 'FASE 2 • Cirugía Específico T8 + T6',
    phaseBadge: 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40',
    title: 'Día 7 (11/12): Correos/Correspondencia (T8: 72,7%) y Paquetería (T6)',
    ventana: '09:30 - 13:30',
    objetivoPlaza: 'Erradicar fallos crónicos #154 (confidencial abierta, x8), #183 (prioridad plazo), #300 (15 días), #304 (inf. derecha), #219 y #135.',
    focusTopics: [8, 6],
    primaryAction: { label: '🎯 Test Tema 8 (Correos)', call: "window.app.startNewExam('tema:8')" },
    secondaryAction: { label: '📦 Test Tema 6', call: "window.app.startNewExam('tema:6')" },
    tareas: [
      { id: 'fs_11_study', tipo: 'estudio', meta: 1, actual: 0, desc: 'Repasar Guía Tema 8 y Tema 6 (incidencias confidenciales, sobres y recepción)', actionTab: 'estudio', actionTopicId: 8, actionLabel: 'Guía Tema 8' },
      { id: 'fs_11_t8', tipo: 'tema_test', meta: 1, actual: 0, desc: 'Completar Test Tema 8 (37 preg.) buscando ≥ 90% acierto', actionMode: 'tema:8', actionLabel: 'Test Tema 8' },
      { id: 'fs_11_cloze', tipo: 'cloze', meta: 8, actual: 0, desc: 'Completar 8 extractos de Literalidad del Bloque Específico', actionTab: 'literalidad', actionLabel: 'Literalidad' }
    ]
  },
  {
    day: 8,
    dateKey: '2026-12-12',
    dateLabel: 'Sáb 12 Dic',
    daysLeft: 7,
    phase: 'FASE 2 • Ensayo Biológico 10:00h',
    phaseBadge: 'bg-indigo-500/20 text-indigo-300 border border-indigo-500/40',
    title: 'Día 8 (12/12): Examen Oficial Íntegro AGE (25/02/2025) a las 10:00h',
    ventana: '10:00 - 12:00 (Hora oficial examen)',
    objetivoPlaza: 'Simular exactamente a las 10:00h con el cuestionario unitario IV CUAGE. Meta: ≥ 48,00 netos y ≥ 90% en [🟢 Segura].',
    focusTopics: [1, 2, 3, 4, 6, 7, 8],
    primaryAction: { label: '🏛️ Examen AGE 25/02/2025', call: "window.app.startNewExam('oficial_age_2025')" },
    secondaryAction: { label: '🗄️ Tanda 15 SRS', call: 'window.app.startSRSSession(15)' },
    tareas: [
      { id: 'fs_12_age', tipo: 'simulacro', meta: 1, actual: 0, desc: '[10:00h] Examen Oficial Íntegro AGE (25/02/2025) — 60 preg. en ≥ 42 min', actionMode: 'oficial_age_2025', actionLabel: 'AGE 25/02/2025' },
      { id: 'fs_12_srs', tipo: 'srs', meta: 15, actual: 0, desc: 'Limpiar Bóveda SRS con los fallos del ensayo de la mañana', actionTab: 'errores', actionLabel: 'Tanda 15 SRS' },
      { id: 'fs_12_bak', tipo: 'backup', meta: 1, actual: 0, desc: 'Descargar copia JSON semanal de seguridad', actionTab: 'dashboard', actionLabel: 'Backup JSON' }
    ]
  },
  {
    day: 9,
    dateKey: '2026-12-13',
    dateLabel: 'Dom 13 Dic',
    daysLeft: 6,
    phase: 'FASE 2 • Reprografía T7 + Igualdad T4',
    phaseBadge: 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40',
    title: 'Día 9 (13/12): Reprografía/Notificaciones (T7) e Igualdad (T4)',
    ventana: '16:30 - 18:30',
    objetivoPlaza: 'Fijar #127 (Art. 42.2 Ley 39/2015), escalas DIN (71%/141%, A6 14,8x10,5), termoencuadernadora y cubrir las 11 inéditas de T4.',
    focusTopics: [7, 4],
    primaryAction: { label: '🎯 Test Tema 7 (Reprografía)', call: "window.app.startNewExam('tema:7')" },
    secondaryAction: { label: '⚖️ Test Tema 4', call: "window.app.startNewExam('tema:4')" },
    tareas: [
      { id: 'fs_13_t7', tipo: 'tema_test', meta: 1, actual: 0, desc: 'Completar Test Tema 7 (31 preg.) con ≥ 90% de precisión', actionMode: 'tema:7', actionLabel: 'Test Tema 7' },
      { id: 'fs_13_t4', tipo: 'tema_test', meta: 1, actual: 0, desc: 'Completar Test Tema 4 (Igualdad y Dependencia — 11 preguntas nuevas)', actionMode: 'tema:4', actionLabel: 'Test Tema 4' },
      { id: 'fs_13_srs', tipo: 'srs', meta: 15, actual: 0, desc: 'Tanda SRS para promover tarjetas de Caja 2 → Caja 3', actionTab: 'errores', actionLabel: 'Tanda 15 SRS' }
    ]
  },
  {
    day: 10,
    dateKey: '2026-12-14',
    dateLabel: 'Lun 14 Dic',
    daysLeft: 5,
    phase: 'FASE 2 • Bloque Común + Caza-Trampas',
    phaseBadge: 'bg-amber-500/20 text-amber-300 border border-amber-500/40',
    title: 'Día 10 (14/12): Blindaje Bloque Común (33,3%) & Caza-Trampas',
    ventana: '09:00 - 12:00',
    objetivoPlaza: 'Lograr ≥ 16/20 en Bloque Común y ≥ 18/20 en Caza-Trampas sin fallar negaciones ("NO / INCORRECTA").',
    focusTopics: [1, 2, 3, 4],
    primaryAction: { label: '⚖️ Bloque Común (20q)', call: "window.app.startNewExam('comun')" },
    secondaryAction: { label: '🎯 Caza-Trampas (20q)', call: "window.app.startNewExam('trampas')" },
    tareas: [
      { id: 'fs_14_com', tipo: 'tema_test', meta: 1, actual: 0, desc: 'Superar test de Bloque Común (20 preg.) con ≥ 80% acierto', actionMode: 'comun', actionLabel: 'Bloque Común' },
      { id: 'fs_14_tr', tipo: 'trampas', meta: 20, actual: 0, desc: 'Superar batería Caza-Trampas (20 preg.) con nota ≥ 17,00 / 20', actionMode: 'trampas', actionLabel: 'Caza-Trampas' },
      { id: 'fs_14_cifras', tipo: 'cifras', meta: 1, actual: 0, desc: 'Ronda de Drill 50 Cifras BOE al ≥ 95%', actionTab: 'cifras', actionLabel: '50 Cifras' }
    ]
  },
  {
    day: 11,
    dateKey: '2026-12-15',
    dateLabel: 'Mar 15 Dic',
    daysLeft: 4,
    phase: 'FASE 2 • Simulacro de Calibración 60+6',
    phaseBadge: 'bg-sky-500/20 text-sky-300 border border-sky-500/40',
    title: 'Día 11 (15/12): Simulacro General 60+6 (Ritmo 45-50 min y EV)',
    ventana: '08:30 - 10:00 | 11:30 - 13:00',
    objetivoPlaza: 'Consolidar la mecánica de examen: 42-45 s/preg, relectura de 3 segundos en [🟢 Segura] y 8 min reservados para R1–R6.',
    focusTopics: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
    primaryAction: { label: '🎲 Simulacro 60+6', call: "window.app.startNewExam('oficial')" },
    secondaryAction: { label: '🗄️ Tanda 15 SRS', call: 'window.app.startSRSSession(15)' },
    tareas: [
      { id: 'fs_15_sim', tipo: 'simulacro', meta: 1, actual: 0, desc: 'Simulacro General (60+6) forzando ritmo 45-50 min y precisión Segura ≥ 90%', actionMode: 'oficial', actionLabel: 'Simulacro 60+6' },
      { id: 'fs_15_srs', tipo: 'srs', meta: 15, actual: 0, desc: 'Vaciar pendientes SRS del día para llegar limpio a la Evaluación Final', actionTab: 'errores', actionLabel: 'Tanda 15 SRS' }
    ]
  },
  {
    day: 12,
    dateKey: '2026-12-16',
    dateLabel: 'Mié 16 Dic',
    daysLeft: 3,
    phase: 'FASE 3 • Prueba Final de Corte',
    phaseBadge: 'bg-amber-500/20 text-amber-300 border border-amber-500/40',
    title: 'Día 12 (16/12): 🔒 Evaluación Final Reservada (10:00h)',
    ventana: '09:45 - 11:30',
    objetivoPlaza: 'Confirmar estado de 🏆 PLAZA BLINDADA (≥ 48 netos dentro de 60 minutos con R1–R6 contestadas).',
    focusTopics: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
    primaryAction: { label: '🔒 Evaluación Final 19-D', call: "window.app.startNewExam('evaluacion_final')" },
    secondaryAction: { label: '🗄️ Tanda 15 SRS', call: 'window.app.startSRSSession(15)' },
    tareas: [
      { id: 'fs_16_fin', tipo: 'simulacro', meta: 1, actual: 0, desc: '[10:00h] Ejecutar Evaluación Final Reservada (60+6) en condiciones reales', actionMode: 'evaluacion_final', actionLabel: 'Evaluación Final' },
      { id: 'fs_16_srs', tipo: 'srs', meta: 15, actual: 0, desc: 'Revisar 100% de errores en solucionario BOE y limpiar Bóveda SRS', actionTab: 'errores', actionLabel: 'Tanda 15 SRS' }
    ]
  },
  {
    day: 13,
    dateKey: '2026-12-17',
    dateLabel: 'Jue 17 Dic',
    daysLeft: 2,
    phase: 'FASE 3 • Bóveda a Cero (Cero Desgaste)',
    phaseBadge: 'bg-rose-500/20 text-rose-300 border border-rose-500/40',
    title: 'Día 13 (17/12): Bóveda SRS a 0 y Cuaderno de Falladas',
    ventana: '08:30 - 10:00 | 11:30 - 12:30',
    objetivoPlaza: 'Prohibido hacer simulacros de 60 preguntas. Dejar Caja 1 y Caja 2 vacías y repasar exclusivamente tus falladas históricas.',
    focusTopics: [2, 8, 1, 3],
    primaryAction: { label: '🗄️ Vaciar Bóveda SRS', call: 'window.app.startSRSSession()' },
    secondaryAction: { label: '📓 Repasar Falladas', call: "window.app.startNewExam('falladas')" },
    tareas: [
      { id: 'fs_17_srs', tipo: 'srs', meta: 15, actual: 0, desc: 'Última limpieza SRS hasta dejar Caja 1 y Caja 2 en 0 pendientes', actionTab: 'errores', actionLabel: 'Bóveda SRS' },
      { id: 'fs_17_fail', tipo: 'tema_test', meta: 1, actual: 0, desc: 'Entrenar Cuaderno de Falladas leyendo despacio cada artículo', actionMode: 'falladas', actionLabel: 'Falladas' },
      { id: 'fs_17_cifras', tipo: 'cifras', meta: 1, actual: 0, desc: 'Pase ligero de mantenimiento en 50 Cifras BOE', actionTab: 'cifras', actionLabel: '50 Cifras' }
    ]
  },
  {
    day: 14,
    dateKey: '2026-12-18',
    dateLabel: 'Vie 18 Dic',
    daysLeft: 1,
    phase: 'FASE 3 • Descarga Cognitiva y Logística',
    phaseBadge: 'bg-purple-500/20 text-purple-300 border border-purple-500/40',
    title: 'Día 14 (18/12): Repaso Visual Ligero (hasta 14:00h) + Descanso Total',
    ventana: '10:00 - 14:00 (Tarde libre)',
    objetivoPlaza: 'Llegar con la mente fresca a Murcia. A las 14:00h se cierra todo estudio y se prepara documentación y descanso.',
    focusTopics: [2, 1, 7, 9],
    primaryAction: { label: '🗺️ Ver Esquemas Visuales', call: "window.app.setTab('esquemas')" },
    secondaryAction: { label: '📋 Plan / Checklist', call: "window.app.setTab('plan')" },
    tareas: [
      { id: 'fs_18_esq', tipo: 'estudio', meta: 1, actual: 0, desc: '[Mañana] Lectura visual de Esquemas (Mayorías CE, Órganos AGE, DIN 476, Secretos)', actionTab: 'esquemas', actionLabel: 'Esquemas' },
      { id: 'fs_18_log', tipo: 'admin', meta: 1, actual: 0, desc: '[Tarde] Preparar DNI, 2 bolígrafos azul/negro, reloj analógico/botella y dormir 8h', actionTab: 'plan', actionLabel: 'Checklist' }
    ]
  },
  {
    day: 15,
    dateKey: '2026-12-19',
    dateLabel: 'Sáb 19 Dic',
    daysLeft: 0,
    phase: 'DÍA D • 10:00h SEDE MURCIA',
    phaseBadge: 'bg-emerald-500 text-slate-950 font-black',
    title: 'DÍA DEL EXAMEN (19/12 • 10:00h Murcia): ¡A POR LA PLAZA!',
    ventana: '10:00 Exactas (Sede Murcia)',
    objetivoPlaza: '1.ª vuelta 35 min (seguras a 42s/preg leyendo "INCORRECTA/NO") • 2.ª vuelta 15 min (dudas 50/50 sí rentan) • Últimos 8-10 min: R1 a R6.',
    focusTopics: [],
    primaryAction: { label: '🏆 Estrategia de Mesa', call: "window.app.setTab('plan')" },
    secondaryAction: null,
    tareas: [
      { id: 'fs_19_go', tipo: 'admin', meta: 1, actual: 0, desc: 'Calma total en Murcia: leer dos veces T1/T2, contestar 50/50 descartando 2, y responder R1–R6', actionTab: 'plan', actionLabel: 'Ver Táctica' }
    ]
  }
];

export function getFinalSprintDayByDateKey(dateKey) {
  return FINAL_SPRINT_14_PLAN.find(d => d.dateKey === dateKey) || null;
}
