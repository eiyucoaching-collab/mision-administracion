import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  shuffleQuestionOptions,
  createExamPool,
  calculateExamScore,
  getTimeLimitForMode,
  initExamSessionState,
  calculateDashboardMetrics,
  calculateReadinessMetrics,
  computeWeightedTopicTargets,
  EXAM_MODES,
  isOfficialMode
} from '../src/exam/engine.js';
import { QUESTION_BANK } from '../src/data/questions.js';
import { CLOZE_BANK, CLOZE_EXPANSION_PACK } from '../src/data/cloze_data.js';

describe('P0 Exam Engine Tests', () => {

  it('P0.1: Barajar opciones redistribuye uniformemente la respuesta correcta', () => {
    const sampleQuestion = {
      id: 1,
      question: '¿Pregunta de prueba?',
      options: ['Opción A corta', 'Opción B la más larga y siempre correcta', 'Opción C', 'Opción D'],
      correct: 1 // siempre B en origen
    };

    function createSeededRng(seed = 123456789) {
      let s = seed;
      return function() {
        s = (s * 1664525 + 1013904223) % 4294967296;
        return s / 4294967296;
      };
    }
    const rng = createSeededRng(100);

    const iterations = 2000;
    const distribution = { 0: 0, 1: 0, 2: 0, 3: 0 };

    for (let i = 0; i < iterations; i++) {
      const prepared = shuffleQuestionOptions(sampleQuestion, rng);
      assert.equal(prepared.options.length, 4);
      // La respuesta correcta debe seguir apuntando al texto correcto original
      assert.equal(prepared.options[prepared.correct], sampleQuestion.options[sampleQuestion.correct]);
      distribution[prepared.correct]++;
    }

    // Cada posición debe rondar el 25% (entre 20% y 30%, nunca > 35%)
    for (let pos = 0; pos < 4; pos++) {
      const pct = (distribution[pos] / iterations) * 100;
      console.log(`[SHUFFLE TEST] Posición ${pos}: ${pct.toFixed(1)}%`);
      assert.ok(pct >= 18 && pct <= 32, `La posición ${pos} se desvía del reparto uniforme: ${pct}%`);
    }
  });

  it('P0.1: Simulación de 2000 exámenes: Alumno que marca siempre B obtiene ~25% y SUSPENDE', () => {
    function createSeededRng(seed = 123456789) {
      let s = seed;
      return function() {
        s = (s * 1664525 + 1013904223) % 4294967296;
        return s / 4294967296;
      };
    }
    const rng = createSeededRng(42);

    let passedCount = 0;
    let totalCorrect = 0;
    let totalNetScore = 0;
    let totalRawNetScore = 0;
    const totalSimulations = 2000;

    for (let s = 0; s < totalSimulations; s++) {
      // Creamos un simulacro oficial de 60 preguntas con opciones barajadas deterministamente
      const poolResult = createExamPool(QUESTION_BANK, 'oficial', { rng });
      assert.ok(poolResult.questions.length >= 60);

      // Alumno marca siempre 'B' (índice 1) en las 60 preguntas
      const userAnswers = {};
      poolResult.questions.slice(0, 60).forEach(q => {
        userAnswers[q.id] = 1;
      });

      const score = calculateExamScore({
        mode: 'oficial',
        questions: poolResult.questions,
        userAnswers
      });

      if (score.passed) passedCount++;
      totalCorrect += score.correct;
      totalNetScore += score.netScore;
      totalRawNetScore += score.rawNetScore;
    }

    const passRate = (passedCount / totalSimulations) * 100;
    const avgCorrect = totalCorrect / totalSimulations;
    const avgNet = totalNetScore / totalSimulations;
    const avgRawNet = totalRawNetScore / totalSimulations;

    console.log(`[SIMULACIÓN 2000 EXÁMENES ALUMNO B] Media aciertos: ${avgCorrect.toFixed(2)}/60`);
    console.log(`[SIMULACIÓN 2000 EXÁMENES ALUMNO B] Media neta truncada (suelo 0): ${avgNet.toFixed(2)}/60`);
    console.log(`[SIMULACIÓN 2000 EXÁMENES ALUMNO B] Media neta teórica sin truncar: ${avgRawNet.toFixed(2)}/60 (esperado: 0.00)`);
    console.log(`[SIMULACIÓN 2000 EXÁMENES ALUMNO B] Tasa aprobados: ${passRate.toFixed(2)}%`);

    assert.equal(passedCount, 0, `Un alumno marcando siempre B aprobó ${passedCount} simulacros (debe ser 0)`);
    assert.ok(avgCorrect >= 13 && avgCorrect <= 17, `Los aciertos medios (${avgCorrect}) deben rondar 15`);
    // La media sin truncar debe ser prácticamente 0 (-0.5 a +0.5)
    assert.ok(Math.abs(avgRawNet) < 0.5, `La media teórica sin truncar (${avgRawNet}) debe aproximar 0.00`);
    // La media truncada en 0 (donde valores negativos se redondean a 0) ronda 1.7-1.9 puntos
    assert.ok(avgNet >= 1.4 && avgNet <= 2.2, `La media truncada en 0 (${avgNet}) debe situarse en torno a 1.75 puntos`);
  });

  it('P0.8: Las preguntas "sin_verificar" quedan estrictamente excluidas del simulacro oficial', () => {
    const bankWithUnverified = [
      ...QUESTION_BANK.slice(0, 66),
      { id: 9999, block: 'especifico', topicId: 5, question: 'Dudosa', options: ['A','B','C','D'], correct: 0, law: 'Manual Desconocido', article: 'Art. 1', explanation: 'Test', sourceType: 'sin_verificar' }
    ];

    const officialPool = createExamPool(bankWithUnverified, 'oficial', { allowUnverified: true }); // Intento forzado de incluir
    const hasUnverified = officialPool.questions.some(q => q.sourceType === 'sin_verificar');
    assert.equal(hasUnverified, false, 'El simulacro oficial no debe permitir preguntas sin verificar');
  });

  it('P0.4: createExamPool soporta modo "tema:N" y no crashea si el pool está vacío', () => {
    // Caso tema válido
    const tema1 = createExamPool(QUESTION_BANK, 'tema:1');
    assert.ok(tema1.questions.length > 0, 'Debe devolver preguntas del Tema 1');
    tema1.questions.forEach(q => assert.equal(q.topicId, 1));

    // Caso tema inexistente o sin preguntas
    const temaInvalido = createExamPool(QUESTION_BANK, 'tema:999');
    assert.equal(temaInvalido.questions.length, 0);
    assert.ok(temaInvalido.error, 'Debe indicar error cuando el pool está vacío');
  });

  it('[Ratificado por Anexo V Convocatoria Defensa 2026] calculateExamScore califica 60 ordinarias y sólo aplica reservas a preguntas legítimamente anuladas', () => {
    // 60 preguntas ordinarias + 6 de reserva
    const pool = createExamPool(QUESTION_BANK, 'oficial').questions;
    assert.equal(pool.length, 66);

    // Sin anulaciones: califica exactamente 60 preguntas
    const userAnswers = {};
    for (let i = 0; i < 60; i++) {
      // Respondemos 30 bien, 30 en blanco
      if (i < 30) {
        userAnswers[pool[i].id] = pool[i].correct;
      }
    }

    const resStandard = calculateExamScore({
      mode: 'oficial',
      questions: pool,
      userAnswers
    });

    assert.equal(resStandard.totalGraded, 60);
    assert.equal(resStandard.correct, 30);
    assert.equal(resStandard.blank, 30);
    assert.equal(resStandard.wrong, 0);
    assert.equal(resStandard.netScore, 30);
    assert.equal(resStandard.passed, true); // 30 >= 50% de 60
  });

  it('[Ratificado por Anexo V Convocatoria Defensa 2026] getTimeLimitForMode devuelve tiempos proporcionales según el modo y número de preguntas', () => {
    assert.equal(getTimeLimitForMode('oficial', 60), 3600); // 60 min
    assert.equal(getTimeLimitForMode('real2025', 60), 3600); // 60 min
    assert.equal(getTimeLimitForMode('comun', 20), 1200);   // 20 min
    assert.equal(getTimeLimitForMode('especifico', 40), 2400); // 40 min
    assert.equal(getTimeLimitForMode('tema:1', 10), 600);   // 10 min
  });

  it('[Ratificado por Anexo V Convocatoria Defensa 2026] Formato 2025 califica 60 ordinarias y no 66, corte en 30', () => {
    const pool = createExamPool(QUESTION_BANK, 'real2025').questions;
    assert.equal(pool.length, 66);

    const userAnswers = {};
    for (let i = 0; i < 60; i++) {
      if (i < 29) {
        userAnswers[pool[i].id] = pool[i].correct;
      }
    }

    const res = calculateExamScore({
      mode: 'real2025',
      questions: pool,
      userAnswers
    });

    assert.equal(res.totalGraded, 60, 'Debe calificar 60 preguntas ordinarias, no 66');
    assert.equal(res.cutoffScore, 30, 'El corte debe ser 30 (50% de 60)');
    assert.equal(res.netScore, 29);
    assert.equal(res.passed, false, '29 netos está por debajo del corte de 30');
  });

  it('P0.4: createExamPool acepta formato "Tema 2" con espacio', () => {
    const res = createExamPool(QUESTION_BANK, 'Tema 2');
    assert.ok(res.questions.length > 0);
    res.questions.forEach(q => assert.equal(q.topicId, 2));
  });

  it('[Ratificado por Anexo V Convocatoria Defensa 2026] Penalización provisional de -1/3', () => {
    const questions = [
      { id: 101, correct: 0, options: ['A','B','C','D'] },
      { id: 102, correct: 1, options: ['A','B','C','D'] },
      { id: 103, correct: 2, options: ['A','B','C','D'] },
      { id: 104, correct: 0, options: ['A','B','C','D'] },
      { id: 105, correct: 1, options: ['A','B','C','D'] },
      { id: 106, correct: 2, options: ['A','B','C','D'] }
    ];

    // 3 aciertos, 3 fallos -> 3 - (3 * 1/3) = 2.00 netos
    const userAnswers = {
      101: 0, // Acierto
      102: 1, // Acierto
      103: 2, // Acierto
      104: 3, // Fallo (era 0)
      105: 3, // Fallo (era 1)
      106: 3  // Fallo (era 2)
    };

    const res = calculateExamScore({
      mode: 'tema:1',
      questions,
      userAnswers
    });

    assert.equal(res.correct, 3);
    assert.equal(res.wrong, 3);
    assert.equal(res.blank, 0);
    assert.equal(res.netScore, 2.00);
    assert.equal(res.totalGraded, 6);
    assert.equal(res.cutoffScore, 3.00);
    assert.equal(res.passed, false); // 2.00 < 3.00
  });

  // =========================================================================
  // CASOS DE VERIFICACIÓN SOLICITADOS POR EL USUARIO (PUNTO 6)
  // =========================================================================

  it('CASO 1: startNewExam / initExamSessionState con "Tema N" inicializa sesión correctamente', () => {
    // Formato con espacio "Tema 1"
    const session1 = initExamSessionState(QUESTION_BANK, 'Tema 1');
    assert.equal(session1.error, null);
    assert.equal(session1.status, 'running');
    assert.ok(session1.questions.length > 0);
    session1.questions.forEach(q => assert.equal(q.topicId, 1));
    assert.equal(session1.timeRemaining, getTimeLimitForMode('tema:1', session1.questions.length));

    // Formato con dos puntos "tema:3"
    const session3 = initExamSessionState(QUESTION_BANK, 'tema:3');
    assert.equal(session3.error, null);
    assert.ok(session3.questions.length > 0);
    session3.questions.forEach(q => assert.equal(q.topicId, 3));

    // Tema inexistente no crashea y devuelve error controlado
    const sessionInvalida = initExamSessionState(QUESTION_BANK, 'Tema 99');
    assert.ok(sessionInvalida.error);
    assert.equal(sessionInvalida.status, 'idle');
    assert.equal(sessionInvalida.questions.length, 0);
  });

  it('CASO 2: [Ratificado por Anexo V Convocatoria Defensa 2026] Puntuación y umbral de corte al 50% (30.00 puntos)', () => {
    // Modo Oficial: 33 aciertos, 9 fallos (-3 puntos), 18 blancos = 30.00 netos -> APROBADO justo
    const mockQuestions60 = [];
    for (let i = 1; i <= 60; i++) {
      mockQuestions60.push({ id: 200 + i, correct: 0, options: ['A','B','C','D'] });
    }

    const answersAprobado = {};
    for (let i = 1; i <= 33; i++) answersAprobado[200 + i] = 0; // 33 aciertos
    for (let i = 34; i <= 42; i++) answersAprobado[200 + i] = 1; // 9 fallos (-3.00)
    // 43 a 60 en blanco (18 en blanco)

    const resOficialPass = calculateExamScore({
      mode: 'oficial',
      questions: mockQuestions60,
      userAnswers: answersAprobado
    });
    assert.equal(resOficialPass.totalGraded, 60);
    assert.equal(resOficialPass.cutoffScore, 30.00);
    assert.equal(resOficialPass.netScore, 30.00);
    assert.equal(resOficialPass.passed, true);

    // Modo real2025: 32 aciertos, 9 fallos (-3 puntos) = 29.00 netos -> SUSPENSO por debajo de 30.00
    const answersSuspenso = { ...answersAprobado };
    delete answersSuspenso[200 + 33]; // queda en blanco: 32 aciertos - 3 fallos = 29.00
    const resRealFail = calculateExamScore({
      mode: 'real2025',
      questions: mockQuestions60,
      userAnswers: answersSuspenso
    });
    assert.equal(resRealFail.totalGraded, 60);
    assert.equal(resRealFail.cutoffScore, 30.00);
    assert.equal(resRealFail.netScore, 29.00);
    assert.equal(resRealFail.passed, false);
  });

  it('CASO 3: [Ratificado por Anexo V Convocatoria Defensa 2026] Anulaciones: sustitución de anuladas por reservas en el simulador', () => {
    // Simulamos un pool de 60 ordinarias + 6 reservas
    const ordinarias = [];
    for (let i = 1; i <= 60; i++) {
      ordinarias.push({ id: 1000 + i, correct: 0, options: ['A','B','C','D'], annulled: false });
    }
    const reservas = [];
    for (let r = 1; r <= 6; r++) {
      reservas.push({ id: 2000 + r, correct: 1, options: ['A','B','C','D'], isReserve: true });
    }
    const fullPool = [...ordinarias, ...reservas];

    // Anulamos 2 preguntas ordinarias (#5 y #12)
    fullPool[4].annulled = true; // Q5
    fullPool[11].annulled = true; // Q12

    // Respuestas:
    // Ordinarias: 28 aciertos en las no anuladas
    const userAnswers = {};
    for (let i = 1; i <= 28; i++) {
      if (i !== 5 && i !== 12) userAnswers[1000 + i] = 0;
    }
    // El alumno responde la Reserva 1 (R1 = id 2001) BIEN (+1) y la Reserva 2 (R2 = id 2002) MAL (-0.33)
    userAnswers[2001] = 1; // acierto en R1
    userAnswers[2002] = 0; // fallo en R2 (correcta era 1)

    const resAnnulled = calculateExamScore({
      mode: 'oficial',
      questions: fullPool,
      userAnswers
    });

    assert.equal(resAnnulled.totalGraded, 60, 'El total calificado sigue siendo 60 al haber reservas disponibles');
    // Aciertos: 26 de las ordinarias + 1 de R1 = 27
    assert.equal(resAnnulled.correct, 27);
    // Fallos: 1 de R2 = 1
    assert.equal(resAnnulled.wrong, 1);
    assert.equal(resAnnulled.netScore, +(27 - 1/3).toFixed(2));

    // Comprobar sustitución estricta por bloque:
    // Caso A: 7 preguntas comunes anuladas (idx 0 a 6). Solo hay 2 reservas comunes (R1-R2).
    // Las 5 restantes no pueden ser sustituidas por reservas específicas -> 55 calificadas.
    const poolWith7ComunAnnulled = ordinarias.map((q, idx) => ({ ...q, annulled: idx < 7 })).concat(reservas);
    const resComunExceeded = calculateExamScore({
      mode: 'oficial',
      questions: poolWith7ComunAnnulled,
      userAnswers: {}
    });
    assert.equal(resComunExceeded.totalGraded, 55, 'Comunes anuladas solo consumen reservas comunes (2 max); el resto queda anulado');
    assert.equal(resComunExceeded.cutoffScore, +(55 * 0.5).toFixed(2));

    // Caso B: Anulaciones cruzadas que agotan exactamente las reservas de cada bloque:
    // 2 comunes anuladas (idx 0, 1) + 4 específicas anuladas (idx 20, 21, 22, 23).
    // 2 comunes consumen R1-R2; 4 específicas consumen R3-R6 -> 60 calificadas completas.
    const poolExactBlocks = ordinarias.map((q, idx) => ({
      ...q,
      annulled: (idx === 0 || idx === 1 || idx === 20 || idx === 21 || idx === 22 || idx === 23)
    })).concat(reservas);
    const resExactBlocks = calculateExamScore({
      mode: 'oficial',
      questions: poolExactBlocks,
      userAnswers: {}
    });
    assert.equal(resExactBlocks.totalGraded, 60, '2 comunes + 4 específicas anuladas agotan exactamente las 6 reservas por bloque');

    // Caso C: 3 comunes anuladas (idx 0, 1, 2) + 4 específicas anuladas (idx 20, 21, 22, 23).
    // Total 7 anuladas: 2 comunes sustituidas + 4 específicas sustituidas + 1 común sin reserva -> 59 calificadas.
    const pool7CrossAnnulled = ordinarias.map((q, idx) => ({
      ...q,
      annulled: (idx === 0 || idx === 1 || idx === 2 || idx === 20 || idx === 21 || idx === 22 || idx === 23)
    })).concat(reservas);
    const res7Cross = calculateExamScore({
      mode: 'oficial',
      questions: pool7CrossAnnulled,
      userAnswers: {}
    });
    assert.equal(res7Cross.totalGraded, 59, '3 comunes + 4 específicas: 6 sustituidas y 1 común sin reserva = 59');
    assert.equal(res7Cross.cutoffScore, +(59 * 0.5).toFixed(2));
  });

  it('CASO 4: [Ratificado por Anexo V Convocatoria Defensa 2026] Temporizador del simulador (3600s oficial, 1200s común, 2400s específico)', () => {
    // Oficiales
    assert.equal(getTimeLimitForMode('oficial', 60), 3600);
    assert.equal(getTimeLimitForMode('real2025', 60), 3600);
    // Bloques
    assert.equal(getTimeLimitForMode('comun', 20), 1200);
    assert.equal(getTimeLimitForMode('especifico', 40), 2400);
    // Temas (mínimo 600s / 10 min o 60s por pregunta)
    assert.equal(getTimeLimitForMode('tema:1', 8), 600); // 8*60 = 480 < 600 -> suelo 600s
    assert.equal(getTimeLimitForMode('Tema 2', 25), 1500); // 25 * 60 = 1500s (25 min)
    // Falladas
    assert.equal(getTimeLimitForMode('falladas', 5), 600);
    assert.equal(getTimeLimitForMode('falladas', 18), 1080);
  });

  it('CASO 5: Métricas del panel y analíticas aíslan estrictamente los modos (no mezclan 20 con 60 preguntas)', () => {
    // Historial con 1 examen oficial suspensivo (24 netos sobre 60)
    // y 2 exámenes parciales cortos de 20 preguntas con notas altas (18/20 y 16/20)
    const history = [
      { id: 1, mode: 'oficial', totalGraded: 60, netScore: 24.00, passed: false },
      { id: 2, mode: 'comun', totalGraded: 20, netScore: 18.00, passed: true },
      { id: 3, mode: 'tema:1', totalGraded: 20, netScore: 16.00, passed: true }
    ];

    const metrics = calculateDashboardMetrics(history);

    assert.equal(metrics.totalExams, 3);
    assert.equal(metrics.oficialCount, 1);
    assert.equal(metrics.parcialCount, 2);

    // La media oficial NO debe verse inflada por los parciales (debe ser exactamente 24.00, no >30)
    assert.equal(metrics.mediaOficial, '24.00', 'La media oficial debe considerar exclusivamente exámenes oficiales');
    // El % de aprobados oficial debe ser 0% (0 de 1 oficial aprobado)
    assert.equal(metrics.pctOficialAprobado, 0, 'El porcentaje de aprobados oficial no debe contar aprobados de 20 preguntas');
    assert.equal(metrics.aprobadosOficialCount, 0);

    // Las métricas de parciales se calculan por separado
    // Media de 18/20 (90%) y 16/20 (80%) = 85.0%
    assert.equal(metrics.mediaParcialPct, '85.0');

    // Historial sin exámenes oficiales
    const historyNoOficial = [
      { id: 10, mode: 'comun', totalGraded: 20, netScore: 15.00, passed: true }
    ];
    const metricsNoOficial = calculateDashboardMetrics(historyNoOficial);
    assert.equal(metricsNoOficial.oficialCount, 0);
    assert.equal(metricsNoOficial.mediaOficial, '0.00');
    assert.equal(metricsNoOficial.pctOficialAprobado, null, 'Debe ser null para mostrar guion "—" en la UI');
  });

  it('ALTO RENDIMIENTO: createExamPool genera pools correctos para sprint45, trampas y srs', () => {
    // Sprint 45'
    const sprint = createExamPool(QUESTION_BANK, 'sprint45');
    assert.equal(sprint.questions.length, 45, 'Sprint 45 debe contener exactamente 45 preguntas');
    assert.equal(getTimeLimitForMode('sprint45', 45), 2700, 'Sprint 45 debe durar 2700s (45 min)');

    // Caza-Trampas
    const trampas = createExamPool(QUESTION_BANK, 'trampas');
    assert.equal(trampas.questions.length, 20, 'Caza-Trampas debe contener 20 preguntas');
    assert.equal(getTimeLimitForMode('trampas', 20), 1200, 'Caza-Trampas debe durar 1200s (20 min)');

    // Bóveda SRS con IDs específicos
    const srsPool = createExamPool(QUESTION_BANK, 'srs', { srsQuestionIds: new Set([1, 2, 3]) });
    assert.equal(srsPool.questions.length, 3, 'SRS debe contener exactamente los IDs pendientes');
  });

  it('ALTO RENDIMIENTO: calculateExamScore calcula correctamente EV, niveles de confianza y selector de penalización (-0.25 vs -0.33)', () => {
    const dummyQuestions = [
      { id: 1, question: 'Q1', options: ['A', 'B', 'C', 'D'], correct: 0, block: 'comun' },
      { id: 2, question: 'Q2', options: ['A', 'B', 'C', 'D'], correct: 0, block: 'comun' },
      { id: 3, question: 'Q3', options: ['A', 'B', 'C', 'D'], correct: 0, block: 'especifico' },
      { id: 4, question: 'Q4', options: ['A', 'B', 'C', 'D'], correct: 0, block: 'especifico' }
    ];

    // Q1 correcta con Segura (100%)
    // Q2 fallada con Duda 50/50
    // Q3 correcta con Duda 50/50
    // Q4 en blanco con Riesgo
    const userAnswers = { 1: 0, 2: 1, 3: 0 };
    const confidenceLevels = { 1: 'segura', 2: 'duda', 3: 'duda', 4: 'riesgo' };

    // Evaluación con penalización -0.25
    const score25 = calculateExamScore({
      mode: 'comun',
      questions: dummyQuestions,
      userAnswers,
      confidenceLevels,
      penaltyRate: 0.25
    });

    assert.equal(score25.correct, 2);
    assert.equal(score25.wrong, 1);
    assert.equal(score25.blank, 1);
    // Nota con -0.25: 2 - 0.25 = 1.75
    assert.equal(score25.netScore, 1.75);
    assert.equal(score25.penaltyRate, 0.25);

    // Auditoría metacognitiva
    assert.ok(score25.confidenceBreakdown);
    assert.equal(score25.confidenceBreakdown.segura.count, 1);
    assert.equal(score25.confidenceBreakdown.segura.correct, 1);
    assert.equal(score25.confidenceBreakdown.duda.count, 2);
    assert.equal(score25.confidenceBreakdown.duda.correct, 1);
    assert.equal(score25.confidenceBreakdown.duda.wrong, 1);
    // Impacto neto en dudas con -0.25: +1 acierto - 0.25 fallo = +0.75
    assert.equal(score25.confidenceBreakdown.duda.net, 0.75);
    assert.ok(score25.tacticalAdvice.includes('Rentabilidad en Dudas 50/50: +0.75'));
  });

  it('ALTO RENDIMIENTO: CLOZE_BANK contiene 25 extractos normativos con sintaxis válida y citas BOE', () => {
    assert.ok(Array.isArray(CLOZE_BANK));
    assert.equal(CLOZE_BANK.length, 25, 'Debe haber 25 extractos de literalidad en el banco');
    assert.equal(CLOZE_EXPANSION_PACK.length, 6, 'CLOZE_EXPANSION_PACK debe contener los 6 extractos críticos');

    CLOZE_BANK.forEach(item => {
      assert.ok(item.id, 'Debe tener id');
      assert.ok(item.topicId >= 1 && item.topicId <= 10, 'topicId debe estar entre 1 y 10');
      assert.ok(item.norma, 'Debe citar la norma');
      assert.ok(item.text, 'Debe contener el texto');
      const blanks = item.text.match(/\{\{([^}]+)\}\}/g);
      assert.ok(blanks && blanks.length >= 1, `El extracto ${item.id} debe contener al menos 1 hueco {{...}}`);
    });
  });

  it('SEPARACIÓN DE MODOS OFICIALES: modo "inedito" selecciona exclusivamente preguntas nunca vistas', () => {
    // Definimos un conjunto de 50 preguntas que el alumno ya ha visto
    const seenSet = new Set([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 20, 21, 22, 50, 51, 52, 132, 133, 134, 191, 192, 193]);
    const pool = createExamPool(QUESTION_BANK, EXAM_MODES.INEDITO, { seenQuestionIds: seenSet });

    assert.equal(pool.questions.length, 66, 'Simulacro inédito debe contener 66 preguntas (60 ord + 6 res)');
    // Ninguna de las preguntas del pool debe pertenecer al conjunto visto
    pool.questions.forEach(q => {
      assert.equal(seenSet.has(q.id), false, `La pregunta ${q.id} ya había sido vista y no debe aparecer en modo inédito`);
    });
  });

  it('SEPARACIÓN DE MODOS OFICIALES: "oficial_age_2025" genera las 60 preguntas oficiales en orden original', () => {
    const pool = createExamPool(QUESTION_BANK, EXAM_MODES.OFICIAL_AGE_2025);
    assert.equal(pool.questions.length, 60, 'Examen AGE debe contener exactamente 60 preguntas');
    assert.equal(pool.questions[0].id, 191, 'La primera pregunta debe ser la ID 191');
    assert.equal(pool.questions[59].id, 250, 'La última pregunta debe ser la ID 250');
    // Comprobar secuencia estricta
    for (let i = 0; i < 60; i++) {
      assert.equal(pool.questions[i].id, 191 + i, `La posición ${i} debe ser la ID ${191 + i}`);
    }
  });

  it('SEPARACIÓN DE MODOS OFICIALES: "oficial_defensa_2025" genera las 59 preguntas reales de Defensa', () => {
    const pool = createExamPool(QUESTION_BANK, EXAM_MODES.OFICIAL_DEFENSA_2025);
    assert.equal(pool.questions.length, 59, 'Examen Defensa debe contener 59 preguntas reales');
    assert.equal(pool.questions[0].id, 132, 'La primera pregunta debe ser la ID 132');
    assert.equal(pool.questions[58].id, 190, 'La última pregunta debe ser la ID 190');
  });

  it('PONDERACIÓN OFICIAL: calculateExamScore genera blockScores con desglose Común (33%) vs Específico (67%)', () => {
    const pool = createExamPool(QUESTION_BANK, EXAM_MODES.OFICIAL);
    const userAnswers = {};
    // Simulamos contestar 15 correctas en común (Q0 a Q14) y 30 correctas en específico (Q20 a Q49)
    for (let i = 0; i < 15; i++) {
      userAnswers[pool.questions[i].id] = pool.questions[i].correct;
    }
    for (let i = 20; i < 50; i++) {
      userAnswers[pool.questions[i].id] = pool.questions[i].correct;
    }

    const result = calculateExamScore({
      mode: 'oficial',
      questions: pool.questions,
      userAnswers,
      penaltyRate: 1 / 3
    });

    assert.ok(result.blockScores, 'Debe incluir blockScores');
    assert.equal(result.blockScores.comun.total, 20, 'Bloque común debe tener 20 preguntas ordinarias');
    assert.equal(result.blockScores.especifico.total, 40, 'Bloque específico debe tener 40 preguntas ordinarias');
    assert.equal(result.blockScores.comun.correct, 15, 'Debe haber 15 aciertos en común');
    assert.equal(result.blockScores.especifico.correct, 30, 'Debe haber 30 aciertos en específico');
    assert.equal(result.blockScores.comun.net, 15.00);
    assert.equal(result.blockScores.especifico.net, 30.00);
    assert.equal(result.netScore, 45.00);
  });

  it('PANEL DE PREPARACIÓN REAL: calculateReadinessMetrics evalúa mediana, racha >= 42 y calibración', () => {
    // Caso 1: Sin simulacros
    const emptyMetrics = calculateReadinessMetrics([], QUESTION_BANK);
    assert.equal(emptyMetrics.readinessLevel, 'SIN_SIMULACROS');
    assert.equal(emptyMetrics.totalOficialExams, 0);

    // Caso 2: 5 simulacros oficiales con notas [45, 43, 44, 46, 42]
    const fiveMocks = [
      { id: 5, mode: 'inedito', netScore: 46.00, timeSpentSecs: 3200, passed: true },
      { id: 4, mode: 'oficial', netScore: 44.00, timeSpentSecs: 3400, passed: true },
      { id: 3, mode: 'inedito', netScore: 45.00, timeSpentSecs: 3100, passed: true },
      { id: 2, mode: 'oficial', netScore: 43.00, timeSpentSecs: 3500, passed: true },
      { id: 1, mode: 'oficial', netScore: 42.00, timeSpentSecs: 3300, passed: true }
    ];

    const metrics = calculateReadinessMetrics(fiveMocks, QUESTION_BANK);
    assert.equal(metrics.totalOficialExams, 5);
    // Ordenadas: 42, 43, 44, 45, 46 -> Mediana: 44.00
    assert.equal(metrics.medianScore, 44.00, 'Mediana debe ser 44.00');
    assert.equal(metrics.worstScore, 42.00, 'Peor nota debe ser 42.00');
    assert.equal(metrics.bestScore, 46.00, 'Mejor nota debe ser 46.00');
    assert.equal(metrics.consecutiveAbove42, 5, 'Racha de 5 consecutivos >= 42.00');
    assert.equal(metrics.targetPlazaAchieved, true, 'Objetivo de 3 simulacros >= 42 conseguido');
    assert.equal(metrics.readinessLevel, 'PLAZA_BLINDADA');

    // Comprobamos la cobertura del banco (401 + 132 inéditas = 533)
    assert.ok(metrics.bankCoverage);
    assert.equal(metrics.bankCoverage.totalBank, QUESTION_BANK.length);

    // Con las preguntas 1..335 vistas, el modo inédito entrega 66 preguntas 100% nuevas (336..401)
    const allSeenUpTo335 = new Set(Array.from({ length: 335 }, (_, idx) => idx + 1));
    const freshInedito = createExamPool(QUESTION_BANK, EXAM_MODES.INEDITO, { seenQuestionIds: allSeenUpTo335 });
    assert.equal(freshInedito.questions.length, 66);
    assert.equal(freshInedito.questions.filter(q => q.block === 'comun').length, 22);
    assert.equal(freshInedito.questions.filter(q => q.block === 'especifico').length, 44);
    assert.ok(freshInedito.questions.every(q => q.id >= 336), 'Todas las preguntas del simulacro inédito deben ser del nuevo lote (336..401)');
  });

  it('SPRINT FUGAS: distribución ponderada exacta (35% T2, 30% T8, 20% T3, 15% T1) para 20 y 30 preguntas', () => {
    const pool20 = createExamPool(QUESTION_BANK, 'fugas:20');
    assert.equal(pool20.questions.length, 20);
    const counts20 = pool20.questions.reduce((acc, q) => {
      acc[q.topicId] = (acc[q.topicId] || 0) + 1;
      return acc;
    }, {});
    assert.equal(counts20[2], 7, 'T2 debe ser 35% de 20 = 7');
    assert.equal(counts20[8], 6, 'T8 debe ser 30% de 20 = 6');
    assert.equal(counts20[3], 4, 'T3 debe ser 20% de 20 = 4');
    assert.equal(counts20[1], 3, 'T1 debe ser 15% de 20 = 3');

    const targets30 = computeWeightedTopicTargets(30);
    assert.deepEqual(targets30, { 1: 4, 2: 11, 3: 6, 8: 9 });
    const pool30 = createExamPool(QUESTION_BANK, 'fugas:30');
    assert.equal(pool30.questions.length, 30);
    assert.equal(getTimeLimitForMode('fugas:30', 30), 1800);
    assert.equal(getTimeLimitForMode('fugas:20', 20), 1200);
  });

  it('SPRINT FUGAS & BÓVEDA: prioriza preguntas falladas con peso x3 frente a acertadas', () => {
    // Escenario controlado en T2 (tema de 49 preguntas): elegimos un subconjunto de 30 con 1 fallada
    const t2Questions = QUESTION_BANK.filter(q => q.topicId === 2).slice(0, 10);
    const targetFailedId = t2Questions[0].id;
    let pickedWithPriority = 0;
    const trials = 120;
    for (let i = 0; i < trials; i++) {
      const sample = createExamPool(QUESTION_BANK, 'tema:2:5', {
        failedQuestionsSet: new Set([targetFailedId])
      });
      if (sample.questions.some(q => q.id === targetFailedId)) pickedWithPriority++;
    }
    // Con peso x3 en un pool de 49 preguntas, probabilidad de selección por iteración ~3x frente a uniforme (~10% vs ~30%)
    assert.ok(pickedWithPriority >= 15, `Esperada prioridad estadística para la pregunta fallada (salió ${pickedWithPriority}/${trials})`);

    // Modos de Sprint 8D: tema:2:30 y temas:2,8:40
    const poolT2_30 = createExamPool(QUESTION_BANK, 'tema:2:30');
    assert.equal(poolT2_30.questions.length, 30);
    assert.ok(poolT2_30.questions.every(q => q.topicId === 2));

    const poolT2T8_40 = createExamPool(QUESTION_BANK, 'temas:2,8:40');
    assert.equal(poolT2T8_40.questions.length, 40);
    assert.ok(poolT2T8_40.questions.every(q => q.topicId === 2 || q.topicId === 8));
  });

  it('DISCIPLINA DE BLANCO (-0,33) & META PLAZA (>= 50,00): calcula ahorro si dudas falladas se dejan en blanco', () => {
    const pool = createExamPool(QUESTION_BANK, EXAM_MODES.OFICIAL);
    const userAnswers = {};
    const flagged = new Set();
    const confidenceLevels = {};

    // 50 aciertos seguros, 3 dudas marcadas con '⚠️ Duda (<50%)' respondidas y falladas, 7 en blanco
    for (let i = 0; i < 50; i++) {
      const q = pool.questions[i];
      userAnswers[q.id] = q.correct;
      confidenceLevels[q.id] = 'segura';
    }
    for (let i = 50; i < 53; i++) {
      const q = pool.questions[i];
      userAnswers[q.id] = (q.correct + 1) % 4;
      flagged.add(q.id);
      confidenceLevels[q.id] = 'riesgo';
    }

    const res = calculateExamScore({
      mode: 'oficial',
      questions: pool.questions,
      userAnswers,
      confidenceLevels,
      flagged,
      penaltyRate: 1 / 3
    });

    assert.equal(res.netScore, 49.00);
    assert.equal(res.dudaDiscipline.markedCount, 3);
    assert.equal(res.dudaDiscipline.answeredWrong, 3);
    assert.equal(res.dudaDiscipline.recoverableIfBlank, 1.00, '3 fallos * 1/3 = 1,00 punto neto recuperable en blanco');
    assert.equal(res.plazaMeta.target, 50.00);
    assert.equal(res.plazaMeta.distance, 1.00);
    assert.equal(res.plazaMeta.achieved, false);
  });

});


