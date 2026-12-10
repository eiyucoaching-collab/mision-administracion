/**
 * MISIÓN ADMINISTRACIÓN (OPO-DEFENSA E1)
 * Arquitectura SPA Frontend Senior - Modo Offline-First
 * E1 Servicios Administrativos (Personal Laboral Fijo Defensa / IV CUAGE)
 * - Simulador Oficial Resolución 430/38310/2026 (Anexo V Convocatoria 2026)
 * - Simulación Oficial 60 + 6 Reservas con sustitución por bloque
 * - Copia de Seguridad: Exportar / Importar Progreso en JSON (LocalStorage)
 * - Plan de Estudio Táctico con Regla 33,3% Común / 66,7% Específico
 */

import { SYLLABUS } from './data/syllabus.js';
import { CIFRAS_SAGRADAS, TRAMPAS_EXAMEN } from './data/cifras_y_trampas.js';
import { FLASHCARDS } from './data/flashcards.js';
import { QUESTION_BANK } from './data/questions.js';
import { PODCAST_TRACKS } from './data/podcasts.js';
import { ESQUEMAS } from './data/esquemas.js';
import { CLOZE_BANK } from './data/cloze_data.js';
import {
  shuffleArray,
  shuffleQuestionOptions,
  createExamPool,
  calculateExamScore,
  getTimeLimitForMode,
  calculateDashboardMetrics,
  calculateReadinessMetrics,
  initExamSessionState,
  normalizeQuestion,
  isOfficialMode,
  EXAM_MODES
} from './exam/engine.js';
import { OFFICIAL_EXAM_CONFIG, EXAM_MODES_CONFIG } from './config/exam_config.js';
import { FINAL_SPRINT_14_PLAN, SPRINT_FINAL_8D_PLAN, AGA_LOGISTICS_CHECKLIST, EXAM_DATETIME_ISO, getFinalSprintDayByDateKey } from './config/final_sprint_plan.js';
import {
  STORAGE_KEYS,
  CURRENT_STORAGE_VERSION,
  migrateStorage,
  getMadridDateKey,
  getYesterdayMadridDateKey,
  sanitizeSRSVault
} from './storage/migration.js';
import { DailyMissionsManager, STORAGE_KEY_MISSIONS } from './modules/missions_engine.js';
import { IVAN_PROFILE } from './data/user_profile.js';

// Fallback blindado en el ámbito de app.js por si se carga sin bundler o falla la ruta
export const safeMigrateStorage = (typeof migrateStorage === 'function')
  ? migrateStorage
  : function migrateStorageFallback(storage) {
      if (!storage) return { migrated: false };
      try {
        if (typeof window !== 'undefined' && typeof window.migrateStorage === 'function') {
          return window.migrateStorage(storage);
        }
      } catch (e) {}
      return { migrated: false };
    };

if (typeof window !== 'undefined' && typeof migrateStorage === 'function') {
  window.migrateStorage = migrateStorage;
}

export function escapeHtml(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

class OpoDefensaApp {
  escapeHtml(str) {
    return escapeHtml(str);
  }

  getSeenQuestionIds() {
    const seen = new Set();
    (this.examHistory || []).forEach(h => {
      if (Array.isArray(h.reviewList)) {
        h.reviewList.forEach(r => {
          const qId = r.id || r.question?.id;
          if (qId) seen.add(Number(qId));
        });
      }
    });
    Object.keys(this.srsVault || {}).forEach(id => seen.add(Number(id)));
    if (this.failedQuestions) {
      this.failedQuestions.forEach(id => seen.add(Number(id)));
    }
    return seen;
  }

  constructor() {
    this.syllabus = SYLLABUS;
    this.cifras = CIFRAS_SAGRADAS;
    this.trampas = TRAMPAS_EXAMEN;
    this.flashcards = FLASHCARDS;
    this.questionBank = QUESTION_BANK;
    this.podcasts = PODCAST_TRACKS;
    this.esquemas = ESQUEMAS;
    this.clozeBank = CLOZE_BANK;
    this.selectedEsquemaId = this.esquemas[0]?.id || 'age';

    // Estado del Entrenador de Literalidad (Cloze Deletion)
    this.clozeState = {
      selectedTopicId: 'all',
      revealed: new Set(),
      showAll: false
    };

    // Estado de Bóveda de Fallos (Leitner SRS 4 Cajas)
    this.srsVault = {};
    this.customQuestions = [];
    this.gistConfig = { token: '', gistId: '', lastSync: null };
    this.settings = { penaltyRate: 0.3333333333333333 };
    this.allQuestions = [...this.questionBank];

    // Estado del Reproductor de Audio y Podcast (Dual Engine: HTML5 Audio + Web Speech)
    this.podcastState = {
      currentTrackId: 1,
      isPlaying: false,
      playbackRate: 1.0,
      currentTime: 0,
      duration: 0,
      engine: 'mp3', // 'mp3' | 'speech'
      voiceType: 'alvaro', // 'alvaro' (Álvaro Neural) | 'elvira' (Elvira Neural)
      transcriptCollapsed: false
    };
    this.audioElement = new Audio();
    this.speechUtterance = null;
    this.setupAudioListeners();

    // Estado de Navegación
    this.activeTab = 'dashboard';

    // Estado del Módulo de Estudio
    this.selectedTopicId = 1;
    this.studySubTab = 'temas'; // 'temas' | 'cifras' | 'trampas' | 'plan'
    this.studySearchQuery = '';

    // Estado del Simulador Oficial
    this.examState = {
      mode: 'oficial', // 'oficial' | 'comun' | 'especifico' | 'falladas' | 'real2025'
      status: 'idle', // 'idle' | 'running' | 'finished'
      questions: [],
      currentIndex: 0,
      userAnswers: {}, // { qId: optionIndex }
      crossedOptions: {}, // { qId: [optIdx, ...] } Descarte táctico (-0,33)
      flagged: new Set(), // Set of qIds marcadas con duda
      timeRemaining: 3600, // 60 minutos = 3600 segundos
      timerInterval: null,
      filterReview: 'all', // 'all' | 'wrong' | 'correct' | 'blank'
      results: null,
      applyAnnulments: false // Anulaciones sujetas a plantilla oficial definitiva
    };

    // Estado de Flashcards (Sistema Leitner con Re-inserción Automática)
    this.flashcardState = {
      category: 'all',
      statusFilter: 'all', // 'all' | 'fallada' | 'duda' | 'por_dominar' | 'facil'
      sessionDeck: [],
      currentIndex: 0,
      isFlipped: false,
      reviewedCount: 0,
      reinsertedCount: 0
    };

    // Estado del Drill Ráfaga de Cifras Sagradas (2 Minutos)
    this.cifrasDrillState = {
      status: 'idle', // 'idle' | 'running' | 'finished'
      timeRemaining: 120, // 2 minutos contrarreloj
      timerInterval: null,
      questions: [],
      currentIndex: 0,
      score: { correct: 0, wrong: 0, streak: 0, maxStreak: 0 },
      failedList: [],
      feedback: null
    };

    // Almacenamiento Local (Offline-First)
    this.streak = 0;
    this.lastActiveDate = null;
    this.dailyActivity = {};
    this.topicStats = null;
    this.loadPersistence();

    // Listener para guardar examen en curso si el usuario minimiza o navega fuera
    if (typeof window !== 'undefined') {
      window.addEventListener('pagehide', () => this.saveActiveExam());
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden') {
          this.saveActiveExam();
        }
      });
    }

    // Motor de Misiones Diarias, Persistencia Reactiva y Notificaciones PWA
    this.missionsManager = new DailyMissionsManager((state) => {
      if (this.gistConfig && this.gistConfig.token) {
        this.syncToGist().catch(() => {});
      }
    });

    if (typeof window !== 'undefined') {
      window.addEventListener('opo:missions-updated', () => {
        if (this.activeTab === 'dashboard') {
          const card = document.getElementById('daily-missions-card');
          if (card) {
            const tempDiv = document.createElement('div');
            tempDiv.innerHTML = this.renderDailyMissionCard();
            if (tempDiv.firstElementChild) {
              card.replaceWith(tempDiv.firstElementChild);
            }
          }
        }
      });
    }

    // Inicializar la baraja de flashcards
    this.initFlashcardSession();

    // Inicializar la aplicación
    this.init();
  }

  // =========================================================================
  // PERSISTENCIA Y COPIAS DE SEGURIDAD (JSON EXPORT/IMPORT)
  // =========================================================================
  loadPersistence() {
    try {
      if (typeof localStorage !== 'undefined') {
        safeMigrateStorage(localStorage);
      }
      this.examHistory = JSON.parse(localStorage.getItem(STORAGE_KEYS.HISTORY)) || [];
      this.failedQuestions = new Set(JSON.parse(localStorage.getItem(STORAGE_KEYS.FAILED_QIDS)) || []);
      this.cardRatings = JSON.parse(localStorage.getItem(STORAGE_KEYS.FLASHCARDS_RATING)) || {};
      this.planChecklist = JSON.parse(localStorage.getItem(STORAGE_KEYS.PLAN_CHECKLIST)) || {};
      this.sprint8dChecklist = JSON.parse(localStorage.getItem('opo_e1_sprint8d_checklist') || '{}');
      this.agaLogistics = JSON.parse(localStorage.getItem('opo_e1_aga_logistics') || '{}');
      this.highlighterEnabled = localStorage.getItem(STORAGE_KEYS.HIGHLIGHTER) !== 'false';
      this.cifrasBestScore = JSON.parse(localStorage.getItem(STORAGE_KEYS.CIFRAS_DRILL)) || { bestScore: 0, bestStreak: 0 };
      this.srsVault = sanitizeSRSVault(JSON.parse(localStorage.getItem(STORAGE_KEYS.SRS_VAULT)) || {});
      this.customQuestions = JSON.parse(localStorage.getItem(STORAGE_KEYS.CUSTOM_QUESTIONS)) || [];
      this.gistConfig = JSON.parse(localStorage.getItem(STORAGE_KEYS.GIST_CONFIG)) || { token: '', gistId: '', lastSync: null };
      this.settings = JSON.parse(localStorage.getItem(STORAGE_KEYS.SETTINGS)) || { penaltyRate: 0.3333333333333333 };

      // Racha y fecha de actividad en hora peninsular española (Europe/Madrid)
      this.streak = parseInt(localStorage.getItem(STORAGE_KEYS.STREAK) || '0', 10);
      this.lastActiveDate = localStorage.getItem(STORAGE_KEYS.LAST_ACTIVE_DATE) || null;
      const todayKey = getMadridDateKey();
      const yesterdayKey = getYesterdayMadridDateKey();
      if (this.lastActiveDate && this.lastActiveDate !== todayKey && this.lastActiveDate !== yesterdayKey) {
        // Pérdida de racha por inactividad de más de 24 horas
        this.streak = 0;
      }

      this.dailyActivity = JSON.parse(localStorage.getItem(STORAGE_KEYS.DAILY_ACTIVITY)) || {};
      this.topicStats = JSON.parse(localStorage.getItem(STORAGE_KEYS.TOPIC_STATS)) || null;
      if (!this.topicStats) {
        this.recalculateTopicStats();
      }

      this.allQuestions = [...this.questionBank, ...this.customQuestions];
    } catch (e) {
      console.warn('Error cargando LocalStorage:', e);
      this.examHistory = [];
      this.failedQuestions = new Set();
      this.cardRatings = {};
      this.planChecklist = {};
      this.sprint8dChecklist = {};
      this.agaLogistics = {};
      this.highlighterEnabled = true;
      this.cifrasBestScore = { bestScore: 0, bestStreak: 0 };
      this.srsVault = {};
      this.customQuestions = [];
      this.gistConfig = { token: '', gistId: '', lastSync: null };
      this.settings = { penaltyRate: 0.3333333333333333 };
      this.streak = 0;
      this.lastActiveDate = null;
      this.dailyActivity = {};
      this.topicStats = null;
      this.allQuestions = [...this.questionBank];
    }
  }

  saveHistory(result) {
    if (!result || typeof result !== 'object') return;

    // Calcular desglose temático detallado (T1 a T10) para este intento
    const topicBreakdown = {};
    for (let t = 1; t <= 10; t++) {
      topicBreakdown[`T${t}`] = { total: 0, correct: 0, incorrect: 0, blank: 0, netScore: 0 };
    }
    if (Array.isArray(result.reviewList)) {
      result.reviewList.forEach(rev => {
        const tId = rev.question?.topicId || rev.question?.temaId;
        if (tId && topicBreakdown[`T${tId}`]) {
          const tb = topicBreakdown[`T${tId}`];
          tb.total++;
          if (rev.isCorrect) {
            tb.correct++;
            tb.netScore += 1;
          } else if (rev.isBlank) {
            tb.blank++;
          } else {
            tb.incorrect++;
            tb.netScore -= (result.penaltyRate !== undefined ? result.penaltyRate : (1 / 3));
          }
        }
      });
      for (let t = 1; t <= 10; t++) {
        topicBreakdown[`T${t}`].netScore = Number(topicBreakdown[`T${t}`].netScore.toFixed(2));
      }
    }

    const totalGraded = result.totalGraded || (this.examState.questions ? this.examState.questions.length : 60);
    const net = typeof result.netScore === 'number' ? result.netScore : 0;
    const scoreOutOf60 = Number(((net / (totalGraded || 60)) * 60).toFixed(2));
    const scoreOutOf10 = Number(((net / (totalGraded || 60)) * 10).toFixed(2));

    const enrichedResult = {
      ...result,
      id: result.id || `exam_${Date.now()}`,
      timestamp: Date.now(),
      dateKey: result.dateKey || getMadridDateKey(),
      mode: result.mode || this.examState.mode || 'desconocido',
      totalQuestions: totalGraded,
      correct: Number(result.correct || 0),
      incorrect: Number(result.wrong !== undefined ? result.wrong : (result.incorrect || 0)),
      wrong: Number(result.wrong !== undefined ? result.wrong : (result.incorrect || 0)),
      blank: Number(result.blank || 0),
      netScore: net,
      scoreOutOf60,
      scoreOutOf10,
      confidenceBreakdown: result.confidenceBreakdown || {},
      topicBreakdown
    };

    this.examHistory.unshift(enrichedResult);
    if (this.examHistory.length > 50) this.examHistory.pop();

    try {
      localStorage.setItem(STORAGE_KEYS.HISTORY, JSON.stringify(this.examHistory));
      localStorage.setItem(STORAGE_KEYS.FAILED_QIDS, JSON.stringify(Array.from(this.failedQuestions)));
      localStorage.setItem(STORAGE_KEYS.SRS_VAULT, JSON.stringify(this.srsVault));
      this.recalculateTopicStats();
      this.recordDailyActivity(enrichedResult);
    } catch (e) {
      console.warn('Error guardando en LocalStorage:', e);
    }
  }

  recordDailyActivity(result) {
    const todayKey = getMadridDateKey();
    const yesterdayKey = getYesterdayMadridDateKey();

    // Actualizar racha diaria garantizada (Europe/Madrid)
    if (this.lastActiveDate === yesterdayKey) {
      this.streak = (this.streak || 0) + 1;
      this.lastActiveDate = todayKey;
    } else if (this.lastActiveDate === todayKey) {
      if (!this.streak || this.streak < 1) this.streak = 1;
    } else {
      this.streak = 1;
      this.lastActiveDate = todayKey;
    }

    if (!this.dailyActivity || typeof this.dailyActivity !== 'object') {
      this.dailyActivity = {};
    }
    if (!this.dailyActivity[todayKey]) {
      this.dailyActivity[todayKey] = {
        dateKey: todayKey,
        testsCompleted: 0,
        questionsAnswered: 0,
        netScoreTotal: 0,
        netAverage: 0,
        missionsCompleted: 0
      };
    }

    const dayRecord = this.dailyActivity[todayKey];
    dayRecord.testsCompleted = (dayRecord.testsCompleted || 0) + 1;
    const answered = result ? (Number(result.correct || 0) + Number(result.incorrect || result.wrong || 0)) : 0;
    dayRecord.questionsAnswered = (dayRecord.questionsAnswered || 0) + answered;
    const net = result && typeof result.netScore === 'number' ? result.netScore : 0;
    dayRecord.netScoreTotal = Number(((dayRecord.netScoreTotal || 0) + net).toFixed(2));
    dayRecord.netAverage = Number((dayRecord.netScoreTotal / dayRecord.testsCompleted).toFixed(2));

    try {
      localStorage.setItem(STORAGE_KEYS.STREAK, String(this.streak));
      localStorage.setItem(STORAGE_KEYS.LAST_ACTIVE_DATE, this.lastActiveDate);
      localStorage.setItem(STORAGE_KEYS.DAILY_ACTIVITY, JSON.stringify(this.dailyActivity));
    } catch (e) {
      console.warn('Error guardando racha y actividad diaria:', e);
    }
  }

  recalculateTopicStats() {
    const stats = {};
    for (let i = 1; i <= 10; i++) {
      stats[i] = { answered: 0, correct: 0 };
      stats[`T${i}`] = { answered: 0, correct: 0, incorrect: 0, blank: 0, netScore: 0 };
    }
    (this.examHistory || []).forEach(h => {
      if (Array.isArray(h.reviewList)) {
        h.reviewList.forEach(rev => {
          const tId = rev.question?.topicId || rev.question?.temaId;
          if (tId && stats[tId]) {
            stats[tId].answered++;
            stats[`T${tId}`].answered++;
            if (rev.isCorrect) {
              stats[tId].correct++;
              stats[`T${tId}`].correct++;
              stats[`T${tId}`].netScore += 1;
            } else if (rev.isBlank) {
              stats[`T${tId}`].blank++;
            } else {
              stats[`T${tId}`].incorrect++;
              stats[`T${tId}`].netScore -= (h.penaltyRate !== undefined ? h.penaltyRate : (1 / 3));
            }
          }
        });
      }
    });
    for (let i = 1; i <= 10; i++) {
      stats[`T${i}`].netScore = Number(stats[`T${i}`].netScore.toFixed(2));
    }
    this.topicStats = stats;
    try {
      localStorage.setItem(STORAGE_KEYS.TOPIC_STATS, JSON.stringify(this.topicStats));
    } catch (e) {}
    return stats;
  }

  saveActiveExam() {
    if (this.examState && this.examState.status === 'running' && Array.isArray(this.examState.questions) && this.examState.questions.length > 0) {
      try {
        const payload = {
          mode: this.examState.mode,
          questions: this.examState.questions,
          currentIndex: this.examState.currentIndex || 0,
          userAnswers: this.examState.userAnswers || {},
          crossedOptions: this.examState.crossedOptions || {},
          confidenceLevels: this.examState.confidenceLevels || {},
          flagged: Array.from(this.examState.flagged || []),
          initialTime: this.examState.initialTime,
          timeRemaining: this.examState.timeRemaining,
          savedAt: Date.now()
        };
        localStorage.setItem(STORAGE_KEYS.ACTIVE_EXAM, JSON.stringify(payload));
      } catch (e) {
        console.warn('Error guardando examen activo:', e);
      }
    }
  }

  clearActiveExam() {
    try {
      localStorage.removeItem(STORAGE_KEYS.ACTIVE_EXAM);
    } catch (e) {}
  }

  restoreActiveExam() {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.ACTIVE_EXAM);
      if (!raw) return false;
      const data = JSON.parse(raw);
      if (!data || !Array.isArray(data.questions) || data.questions.length === 0) return false;

      if (this.examState.timerInterval) {
        clearInterval(this.examState.timerInterval);
        this.examState.timerInterval = null;
      }

      this.examState = {
        mode: data.mode || 'oficial',
        status: 'running',
        questions: data.questions,
        currentIndex: typeof data.currentIndex === 'number' ? data.currentIndex : 0,
        userAnswers: data.userAnswers || {},
        crossedOptions: data.crossedOptions || {},
        confidenceLevels: data.confidenceLevels || {},
        flagged: new Set(data.flagged || []),
        initialTime: data.initialTime || 3600,
        timeRemaining: Math.max(10, data.timeRemaining || 60),
        timerInterval: null,
        filterReview: 'all',
        results: null
      };

      this.examState.timerInterval = setInterval(() => {
        this.examState.timeRemaining--;
        this.updateTimerDisplay();
        if (this.examState.timeRemaining <= 0) {
          this.finishExam(true);
        }
      }, 1000);

      this.setTab('simulador');
      return true;
    } catch (e) {
      console.warn('Error restaurando examen activo:', e);
      return false;
    }
  }

  discardActiveExam() {
    if (confirm('¿Seguro que deseas descartar el examen en curso? Se perderán las respuestas no finalizadas.')) {
      this.clearActiveExam();
      if (this.examState.timerInterval) {
        clearInterval(this.examState.timerInterval);
        this.examState.timerInterval = null;
      }
      this.examState.status = 'idle';
      this.setTab('simulador');
    }
  }

  saveCardRating(cardId, rating) {
    this.cardRatings[cardId] = rating;
    try {
      localStorage.setItem(STORAGE_KEYS.FLASHCARDS_RATING, JSON.stringify(this.cardRatings));
    } catch (e) {}
  }

  togglePlanDay(dayNum) {
    this.planChecklist[dayNum] = !this.planChecklist[dayNum];
    try {
      localStorage.setItem(STORAGE_KEYS.PLAN_CHECKLIST, JSON.stringify(this.planChecklist));
    } catch (e) {}
    this.setTab(this.activeTab);
  }

  toggleSprint8dDay(dayNum) {
    if (!this.sprint8dChecklist) this.sprint8dChecklist = {};
    this.sprint8dChecklist[dayNum] = !this.sprint8dChecklist[dayNum];
    try {
      localStorage.setItem('opo_e1_sprint8d_checklist', JSON.stringify(this.sprint8dChecklist));
    } catch (e) {}
    this.setTab(this.activeTab);
  }

  toggleAgaLogisticsItem(itemId) {
    if (!this.agaLogistics) this.agaLogistics = {};
    this.agaLogistics[itemId] = !this.agaLogistics[itemId];
    try {
      localStorage.setItem('opo_e1_aga_logistics', JSON.stringify(this.agaLogistics));
    } catch (e) {}
    this.setTab(this.activeTab);
  }

  launchPlanDayAction(modeOrTab) {
    if (!modeOrTab) return;
    if (String(modeOrTab).startsWith('tab:')) {
      this.setTab(modeOrTab.slice(4));
      return;
    }
    this.startNewExam(modeOrTab);
  }

  // EXPORTAR PROGRESO A FICHERO JSON
  exportProgress() {
    const backupData = {
      app: 'Misión Administración - Opo-Defensa E1',
      version: '2.1.0',
      storageVersion: CURRENT_STORAGE_VERSION,
      exportDate: new Date().toISOString(),
      examHistory: this.examHistory,
      failedQuestionIds: Array.from(this.failedQuestions),
      cardRatings: this.cardRatings,
      planChecklist: this.planChecklist,
      dailyMissions: this.missionsManager?.state || (typeof localStorage !== 'undefined' ? JSON.parse(localStorage.getItem(STORAGE_KEY_MISSIONS) || 'null') : null),
      highlighterEnabled: this.highlighterEnabled,
      cifrasBestScore: this.cifrasBestScore,
      srsVault: this.srsVault,
      customQuestions: this.customQuestions,
      gistConfig: { ...this.gistConfig, token: this.gistConfig.token ? '***' : '' },
      settings: this.settings,
      streak: this.streak || 0,
      lastActiveDate: this.lastActiveDate || null,
      dailyActivity: this.dailyActivity || {},
      topicStats: this.topicStats || this.calculateTopicStats()
    };

    const blob = new Blob([JSON.stringify(backupData, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `opo-defensa-e1-progreso-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);

    if (typeof window !== 'undefined' && typeof CustomEvent !== 'undefined') {
      window.dispatchEvent(new CustomEvent('opo:backup-synced'));
    }
  }

  // APLICAR DATOS DE COPIA DE SEGURIDAD AL ALMACENAMIENTO LOCAL
  applyImportData(data, isFromGist = false) {
    if (!data || typeof data !== 'object') {
      throw new Error('El archivo no contiene un objeto JSON válido.');
    }

    if (Array.isArray(data)) {
      throw new Error('El archivo seleccionado contiene una matriz de preguntas (batería), no una copia de seguridad de progreso. Para importar preguntas, usa la sección "Inyector Masivo".');
    }

    const hasKnownKeys = Boolean(
      data.examHistory ||
      data.failedQuestionIds ||
      data.cardRatings ||
      data.planChecklist ||
      data.dailyMissions ||
      data.srsVault ||
      data.cifrasBestScore ||
      data.settings ||
      data.app
    );

    if (!hasKnownKeys) {
      throw new Error('El archivo no contiene información reconocible de progreso de Misión Administración.');
    }

    if (typeof localStorage !== 'undefined') {
      if (data.examHistory) {
        localStorage.setItem(STORAGE_KEYS.HISTORY, JSON.stringify(data.examHistory));
      }
      if (data.failedQuestionIds) {
        localStorage.setItem(STORAGE_KEYS.FAILED_QIDS, JSON.stringify(data.failedQuestionIds));
      }
      if (data.cardRatings) {
        localStorage.setItem(STORAGE_KEYS.FLASHCARDS_RATING, JSON.stringify(data.cardRatings));
      }
      if (data.planChecklist) {
        localStorage.setItem(STORAGE_KEYS.PLAN_CHECKLIST, JSON.stringify(data.planChecklist));
      }
      if (data.dailyMissions) {
        localStorage.setItem(STORAGE_KEY_MISSIONS, JSON.stringify(data.dailyMissions));
        if (this.missionsManager) this.missionsManager.state = this.missionsManager.loadState();
      }
      if (data.highlighterEnabled !== undefined) {
        localStorage.setItem(STORAGE_KEYS.HIGHLIGHTER, data.highlighterEnabled ? 'true' : 'false');
      }
      if (data.cifrasBestScore) {
        localStorage.setItem(STORAGE_KEYS.CIFRAS_DRILL, JSON.stringify(data.cifrasBestScore));
      }
      if (data.srsVault) {
        localStorage.setItem(STORAGE_KEYS.SRS_VAULT, JSON.stringify(data.srsVault));
      }
      if (data.customQuestions) {
        localStorage.setItem(STORAGE_KEYS.CUSTOM_QUESTIONS, JSON.stringify(data.customQuestions));
      }
      if (data.settings) {
        localStorage.setItem(STORAGE_KEYS.SETTINGS, JSON.stringify(data.settings));
      }
      if (data.streak !== undefined) {
        localStorage.setItem(STORAGE_KEYS.STREAK, String(data.streak));
        this.streak = Number(data.streak) || 0;
      }
      if (data.lastActiveDate) {
        localStorage.setItem(STORAGE_KEYS.LAST_ACTIVE_DATE, String(data.lastActiveDate));
        this.lastActiveDate = String(data.lastActiveDate);
      }
      if (data.dailyActivity) {
        localStorage.setItem(STORAGE_KEYS.DAILY_ACTIVITY, JSON.stringify(data.dailyActivity));
        this.dailyActivity = data.dailyActivity;
      }
      if (data.topicStats) {
        localStorage.setItem(STORAGE_KEYS.TOPIC_STATS, JSON.stringify(data.topicStats));
        this.topicStats = data.topicStats;
      }
      if (data.storageVersion) {
        localStorage.setItem(STORAGE_KEYS.VERSION, String(data.storageVersion));
      } else {
        localStorage.removeItem(STORAGE_KEYS.VERSION);
      }

      // Ejecutar sanitización y migración si el archivo importado procede de formato legado
      safeMigrateStorage(localStorage);
      this.loadPersistence();
    }

    this.initFlashcardSession();
    const msg = isFromGist
      ? '¡Progreso descargado y restaurado con éxito desde GitHub Gist!'
      : '¡Progreso restaurado con éxito! Se han cargado tus estadísticas, plan de estudio, Bóveda SRS, cuaderno de fallos y configuración.';
    alert(msg);
    this.setTab(this.activeTab);
  }

  // IMPORTAR PROGRESO DESDE FICHERO JSON
  importProgress(eventOrFile) {
    let file = null;
    let inputEl = null;

    if (eventOrFile && (eventOrFile instanceof Blob || (typeof File !== 'undefined' && eventOrFile instanceof File))) {
      file = eventOrFile;
    } else if (eventOrFile && eventOrFile.target) {
      inputEl = eventOrFile.target;
      file = eventOrFile.target.files && eventOrFile.target.files[0];
    } else if (eventOrFile && eventOrFile.files) {
      inputEl = eventOrFile;
      file = eventOrFile.files[0];
    }

    if (!file) {
      console.warn('importProgress: No se detectó ningún archivo');
      return;
    }

    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        let raw = e.target.result;
        if (!raw || typeof raw !== 'string') {
          throw new Error('El archivo está vacío o no se ha podido leer.');
        }
        raw = raw.trim();
        if (raw.startsWith('```json')) raw = raw.replace(/^```json\s*/, '').replace(/\s*```$/, '');
        else if (raw.startsWith('```')) raw = raw.replace(/^```\s*/, '').replace(/\s*```$/, '');

        const data = JSON.parse(raw);
        this.applyImportData(data);
      } catch (err) {
        console.error('Error al importar copia de seguridad:', err);
        alert(`Error al leer el archivo JSON: ${err.message || 'Asegúrate de seleccionar un archivo de copia de seguridad válido.'}`);
      } finally {
        if (inputEl) inputEl.value = '';
      }
    };
    reader.onerror = (err) => {
      console.error('Error físico leyendo archivo:', err);
      alert('Error al leer el archivo desde el dispositivo.');
      if (inputEl) inputEl.value = '';
    };
    reader.readAsText(file);
  }

  // RESTAURAR COPIA PEGANDO TEXTO JSON DIRECTAMENTE
  restoreFromPastedJson(rawText) {
    if (!rawText || !rawText.trim()) {
      alert('Por favor, pega el contenido del archivo JSON de tu copia de seguridad en el cuadro de texto.');
      return;
    }
    try {
      let raw = rawText.trim();
      if (raw.startsWith('```json')) raw = raw.replace(/^```json\s*/, '').replace(/\s*```$/, '');
      else if (raw.startsWith('```')) raw = raw.replace(/^```\s*/, '').replace(/\s*```$/, '');
      const data = JSON.parse(raw);
      this.applyImportData(data);
    } catch (err) {
      console.error('Error restaurando desde texto:', err);
      alert(`Error al procesar el texto JSON: ${err.message || 'Formato no válido.'}`);
    }
  }

  // CARGAR PERFIL OFICIAL DE IVÁN (OBJETIVO MURCIA 19-D)
  loadIvanProfile(silent = false) {
    if (!IVAN_PROFILE) return;
    this.applyImportData(IVAN_PROFILE);
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem('opo_user_name', 'Iván');
    }
    if (!silent) {
      alert('¡Hola Iván! Se han cargado tus datos: 2 exámenes (Sprint 45: 31,67 puntos), 13 fallos en la Bóveda SRS y Día 1 completado.');
    }
    this.setTab('dashboard');
  }

  // DESCARGAR GUÍA TEÓRICA OFICIAL (STUDIO .MD)
  downloadGuide(topicId) {
    const guides = {
      1: 'guia_tema_01_constitucion_espanola.md',
      2: 'guia_tema_02_gobierno_y_age.md',
      3: 'guia_tema_03_personal_laboral_cuage.md',
      4: 'guia_tema_04_politicas_igualdad_discapacidad.md',
      5: 'guia_tema_05_control_accesos.md',
      6: 'guia_tema_06_paqueteria_valija.md',
      7: 'guia_tema_07_reprografia_formatos_din.md',
      8: 'guia_tema_08_correspondencia_burofax_correos.md',
      9: 'guia_tema_09_recados_oficiales_secretos.md',
      10: 'guia_tema_10_anomalias_averias_prl.md'
    };
    const filename = guides[topicId] || 'guia_estudio.md';
    const link = document.createElement('a');
    link.href = `./guias/${filename}`;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  }

  // ALTERNAR EFECTO ROTULADOR / SUBRAYADO MNEMOTÉCNICO
  toggleHighlighter() {
    this.highlighterEnabled = !this.highlighterEnabled;
    try {
      localStorage.setItem(STORAGE_KEYS.HIGHLIGHTER, this.highlighterEnabled ? 'true' : 'false');
    } catch (e) {}
    this.setTab(this.activeTab);
  }

  // MOTOR MNEMOTÉCNICO COGNITIVO: SUBRAYADO SELECTIVO DE RETENCIÓN RÁPIDA
  applyMnemonicHighlights(html) {
    if (!this.highlighterEnabled || !html) return html;

    // Solo transforma texto plano respetando etiquetas y atributos HTML existentes
    return html.replace(/(<[^>]+>)|([^<]+)/g, (match, tag, text) => {
      if (tag) return tag;
      if (!text || text.trim() === '') return text;

      let res = text;

      // 1. Rosa Flúor: Prohibiciones tajantes, trampas y salvedades legales
      res = res.replace(/\b(TERMINANTEMENTE PROHIBIDO|NUNCA|JAM[ÁA]S|PROHIBICI[ÓO]N|PROHIBIDO|NO PUEDE FIRMAR|NO son altos cargos|NO se suspenden|NO resta|NO tienen amparo|Bulto deteriorado|Pendiente de revisión)\b/gi,
        '<span class="subrayado-rosa font-bold">$1</span>');

      // 2. Amarillo Neón: Cifras sagradas, plazos, porcentajes y dimensiones exactas
      res = res.replace(/\b(\d+[\d,\.]*\s*(?:días naturales|días laborables|días|horas|meses|semanas|años|metros cuadrados|metros cúbicos|metros|m²|m³|cm|mm|kg|kilogramos|gramos|g\/m²|%|artículos))\b/gi,
        '<span class="subrayado-amarillo font-bold">$1</span>');
      res = res.replace(/\b(3\/5|2\/3|1\/10|17\s*ºC\s*a\s*27\s*ºC|14\s*ºC\s*a\s*25\s*ºC|841\s*x\s*1189\s*mm|594\s*x\s*841\s*mm|420\s*x\s*594\s*mm|297\s*x\s*420\s*mm|210\s*x\s*297\s*mm|148\s*x\s*210\s*mm)\b/gi,
        '<span class="subrayado-amarillo font-bold">$1</span>');

      // 3. Verde Menta: Procedimientos clave, validez, acuses y garantías
      res = res.replace(/\b(Burofax|cartas? certificadas?|acuses? de recibo|doble sobre|recibí por duplicado|hoja de remisión|precinto numerado|Libro de Visitas|armario clavero|por escrito|Procedimiento Preferente y Sumario|Recurso de Amparo|1 mes|15 días naturales|15 días laborables)\b/gi,
        '<span class="subrayado-verde font-bold">$1</span>');

      // 4. Cian Eléctrico: Leyes, Reales Decretos y artículos normativos
      res = res.replace(/\b(artículo\s+\d+(?:\.\d+)?|art\.\s*\d+(?:\.\d+)?|Ley\s+\d+\/\d+|Real\s+Decreto\s+\d+\/\d+|RD\s+486\/1997|TRLET|CUAGE|TREBEP|ISO\s+216|DIN\s+476|DIN\s+66399)\b/gi,
        '<span class="subrayado-cian font-bold">$1</span>');

      // 5. Lila Mnemotécnico: Órganos superiores, directivos y autoridades
      res = res.replace(/\b(Consejo de Ministros|Presidente del Gobierno|Subsecretarios?|Secretarios? de Estado|Delegados? del Gobierno|Subdelegados? del Gobierno|Defensor del Pueblo|Tribunal Constitucional)\b/gi,
        '<span class="subrayado-lila font-bold">$1</span>');

      return res;
    });
  }

  // =========================================================================
  // INICIALIZACIÓN Y ENRUTAMIENTO
  // =========================================================================
  init() {
    window.addEventListener('hashchange', () => this.handleHashChange());
    if (window.location.hash) {
      this.handleHashChange();
    } else {
      this.setTab('dashboard');
    }

    this.registerServiceWorker();
    window.addEventListener('keydown', (e) => this.handleKeyboardShortcuts(e));
  }

  handleHashChange() {
    const hash = window.location.hash.replace('#', '');
    const validTabs = [
      'dashboard', 'estudio', 'temario', 'esquemas', 'podcast', 'podcasts',
      'simulador', 'tests', 'errores', 'falladas', 'literalidad', 'importador',
      'flashcards', 'analiticas', 'cifras', 'plan', 'plan-14d', 'sprint-8d', 'sprint8d'
    ];
    if (validTabs.includes(hash)) {
      this.setTab(hash, false);
    }
  }

  setTab(tabName, updateHash = true) {
    this.activeTab = tabName;
    if (updateHash) {
      window.location.hash = tabName;
    }

    // Limpiar temporizador del Drill si se cambia de pestaña
    if (this.cifrasDrillState && this.cifrasDrillState.timerInterval && tabName !== 'estudio' && tabName !== 'cifras') {
      clearInterval(this.cifrasDrillState.timerInterval);
      this.cifrasDrillState.timerInterval = null;
      this.cifrasDrillState.status = 'idle';
    }

    // Mapeo canónico para resaltado de navegación activa
    let navTarget = tabName;
    if (tabName === 'tests') navTarget = 'simulador';
    if (tabName === 'falladas') navTarget = 'errores';
    if (tabName === 'temario' || tabName === 'cifras') navTarget = 'estudio';
    if (tabName === 'plan-14d' || tabName === 'sprint-8d' || tabName === 'sprint8d') navTarget = 'plan';
    if (tabName === 'podcasts') navTarget = 'podcast';

    document.querySelectorAll('[data-tab-target]').forEach(btn => {
      const target = btn.getAttribute('data-tab-target');
      if (target === navTarget || target === tabName) {
        btn.classList.add('nav-active');
      } else {
        btn.classList.remove('nav-active');
      }
    });

    const mainContainer = document.getElementById('app-main-content');
    if (!mainContainer) return;

    switch (tabName) {
      case 'dashboard':
        mainContainer.innerHTML = this.renderDashboard();
        break;
      case 'simulador':
      case 'tests':
        mainContainer.innerHTML = this.renderSimulator();
        break;
      case 'errores':
      case 'falladas':
        mainContainer.innerHTML = this.renderErrores();
        break;
      case 'literalidad':
        mainContainer.innerHTML = this.renderLiteralidad();
        break;
      case 'importador':
        mainContainer.innerHTML = this.renderImportador();
        break;
      case 'estudio':
      case 'temario':
        mainContainer.innerHTML = this.renderStudyCenter();
        break;
      case 'cifras':
        this.studySubTab = 'cifras';
        mainContainer.innerHTML = this.renderStudyCenter();
        break;
      case 'plan':
      case 'plan-14d':
      case 'sprint-8d':
      case 'sprint8d':
        this.studySubTab = 'plan';
        mainContainer.innerHTML = this.renderStudyCenter();
        break;
      case 'esquemas':
        mainContainer.innerHTML = this.renderEsquemasView();
        break;
      case 'podcast':
      case 'podcasts':
        mainContainer.innerHTML = this.renderPodcastView();
        break;
      case 'flashcards':
        mainContainer.innerHTML = this.renderFlashcards();
        break;
      case 'analiticas':
        mainContainer.innerHTML = this.renderAnalytics();
        break;
      default:
        mainContainer.innerHTML = this.renderDashboard();
    }

    this.updateMiniPlayer();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  registerServiceWorker() {
    if ('serviceWorker' in navigator) {
      window.addEventListener('load', () => {
        navigator.serviceWorker.register('./sw.js')
          .then(reg => console.log('SW registrado:', reg.scope))
          .catch(err => console.log('SW error:', err));
      });
    }
  }

  // =========================================================================
  // MÓDULO 1: DASHBOARD / INICIO
  // =========================================================================
  // MÉTODOS AUXILIARES DEL DASHBOARD TÁCTICO
  calculateTopicStats() {
    if (this.topicStats && typeof this.topicStats === 'object') {
      return this.topicStats;
    }
    return this.recalculateTopicStats();
  }

  calculateBlockAccuracies() {
    const stats = this.calculateTopicStats();
    let comunAns = 0, comunCorr = 0;
    let espAns = 0, espCorr = 0;
    for (let i = 1; i <= 4; i++) {
      comunAns += stats[i].answered;
      comunCorr += stats[i].correct;
    }
    for (let i = 5; i <= 10; i++) {
      espAns += stats[i].answered;
      espCorr += stats[i].correct;
    }
    const comunPct = comunAns > 0 ? Math.round((comunCorr / comunAns) * 100) : null;
    const espPct = espAns > 0 ? Math.round((espCorr / espAns) * 100) : null;
    return { comunAns, comunCorr, comunPct, espAns, espCorr, espPct };
  }

  getCurrentScheduleBlock() {
    const todayKey = getMadridDateKey();
    const sprintDay = getFinalSprintDayByDateKey(todayKey);

    if (sprintDay) {
      // Detectar automáticamente el tema más débil con datos reales (por debajo de 75%)
      const tStats = this.calculateTopicStats ? this.calculateTopicStats() : {};
      let weakestTopicId = null;
      let weakestPct = 101;
      for (let t = 1; t <= 10; t++) {
        const st = tStats[t];
        if (st && st.answered >= 5) {
          const pct = Math.round((st.correct / st.answered) * 100);
          if (pct < weakestPct) {
            weakestPct = pct;
            weakestTopicId = t;
          }
        }
      }

      const pendingSRS = this.getPendingSRSItems ? this.getPendingSRSItems().length : 0;
      const weakAlert = (weakestTopicId && weakestPct < 75)
        ? ` • Alerta real: Tema ${weakestTopicId} al ${weakestPct}%`
        : '';
      const srsAlert = pendingSRS > 0 ? ` • ${pendingSRS} pendientes en SRS` : '';

      return {
        badge: `📅 ${sprintDay.isSprint8D ? 'SPRINT FINAL 8D' : 'PLAN PLAZA 19-D'} • FALTAN ${sprintDay.daysLeft} DÍAS`,
        badgeClass: sprintDay.phaseBadge || 'bg-sky-500/20 text-sky-300 border-sky-500/40',
        title: sprintDay.title,
        description: `${sprintDay.objetivoPlaza}${weakAlert}${srsAlert}.`,
        actionText: sprintDay.primaryAction?.label || '📅 Abrir Sprint Final 8D',
        actionCall: sprintDay.primaryAction?.call || "window.app.setTab('plan')",
        nextAction: sprintDay.secondaryAction
          ? `Siguiente paso hoy: ${sprintDay.secondaryAction.label}`
          : `Ventana sugerida: ${sprintDay.ventana}`
      };
    }

    const now = new Date();
    const day = now.getDay(); // 0 Dom, 1 Lun, 2 Mar, 3 Mié, 4 Jue, 5 Vie, 6 Sáb
    const hours = now.getHours();
    const mins = now.getMinutes();
    const timeVal = hours + mins / 60;

    // 1. Bloqueo Autoescuela: Martes o Jueves 10:15–11:00
    if ((day === 2 || day === 4) && timeVal >= 10.25 && timeVal <= 11.0) {
      return {
        badge: '🚗 BLOQUEO AUTOESCUELA (Prácticas Conducir)',
        badgeClass: 'bg-rose-500/20 text-rose-300 border-rose-500/40',
        title: 'Prácticas de Conducir (10:15 – 11:00)',
        description: 'Bloqueo operativo activo. Desconecta o realiza audio-repaso pasivo con el Podcast.',
        actionText: '🎧 Escuchar Podcast Táctico',
        actionCall: "window.app.setTab('podcast')",
        nextAction: '11:00 &bull; Vuelta al estudio: Sesión de Bóveda SRS'
      };
    }

    // 2. Miércoles Intensivo
    if (day === 3 && timeVal >= 8.5 && timeVal <= 14.5) {
      return {
        badge: '⚡ MIÉRCOLES INTENSIVO',
        badgeClass: 'bg-sky-500/20 text-sky-300 border-sky-500/40',
        title: 'Simulacro Oficial Completo (60 + 6 Reserva)',
        description: 'El miércoles es tu día de calibración semanal bajo condiciones reales de examen (60 min).',
        actionText: '🎯 Iniciar Simulacro Oficial',
        actionCall: "window.app.startNewExam('oficial')",
        nextAction: 'Tarde &bull; Análisis exhaustivo del solucionario y Bóveda SRS'
      };
    }

    // 3. Lunes de Consolidación
    if (day === 1 && timeVal >= 8.5 && timeVal <= 14.5) {
      return {
        badge: '🧘 LUNES DE CONSOLIDACIÓN',
        badgeClass: 'bg-indigo-500/20 text-indigo-300 border-indigo-500/40',
        title: 'Fijación de Literalidad y Bóveda SRS',
        description: 'Día para afianzar plazos y cifras con el Entrenador de Literalidad y vaciar errores acumulados.',
        actionText: '👁️ Entrenar Literalidad',
        actionCall: "window.app.setTab('literalidad')",
        nextAction: '12:00 &bull; Sesión de Limpieza SRS'
      };
    }

    // 4. Turno Laboral de Tarde (Lunes a Viernes 16:00 a 21:00)
    if (day >= 1 && day <= 5 && hours >= 16 && hours < 21) {
      return {
        badge: '🏢 TURNO LABORAL',
        badgeClass: 'bg-amber-500/20 text-amber-300 border-amber-500/40',
        title: 'Jornada Laboral & Micro-Repaso Móvil',
        description: 'En tiempos muertos o pausas de 5 minutos: repasa Flashcards o haz un Drill de Cifras Sagradas.',
        actionText: '🗂️ Abrir Flashcards Rápidas',
        actionCall: "window.app.setTab('flashcards')",
        nextAction: '21:30 &bull; Revisión nocturna de Bóveda SRS'
      };
    }

    // 5. Fin de Semana: Enfoque Específico
    if (day === 0 || day === 6) {
      return {
        badge: '🏆 FIN DE SEMANA: BLOQUE ESPECÍFICO (66,7%)',
        badgeClass: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40',
        title: 'Dominio de Temas Específicos (T5 al T10)',
        description: 'Refuerzo prioritario en accesos, valija, DIN 476, correos, secretos oficiales y PRL.',
        actionText: '🛡️ Test Bloque Específico (40q)',
        actionCall: "window.app.startNewExam('especifico')",
        nextAction: 'Tarde &bull; Sprint 45\' Contrarreloj'
      };
    }

    // 6. Mañanas de Estudio Habitual (08:30 a 14:00)
    if (timeVal >= 8.5 && timeVal < 14) {
      return {
        badge: '🎯 BLOQUE MATINAL DE ALTO RENDIMIENTO',
        badgeClass: 'bg-sky-500/20 text-sky-300 border-sky-500/40',
        title: 'Sprint Táctico y Metacognición',
        description: 'Batería de tests cronometrada asignando tu nivel de confianza para calcular el Valor Esperado.',
        actionText: '⚡ Iniciar Sprint 45\'',
        actionCall: "window.app.startNewExam('sprint45')",
        nextAction: '13:00 &bull; Bóveda Leitner SRS'
      };
    }

    // 7. Consolidación Nocturna y Descanso
    return {
      badge: '🌙 CONSOLIDACIÓN NOCTURNA',
      badgeClass: 'bg-purple-500/20 text-purple-300 border-purple-500/40',
      title: 'Fijación de Memoria y Descanso',
      description: '10 minutos de lectura mnemotécnica en el Entrenador de Literalidad antes de dormir.',
      actionText: '👁️ Repaso Literalidad',
      actionCall: "window.app.setTab('literalidad')",
      nextAction: '08:30 &bull; Bloque de estudio matinal'
    };
  }

  // =========================================================================
  // MÓDULO: MISIONES DIARIAS Y PERSISTENCIA REACTIVA
  // =========================================================================
  toggleMissionTask(taskId) {
    if (this.missionsManager) {
      this.missionsManager.toggleTaskManual(taskId);
      if (this.activeTab === 'dashboard') {
        const card = document.getElementById('daily-missions-card');
        if (card) {
          const tempDiv = document.createElement('div');
          tempDiv.innerHTML = this.renderDailyMissionCard();
          if (tempDiv.firstElementChild) {
            card.replaceWith(tempDiv.firstElementChild);
          }
        }
      }
    }
  }

  async requestStudyAlerts() {
    if (this.missionsManager) {
      const granted = await this.missionsManager.requestNotificationPermission();
      if (this.activeTab === 'dashboard') {
        const card = document.getElementById('daily-missions-card');
        if (card) {
          const tempDiv = document.createElement('div');
          tempDiv.innerHTML = this.renderDailyMissionCard();
          if (tempDiv.firstElementChild) {
            card.replaceWith(tempDiv.firstElementChild);
          }
        }
      }
      return granted;
    }
    return false;
  }

  renderDailyMissionCard() {
    if (!this.missionsManager) return '';
    const mission = this.missionsManager.getTodayMission();
    const state = this.missionsManager.state;
    if (!mission) return '';

    const tareas = mission.tareas || [];
    const totalTasks = tareas.length;
    const completedTasks = tareas.filter(t => t.actual >= t.meta).length;
    const progressPct = totalTasks > 0 ? Math.round((completedTasks / totalTasks) * 100) : 0;
    const isAllDone = totalTasks > 0 && completedTasks >= totalTasks;

    const notifBtn = state.notificationsEnabled
      ? `<span class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 text-xs font-bold">
           <span>🔔</span> Alertas Activas
         </span>`
      : `<button type="button" onclick="window.app.requestStudyAlerts()" class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-indigo-500/20 hover:bg-indigo-500/30 text-indigo-300 border border-indigo-500/40 text-xs font-bold transition-all cursor-pointer">
           <span>🔔</span> Activar Alertas de Estudio
         </button>`;

    return `
      <div id="daily-missions-card" class="bg-gradient-to-br from-slate-900 via-slate-900 to-sky-950/40 border border-sky-500/30 rounded-3xl p-6 sm:p-7 shadow-xl space-y-5">
        <!-- CABECERA DE MISIÓN DIARIA -->
        <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div class="space-y-1">
            <div class="flex items-center gap-2">
              <span class="text-xs font-black uppercase tracking-wider text-sky-400 bg-sky-500/10 px-2.5 py-0.5 rounded-full border border-sky-500/30">
                🎯 Misión Diaria en Curso
              </span>
              <span class="text-xs text-slate-400 font-mono flex items-center gap-1">
                <span>⏰</span> ${mission.ventana}
              </span>
            </div>
            <h3 class="text-lg sm:text-xl font-black text-white flex items-center gap-2">
              ${mission.titulo}
            </h3>
          </div>

          <div class="flex flex-wrap items-center gap-2 self-start sm:self-auto">
            <!-- CONTADOR DE RACHA -->
            <div class="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-500/15 border border-amber-500/30 text-amber-300 text-xs font-black" title="Días consecutivos cumpliendo misiones">
              <span>🔥</span>
              <span>${state.streak} ${state.streak === 1 ? 'día' : 'días'} de racha</span>
            </div>
            <!-- CONTADOR DE XP -->
            <div class="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-purple-500/15 border border-purple-500/30 text-purple-300 text-xs font-black" title="Puntos de experiencia táctica acumulados">
              <span>⚡</span>
              <span>${state.totalXp} XP</span>
            </div>
            <!-- BOTÓN ALERTAS -->
            ${notifBtn}
          </div>
        </div>

        <!-- BARRA DE PROGRESO DE MISIÓN -->
        <div class="space-y-2">
          ${mission.objetivoPlaza ? `
            <div class="p-3 rounded-2xl bg-sky-950/50 border border-sky-500/30 text-xs text-sky-200 leading-relaxed">
              <strong class="text-sky-300 uppercase tracking-wide">🎯 Objetivo Plaza Hoy:</strong> ${mission.objetivoPlaza}
            </div>
          ` : ''}
          <div class="flex items-center justify-between text-xs">
            <span class="text-slate-300 font-bold">
              Progreso del objetivo (${completedTasks} de ${totalTasks} tareas)
            </span>
            <span class="font-mono font-black ${isAllDone ? 'text-emerald-400' : 'text-sky-400'}">
              ${progressPct}%
            </span>
          </div>
          <div class="w-full bg-slate-950/80 rounded-full h-3 border border-slate-800 overflow-hidden">
            <div class="h-full bg-gradient-to-r from-sky-500 via-indigo-500 to-emerald-400 transition-all duration-500 rounded-full" style="width: ${progressPct}%"></div>
          </div>
          ${isAllDone ? `
            <div class="text-xs text-emerald-400 font-bold flex items-center gap-1.5 animate-fadeIn">
              <span>🏆</span> ¡Misión diaria completada! Bonus de +100 XP acreditado. Mantén la racha mañana.
            </div>
          ` : ''}
        </div>

        <!-- LISTA DE TAREAS INTERACTIVAS -->
        <div class="space-y-2.5">
          ${tareas.map(tarea => {
            const isDone = tarea.actual >= tarea.meta;
            let actionBtn = '';
            if (tarea.actionMode) {
              const lbl = tarea.actionLabel || 'Iniciar';
              actionBtn = `
                <button type="button" onclick="window.app.startNewExam('${tarea.actionMode}')" class="px-3 py-1.5 bg-sky-500 hover:bg-sky-400 text-slate-950 font-black text-xs rounded-xl shadow transition-all shrink-0">
                  ${lbl} &rarr;
                </button>
              `;
            } else if (tarea.actionTopicId) {
              const lbl = tarea.actionLabel || 'Abrir Guía';
              actionBtn = `
                <button type="button" onclick="window.app.openStudyTopic(${tarea.actionTopicId})" class="px-3 py-1.5 bg-indigo-500/20 hover:bg-indigo-500/30 text-indigo-300 border border-indigo-500/40 font-bold text-xs rounded-xl transition-all shrink-0">
                  ${lbl} &rarr;
                </button>
              `;
            } else if (tarea.tipo === 'admin') {
              if (tarea.actionTab) {
                actionBtn = `
                  <button type="button" onclick="window.app.setTab('${tarea.actionTab}')" class="px-3 py-1.5 bg-amber-500 hover:bg-amber-400 text-slate-950 font-black text-xs rounded-xl shadow transition-all shrink-0">
                    ${tarea.actionLabel || 'Ver Plan'} &rarr;
                  </button>
                `;
              } else {
                actionBtn = `
                  <a href="https://ips.redsara.es" target="_blank" rel="noopener noreferrer" class="px-3 py-1.5 bg-amber-500 hover:bg-amber-400 text-slate-950 font-black text-xs rounded-xl shadow transition-all shrink-0 flex items-center gap-1">
                    <span>Portal IPS</span>
                    <span>&rarr;</span>
                  </a>
                `;
              }
            } else if (tarea.tipo === 'cloze') {
              actionBtn = `
                <button type="button" onclick="window.app.setTab('literalidad')" class="px-3 py-1.5 bg-indigo-500/20 hover:bg-indigo-500/30 text-indigo-300 border border-indigo-500/40 font-bold text-xs rounded-xl transition-all shrink-0">
                  ${tarea.actionLabel || 'Entrenar'} &rarr;
                </button>
              `;
            } else if (tarea.tipo === 'cifras') {
              actionBtn = `
                <button type="button" onclick="window.app.setTab('cifras')" class="px-3 py-1.5 bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 border border-amber-500/40 font-bold text-xs rounded-xl transition-all shrink-0">
                  ${tarea.actionLabel || '50 Cifras'} &rarr;
                </button>
              `;
            } else if (tarea.tipo === 'estudio') {
              actionBtn = `
                <button type="button" onclick="window.app.setTab('${tarea.actionTab || 'estudio'}')" class="px-3 py-1.5 bg-indigo-500/20 hover:bg-indigo-500/30 text-indigo-300 border border-indigo-500/40 font-bold text-xs rounded-xl transition-all shrink-0">
                  ${tarea.actionLabel || 'Estudiar'} &rarr;
                </button>
              `;
            } else if (tarea.tipo === 'simulacro') {
              actionBtn = `
                <button type="button" onclick="window.app.startNewExam('inedito')" class="px-3 py-1.5 bg-sky-500 hover:bg-sky-400 text-slate-950 font-black text-xs rounded-xl shadow transition-all shrink-0">
                  ${tarea.actionLabel || 'Simulacro'} &rarr;
                </button>
              `;
            } else if (tarea.tipo === 'sprint') {
              actionBtn = `
                <button type="button" onclick="window.app.startNewExam('sprint45')" class="px-3 py-1.5 bg-purple-500/20 hover:bg-purple-500/30 text-purple-300 border border-purple-500/40 font-bold text-xs rounded-xl transition-all shrink-0">
                  Sprint 45' &rarr;
                </button>
              `;
            } else if (tarea.tipo === 'trampas') {
              actionBtn = `
                <button type="button" onclick="window.app.startNewExam('trampas')" class="px-3 py-1.5 bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 border border-amber-500/40 font-bold text-xs rounded-xl transition-all shrink-0">
                  Trampas &rarr;
                </button>
              `;
            } else if (tarea.tipo === 'srs') {
              actionBtn = `
                <button type="button" onclick="window.app.startSRSSession(15)" class="px-3 py-1.5 bg-rose-500/20 hover:bg-rose-500/30 text-rose-300 border border-rose-500/40 font-bold text-xs rounded-xl transition-all shrink-0">
                  ${tarea.actionLabel || 'Tanda 15 SRS'} &rarr;
                </button>
              `;
            } else if (tarea.tipo === 'backup') {
              actionBtn = `
                <button type="button" onclick="window.app.exportProgress()" class="px-3 py-1.5 bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 border border-emerald-500/40 font-bold text-xs rounded-xl transition-all shrink-0">
                  Backup JSON &rarr;
                </button>
              `;
            }

            return `
              <div class="flex items-center justify-between gap-3 p-3 sm:p-3.5 rounded-2xl border transition-all ${
                isDone
                  ? 'bg-emerald-950/20 border-emerald-500/30 text-slate-300'
                  : 'bg-slate-950/70 border-slate-800 hover:border-slate-700 text-white'
              }">
                <div class="flex items-center gap-3 min-w-0">
                  <!-- BOTÓN CHECKBOX MANUAL -->
                  <button type="button" onclick="window.app.toggleMissionTask('${tarea.id}')" class="w-6 h-6 rounded-lg flex items-center justify-center border transition-all shrink-0 cursor-pointer ${
                    isDone
                      ? 'bg-emerald-500 border-emerald-400 text-slate-950 font-black text-xs'
                      : 'border-slate-600 hover:border-sky-400 bg-slate-900 text-transparent'
                  }" title="Marcar/desmarcar manualmente">
                    ✓
                  </button>
                  <div class="min-w-0 space-y-0.5">
                    <p class="text-xs sm:text-sm font-semibold truncate sm:whitespace-normal ${isDone ? 'line-through text-slate-400' : ''}">
                      ${tarea.desc}
                    </p>
                    <div class="text-[11px] font-mono ${isDone ? 'text-emerald-400' : 'text-slate-400'}">
                      Progreso: ${tarea.actual} / ${tarea.meta}
                    </div>
                  </div>
                </div>

                <div class="flex items-center gap-2 shrink-0">
                  ${actionBtn}
                </div>
              </div>
            `;
          }).join('')}
        </div>
      </div>
    `;
  }

  // =========================================================================
  // MÓDULO 1: DASHBOARD / INICIO
  // =========================================================================
  renderStreakMiniCalendar() {
    const todayKey = getMadridDateKey();
    const days = [];
    const dayNames = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];

    // Ventana de 7 días consecutivos terminando en el día de hoy
    for (let i = 6; i >= 0; i--) {
      const d = new Date();
      d.setDate(d.getDate() - i);
      const key = getMadridDateKey(d);
      const dayName = dayNames[d.getDay()];
      const isToday = key === todayKey;
      const act = (this.dailyActivity && this.dailyActivity[key]) || null;
      const hasCompleted = Boolean(act && (act.testsCompleted > 0 || act.questionsAnswered > 0));
      days.push({ key, dayName, isToday, hasCompleted, dateNum: d.getDate() });
    }

    return `
      <!-- RACHA DIARIA Y MINI-CALENDARIO 7 DÍAS -->
      <div class="bg-gradient-to-r from-slate-900 via-slate-800 to-slate-900 border border-amber-500/30 rounded-2xl p-4 sm:p-5 shadow-lg flex flex-col md:flex-row items-center justify-between gap-4">
        <div class="flex items-center gap-3">
          <div class="w-12 h-12 rounded-2xl bg-amber-500/20 border border-amber-500/40 flex items-center justify-center text-2xl shadow-inner shrink-0">
            🔥
          </div>
          <div>
            <div class="flex items-center gap-2">
              <span class="text-sm font-black text-white uppercase tracking-wider">Racha Diaria Activa</span>
              <span class="px-2.5 py-0.5 rounded text-xs font-black bg-amber-500 text-slate-950">
                ${this.streak || 0} ${(this.streak || 0) === 1 ? 'DÍA' : 'DÍAS'}
              </span>
            </div>
            <p class="text-xs text-slate-400 mt-0.5">
              ${(this.streak || 0) > 0 
                ? (this.lastActiveDate === todayKey ? '¡Objetivo de hoy cumplido! Mantén tu racha mañana.' : 'Completa cualquier test hoy para mantener tu racha activa.') 
                : 'Completa tu primer test hoy para iniciar tu racha de constancia hacia el 19-D.'}
            </p>
          </div>
        </div>

        <!-- Mini-Calendario 7 Días -->
        <div class="flex items-center gap-1.5 sm:gap-2">
          ${days.map(d => `
            <div class="flex flex-col items-center gap-1">
              <span class="text-[10px] font-mono font-bold ${d.isToday ? 'text-amber-400 font-extrabold' : 'text-slate-500'}">
                ${d.dayName}
              </span>
              <div class="w-8 h-8 sm:w-9 sm:h-9 rounded-xl flex items-center justify-center text-xs font-bold transition-all border ${
                d.hasCompleted
                  ? 'bg-amber-500/25 border-amber-500 text-amber-300 shadow-sm shadow-amber-500/20'
                  : d.isToday
                    ? 'bg-slate-950 border-amber-500/60 text-slate-400 ring-2 ring-amber-500/30'
                    : 'bg-slate-950/60 border-slate-800 text-slate-600'
              }" title="${d.key}: ${d.hasCompleted ? 'Completado' : 'Sin actividad'}">
                ${d.hasCompleted ? '🔥' : d.dateNum}
              </div>
            </div>
          `).join('')}
        </div>
      </div>
    `;
  }

  renderDashboard() {
    const metrics = calculateDashboardMetrics(this.examHistory);
    const readiness = calculateReadinessMetrics(this.examHistory, this.allQuestions || this.questionBank, {
      srsVault: this.srsVault,
      failedQuestionsSet: this.failedQuestions,
      seenQuestionIds: this.getSeenQuestionIds()
    });
    const mediaPuntosOficial = metrics.oficialCount > 0 ? metrics.mediaOficial : null;
    const pctOficialAprobado = metrics.pctOficialAprobado;

    // Cálculo del Countdown Dual
    const now = new Date();
    const examDate = new Date('2026-12-19T10:00:00+01:00');
    const ipsDate = new Date('2026-10-19T23:59:59+02:00');

    const diffExamMs = Math.max(0, examDate.getTime() - now.getTime());
    const examDays = Math.floor(diffExamMs / (1000 * 60 * 60 * 24));
    const examHours = Math.floor((diffExamMs % (1000 * 60 * 60 * 24)) / (1000 * 60 * 60));
    const examMins = Math.floor((diffExamMs % (1000 * 60 * 60)) / (1000 * 60));

    const diffIpsMs = Math.max(0, ipsDate.getTime() - now.getTime());
    const ipsDays = Math.floor(diffIpsMs / (1000 * 60 * 60 * 24));
    const ipsHours = Math.floor((diffIpsMs % (1000 * 60 * 60 * 24)) / (1000 * 60 * 60));

    const schedule = this.getCurrentScheduleBlock();
    const blockAcc = this.calculateBlockAccuracies();
    const topicStats = this.calculateTopicStats();

    // Bóveda SRS: pendientes hoy
    const srsPendingCount = this.getPendingSRSItems ? this.getPendingSRSItems().length : 0;
    const srsTotalCount = Object.keys(this.srsVault || {}).length;

    return `
      <div class="space-y-8 animate-fadeIn">
        <!-- BANNER DE ALERTA ADMINISTRATIVA IPS MURCIA (HASTA 19/10/2026) -->
        ${diffIpsMs > 0 ? `
          <div class="bg-gradient-to-r from-amber-950/80 via-slate-900 to-amber-950/60 border border-amber-500/50 rounded-2xl p-4 sm:p-5 shadow-lg flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
            <div class="flex items-start gap-3">
              <span class="text-2xl shrink-0 animate-bounce">🚨</span>
              <div class="space-y-0.5">
                <div class="flex items-center gap-2">
                  <span class="text-xs font-black uppercase tracking-wider text-amber-400 bg-amber-500/20 px-2 py-0.5 rounded border border-amber-500/40">
                    Trámite Administrativo Crítico
                  </span>
                  <span class="text-xs text-amber-300/80 font-mono font-bold">
                    Quedan ${ipsDays}d ${ipsHours}h
                  </span>
                </div>
                <h4 class="text-sm sm:text-base font-bold text-white">
                  Verificación de Cambio de Sede a Murcia en IPS
                </h4>
                <p class="text-xs text-slate-300 leading-relaxed">
                  Plazo perentorio hasta el <strong>19 de octubre de 2026 a las 23:59:59</strong> para comprobar que tu solicitud figura con sede de examen en Murcia.
                </p>
              </div>
            </div>
            <a href="https://ips.redsara.es" target="_blank" rel="noopener noreferrer" class="px-4 py-2 bg-amber-500 hover:bg-amber-400 text-slate-950 font-black text-xs rounded-xl shadow transition-all shrink-0 flex items-center gap-1.5 self-end sm:self-auto">
              <span>Portal IPS</span>
              <span>&rarr;</span>
            </a>
          </div>
        ` : `
          <div class="bg-slate-900/80 border border-slate-800 rounded-2xl p-3.5 flex items-center justify-between gap-3 text-xs text-slate-400">
            <span class="flex items-center gap-2">
              <span class="text-emerald-400">✓</span>
              <span>Sede de Examen asignada: <strong>Murcia</strong> &bull; Turno Libre (40 plazas)</span>
            </span>
            <span class="font-mono text-slate-500">19/12/2026</span>
          </div>
        `}

        <!-- PERFIL PERSONALIZADO DE IVÁN -->
        <div class="bg-gradient-to-r from-slate-900 via-slate-800 to-slate-900 border border-sky-500/40 rounded-2xl p-4 sm:p-5 shadow-xl flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
          <div class="flex items-center gap-3">
            <div class="w-12 h-12 rounded-2xl bg-gradient-to-tr from-sky-500 to-indigo-600 flex items-center justify-center text-2xl shadow-lg shadow-sky-500/20 shrink-0">
              👤
            </div>
            <div>
              <div class="flex items-center gap-2">
                <span class="text-sm sm:text-base font-black text-white">Opositor: Iván</span>
                <span class="px-2 py-0.5 rounded text-[10px] font-extrabold bg-sky-500/20 text-sky-300 border border-sky-500/30 uppercase">
                  19-D Murcia
                </span>
              </div>
              <p class="text-xs text-slate-400 mt-0.5">
                ${metrics.totalExams > 0 ? `${metrics.totalExams} pruebas registradas &bull; Bóveda SRS: ${srsTotalCount} fallos &bull; Día 1: ${this.planChecklist[1] ? 'Completado ✓' : 'Pendiente'}` : 'Sin datos locales en este navegador. Haz clic para sincronizar tus exámenes y fallos.'}
              </p>
            </div>
          </div>
          <button
            onclick="window.app.loadIvanProfile()"
            class="px-4 py-2 bg-sky-500 hover:bg-sky-400 active:scale-95 text-slate-950 font-black text-xs rounded-xl shadow-md transition-all flex items-center gap-1.5 self-end sm:self-auto shrink-0">
            <span>⚡</span>
            <span>Cargar Datos de Iván (Restaurar)</span>
          </button>
        </div>

        <!-- RACHA DIARIA Y MINI-CALENDARIO DE 7 DÍAS -->
        ${this.renderStreakMiniCalendar()}

        <!-- ALERTA DE EXAMEN EN CURSO EN DASHBOARD -->
        ${(() => {
          try {
            const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(STORAGE_KEYS.ACTIVE_EXAM) : null;
            if (!raw) return '';
            const act = JSON.parse(raw);
            if (!act || !act.questions || act.questions.length === 0) return '';
            const ans = Object.keys(act.userAnswers || {}).length;
            const tot = act.questions.length;
            const mins = Math.floor((act.timeRemaining || 0) / 60);
            return `
              <div class="bg-gradient-to-r from-amber-950/70 via-slate-900 to-amber-950/50 border-2 border-amber-500/50 rounded-2xl p-4 sm:p-5 shadow-xl flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 animate-fadeIn">
                <div class="flex items-center gap-3">
                  <span class="text-3xl shrink-0">⏳</span>
                  <div class="space-y-0.5">
                    <div class="flex items-center gap-2">
                      <span class="text-xs font-black uppercase text-amber-400 bg-amber-500/20 px-2 py-0.5 rounded border border-amber-500/40">
                        Examen en Curso
                      </span>
                      <span class="text-xs text-slate-400 font-mono">Modo: ${act.mode}</span>
                    </div>
                    <p class="text-xs sm:text-sm text-slate-200">
                      Tienes un intento pausado con <strong>${ans} de ${tot}</strong> preguntas contestadas (${mins} min restantes).
                    </p>
                  </div>
                </div>
                <div class="flex items-center gap-2 self-end sm:self-auto shrink-0">
                  <button onclick="window.app.restoreActiveExam()" class="px-4 py-2 bg-amber-500 hover:bg-amber-400 active:scale-95 text-slate-950 font-black text-xs rounded-xl shadow transition-all flex items-center gap-1.5">
                    <span>▶️</span> Reanudar Examen
                  </button>
                  <button onclick="window.app.discardActiveExam()" class="px-3 py-2 bg-slate-800 hover:bg-rose-900/60 text-slate-400 hover:text-rose-300 font-bold text-xs rounded-xl border border-slate-700 transition-all">
                    Descartar
                  </button>
                </div>
              </div>
            `;
          } catch (e) {
            return '';
          }
        })()}

        <!-- HERO CARD DE CONVOCATORIA CON COUNTDOWN DUAL -->
        <div class="relative overflow-hidden bg-gradient-to-br from-slate-900 via-slate-800 to-sky-950 border border-slate-700/60 rounded-3xl p-6 sm:p-10 shadow-2xl">
          <div class="absolute -right-10 -bottom-10 opacity-10 text-9xl select-none pointer-events-none">⚔️</div>
          <div class="max-w-3xl space-y-4">
            <div class="flex flex-wrap items-center gap-2">
              <span class="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold uppercase bg-sky-500/10 text-sky-400 border border-sky-500/30">
                <span class="w-2 h-2 rounded-full bg-sky-400 animate-pulse"></span>
                Subsecretaría de Defensa &bull; Grupo E1 Servicios Administrativos
              </span>
              <span class="inline-flex items-center gap-1 px-3 py-1 rounded-full text-xs font-bold uppercase bg-emerald-500/10 text-emerald-400 border border-emerald-500/30">
                📍 Sede Murcia Confirmada
              </span>
            </div>

            <h1 class="text-3xl sm:text-5xl font-black text-white tracking-tight leading-tight">
              Misión Administración <span class="text-transparent bg-clip-text bg-gradient-to-r from-sky-400 to-indigo-300">Defensa</span>
            </h1>

            <p class="text-slate-300 text-sm sm:text-base leading-relaxed">
              Sistema de alto rendimiento para asegurar tu plaza el <strong>19 de diciembre de 2026 a las 10:00</strong>. Entrenamiento estricto con Valor Esperado (EV), Bóveda Leitner SRS y ponderación <strong>33,3% Común (20 preg.) / 66,7% Específico (40 preg.)</strong>.
            </p>

            <!-- CONTADOR REGRESIVO DUAL AL EXAMEN OFICIAL -->
            <div class="pt-2">
              <div class="text-xs text-sky-400 font-bold uppercase tracking-wider mb-2 flex items-center gap-1.5">
                <span>⏱️</span> Cuenta Regresiva para el Examen Oficial (Murcia):
              </div>
              <div class="grid grid-cols-3 sm:grid-cols-4 gap-2.5 max-w-lg">
                <div class="bg-slate-950/80 border border-sky-500/30 rounded-2xl p-3 text-center">
                  <div class="text-2xl sm:text-3xl font-black text-white font-mono">${examDays}</div>
                  <div class="text-[10px] uppercase font-bold text-slate-400 mt-0.5">Días</div>
                </div>
                <div class="bg-slate-950/80 border border-sky-500/30 rounded-2xl p-3 text-center">
                  <div class="text-2xl sm:text-3xl font-black text-white font-mono">${examHours}</div>
                  <div class="text-[10px] uppercase font-bold text-slate-400 mt-0.5">Horas</div>
                </div>
                <div class="bg-slate-950/80 border border-sky-500/30 rounded-2xl p-3 text-center">
                  <div class="text-2xl sm:text-3xl font-black text-white font-mono">${examMins}</div>
                  <div class="text-[10px] uppercase font-bold text-slate-400 mt-0.5">Minutos</div>
                </div>
                <div class="bg-slate-950/80 border border-emerald-500/30 rounded-2xl p-3 text-center col-span-3 sm:col-span-1">
                  <div class="text-base sm:text-lg font-black text-emerald-400 font-mono">10:00</div>
                  <div class="text-[10px] uppercase font-bold text-slate-400 mt-0.5">Murcia</div>
                </div>
              </div>
            </div>

            <div class="pt-4 flex flex-wrap gap-3">
              <button onclick="window.app.setTab('plan')" class="px-6 py-3.5 bg-emerald-500 hover:bg-emerald-400 active:scale-95 text-slate-950 font-black rounded-xl shadow-lg shadow-emerald-500/25 transition-all flex items-center gap-2 text-sm sm:text-base">
                <span>📅</span> Sprint Final 8D (11–18 Dic)
              </button>
              <button onclick="window.app.startNewExam('fugas:30')" class="px-5 py-3.5 bg-rose-500 hover:bg-rose-400 active:scale-95 text-slate-950 font-black rounded-xl shadow-lg shadow-rose-500/20 transition-all flex items-center gap-2 text-sm">
                <span>🎯</span> Sprint Fugas (T2·T8·T1·T3)
              </button>
              <button onclick="window.app.startNewExam('inedito')" class="px-5 py-3.5 bg-sky-500 hover:bg-sky-400 active:scale-95 text-slate-950 font-extrabold rounded-xl shadow-lg shadow-sky-500/20 transition-all flex items-center gap-2 text-sm">
                <span>🎖️</span> Simulacro Inédito (60+6)
              </button>
              <button onclick="window.app.startSRSSession(15)" class="px-5 py-3.5 bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 font-bold rounded-xl border border-amber-500/40 transition-all text-sm flex items-center gap-2">
                <span>🗄️</span> Bóveda SRS (${srsPendingCount} pendientes)
              </button>
            </div>
          </div>
        </div>

        <!-- TARJETA INTERACTIVA DE MISIÓN DIARIA EN CURSO -->
        ${this.renderDailyMissionCard()}

        <!-- WIDGET DINÁMICO: QUÉ TOCA AHORA (PLANIFICADOR SEMANAL) -->
        <div class="bg-gradient-to-r from-slate-900 via-slate-900 to-indigo-950/50 border border-slate-800 rounded-3xl p-6 sm:p-7 shadow-xl space-y-4">
          <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div class="flex items-center gap-2.5">
              <span class="text-xl">🧭</span>
              <div>
                <span class="text-[11px] font-black uppercase tracking-wider text-slate-400">Planificador Táctico Inteligente</span>
                <h3 class="text-lg font-bold text-white">¿Qué toca hacer ahora mismo?</h3>
              </div>
            </div>
            <span class="text-xs px-3 py-1 rounded-full font-extrabold uppercase border ${schedule.badgeClass} self-start sm:self-auto">
              ${schedule.badge}
            </span>
          </div>

          <div class="bg-slate-950/80 border border-slate-800/80 rounded-2xl p-4 sm:p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div class="space-y-1">
              <h4 class="text-base font-bold text-white flex items-center gap-2">
                <span>▶️</span> ${schedule.title}
              </h4>
              <p class="text-xs sm:text-sm text-slate-300 max-w-2xl leading-relaxed">
                ${schedule.description}
              </p>
              <div class="text-[11px] text-slate-400 pt-1 flex items-center gap-2 font-mono">
                <span class="text-sky-400 font-bold">A continuación:</span>
                <span>${schedule.nextAction}</span>
              </div>
            </div>

            <button onclick="${schedule.actionCall}" class="px-5 py-3 bg-sky-500 hover:bg-sky-400 active:scale-95 text-slate-950 font-black text-xs sm:text-sm rounded-xl shadow transition-all shrink-0 flex items-center justify-center gap-2">
              <span>⚡</span> ${schedule.actionText}
            </button>
          </div>
        </div>

        <!-- PANEL DE PREPARACIÓN REAL Y AUDITORÍA PSICOMÉTRICA (COACH E1) -->
        <div class="space-y-4">
          <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <span class="text-[11px] font-black uppercase tracking-wider text-sky-400">Diagnóstico Psicométrico Objetivo</span>
              <h3 class="text-lg font-bold text-white flex items-center gap-2">
                <span>📊</span> Panel de Preparación Real (Corte vs Plaza)
              </h3>
            </div>
            <span class="text-xs text-slate-400 font-mono">
              Meta: 3 simulacros inéditos &ge; 42.00 netos en &le; 60 min
            </span>
          </div>

          <!-- BANNER DE ESTADO COMPETITIVO SEGÚN SIMULACROS INÉDITOS / OFICIALES -->
          <div class="p-5 rounded-3xl border ${
            readiness.readinessLevel === 'PLAZA_BLINDADA'
              ? 'bg-gradient-to-r from-emerald-950/80 via-slate-900 to-emerald-950/60 border-emerald-500 shadow-emerald-500/10'
              : readiness.readinessLevel === 'ZONA_PLAZA'
                ? 'bg-gradient-to-r from-sky-950/80 via-slate-900 to-sky-950/60 border-sky-500/60 shadow-sky-500/10'
                : readiness.readinessLevel === 'ZONA_CORTE'
                  ? 'bg-gradient-to-r from-amber-950/80 via-slate-900 to-amber-950/60 border-amber-500/60 shadow-amber-500/10'
                  : readiness.readinessLevel === 'EN_RIESGO'
                    ? 'bg-gradient-to-r from-rose-950/80 via-slate-900 to-rose-950/60 border-rose-500/60 shadow-rose-500/10'
                    : 'bg-slate-900/80 border-slate-800'
          } shadow-xl flex flex-col md:flex-row items-start md:items-center justify-between gap-5 animate-fadeIn">
            <div class="space-y-1.5">
              <div class="flex flex-wrap items-center gap-2">
                <span class="px-2.5 py-0.5 rounded-full text-xs font-black uppercase ${
                  readiness.readinessLevel === 'PLAZA_BLINDADA'
                    ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                    : readiness.readinessLevel === 'ZONA_PLAZA'
                      ? 'bg-sky-500/20 text-sky-300 border border-sky-500/40'
                      : readiness.readinessLevel === 'ZONA_CORTE'
                        ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                        : readiness.readinessLevel === 'EN_RIESGO'
                          ? 'bg-rose-500/20 text-rose-300 border border-rose-500/40'
                          : 'bg-slate-800 text-slate-400 border border-slate-700'
                }">
                  ${
                    readiness.readinessLevel === 'PLAZA_BLINDADA' ? '🏆 PLAZA BLINDADA' :
                    readiness.readinessLevel === 'ZONA_PLAZA' ? '🎯 ZONA DE PLAZA DIRECTA' :
                    readiness.readinessLevel === 'ZONA_CORTE' ? '⚠️ ZONA DE CORTE (SIN MARGEN)' :
                    readiness.readinessLevel === 'EN_RIESGO' ? '🚨 EN RIESGO DE ELIMINACIÓN' :
                    'ℹ️ PENDIENTE DE PRIMER SIMULACRO'
                  }
                </span>
                <span class="text-xs text-slate-300 font-mono">
                  Racha &ge; 42 netos: <strong>${readiness.consecutiveAbove42} de 3</strong>
                </span>
              </div>
              <p class="text-xs sm:text-sm text-slate-200 max-w-2xl leading-relaxed">
                ${readiness.readinessSummary}
              </p>
            </div>

            <button
              onclick="window.app.startNewExam('inedito')"
              class="px-5 py-3 bg-emerald-500 hover:bg-emerald-400 active:scale-95 text-slate-950 font-black text-xs sm:text-sm rounded-xl shadow-lg shadow-emerald-500/20 transition-all shrink-0 flex items-center gap-2 self-end md:self-auto">
              <span>🎖️</span>
              <span>Lanzar Simulacro Inédito</span>
              <span>&rarr;</span>
            </button>
          </div>

          <!-- 4 TARJETAS DE PREPARACIÓN REAL -->
          <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <!-- 1. MEDIANA ÚLTIMOS 5 SIMULACROS -->
            <div class="bg-slate-900/80 border border-slate-800 rounded-2xl p-5 shadow-sm">
              <div class="flex items-center justify-between text-slate-400 text-xs font-semibold uppercase">
                <span>Mediana Últimos 5</span>
                <span>/ 60 netos</span>
              </div>
              <div class="text-2xl sm:text-3xl font-black ${
                readiness.medianScore !== null && readiness.medianScore >= 42 ? 'text-emerald-400' :
                readiness.medianScore !== null && readiness.medianScore >= 30 ? 'text-amber-400' :
                readiness.medianScore !== null ? 'text-rose-400' : 'text-slate-500'
              } mt-1">
                ${readiness.medianScore !== null ? `${readiness.medianScore}` : '—'}
              </div>
              <div class="text-xs text-slate-400 mt-1">
                ${readiness.recentMocks.length > 0 
                  ? `Peor: ${readiness.worstScore} &bull; Mejor: ${readiness.bestScore}` 
                  : 'Sin simulacros oficiales'}
              </div>
            </div>

            <!-- 2. BLOQUE ESPECÍFICO (66,7% PONDERACIÓN) -->
            <div class="bg-slate-900/80 border ${readiness.blockAccuracies.descompensado ? 'border-rose-500/50 bg-rose-950/10' : 'border-slate-800'} rounded-2xl p-5 shadow-sm">
              <div class="flex items-center justify-between text-slate-400 text-xs font-semibold uppercase">
                <span>Específico (66,7%)</span>
                <span>Temas 5 a 10</span>
              </div>
              <div class="text-2xl sm:text-3xl font-black ${
                readiness.blockAccuracies.especifico.pct !== null && readiness.blockAccuracies.especifico.pct >= 65 ? 'text-emerald-400' :
                readiness.blockAccuracies.especifico.pct !== null ? 'text-rose-400' : 'text-slate-500'
              } mt-1">
                ${readiness.blockAccuracies.especifico.pct !== null ? `${readiness.blockAccuracies.especifico.pct}%` : '—'}
              </div>
              <div class="text-xs ${readiness.blockAccuracies.descompensado ? 'text-rose-300 font-bold' : 'text-slate-400'} mt-1">
                ${readiness.blockAccuracies.especifico.total > 0 
                  ? `${readiness.blockAccuracies.especifico.net} pts netos (${readiness.blockAccuracies.especifico.correct}/${readiness.blockAccuracies.especifico.total})` 
                  : 'Sin preguntas contestadas'}
              </div>
            </div>

            <!-- 3. BANCO INÉDITO VS MEMORIZADO -->
            <div class="bg-slate-900/80 border border-slate-800 rounded-2xl p-5 shadow-sm cursor-pointer hover:border-emerald-500/50 transition-colors" onclick="window.app.startNewExam('inedito')">
              <div class="flex items-center justify-between text-slate-400 text-xs font-semibold uppercase">
                <span>Banco Inédito</span>
                <span class="text-emerald-400 font-bold">${readiness.bankCoverage.unseenCount} nuevas</span>
              </div>
              <div class="text-2xl sm:text-3xl font-black text-white mt-1">
                ${readiness.bankCoverage.pctUnseen}% <span class="text-xs font-normal text-slate-400">inédito</span>
              </div>
              <div class="text-xs text-emerald-400 mt-1 font-bold">
                ${readiness.bankCoverage.unseenComun} com. / ${readiness.bankCoverage.unseenEsp} esp. nunca vistas
              </div>
            </div>

            <!-- 4. CALIBRACIÓN DE CERTEZA -->
            <div class="bg-slate-900/80 border border-slate-800 rounded-2xl p-5 shadow-sm">
              <div class="flex items-center justify-between text-slate-400 text-xs font-semibold uppercase">
                <span>Calibración [Segura]</span>
                <span>Objetivo &ge; 85%</span>
              </div>
              <div class="text-2xl sm:text-3xl font-black ${
                readiness.calibration.segura.accuracyPct !== null && readiness.calibration.segura.accuracyPct >= 85 ? 'text-emerald-400' :
                readiness.calibration.segura.accuracyPct !== null ? 'text-amber-400' : 'text-slate-500'
              } mt-1">
                ${readiness.calibration.segura.accuracyPct !== null ? `${readiness.calibration.segura.accuracyPct}%` : '—'}
              </div>
              <div class="text-xs text-slate-400 mt-1">
                ${readiness.calibration.segura.status === 'dunning_kruger' 
                  ? '⚠️ Exceso de confianza (fallas seguras)' 
                  : readiness.calibration.segura.total > 0 ? `✓ Certeza fiable (${readiness.calibration.segura.correct}/${readiness.calibration.segura.total})` : 'Sin datos de calibración'}
              </div>
            </div>
          </div>

          <!-- HISTORIAL DE LOS ÚLTIMOS 5 SIMULACROS OFICIALES -->
          ${readiness.recentMocks.length > 0 ? `
            <div class="bg-slate-900/60 border border-slate-800 rounded-2xl p-4 sm:p-5 space-y-3">
              <div class="flex items-center justify-between text-xs text-slate-400 font-semibold uppercase">
                <span>Historial de Simulacros Oficiales Recientes (Últimos ${readiness.recentMocks.length})</span>
                <span>Corte: 30.00 | Plaza: &ge; 42.00</span>
              </div>
              <div class="overflow-x-auto">
                <table class="w-full text-left text-xs">
                  <thead>
                    <tr class="border-b border-slate-800 text-slate-400">
                      <th class="pb-2 font-bold">Fecha</th>
                      <th class="pb-2 font-bold">Modalidad</th>
                      <th class="pb-2 font-bold text-center">Nota Neta</th>
                      <th class="pb-2 font-bold text-center">Común / Espec.</th>
                      <th class="pb-2 font-bold text-center">Tiempo</th>
                      <th class="pb-2 font-bold text-right">Diagnóstico</th>
                    </tr>
                  </thead>
                  <tbody class="divide-y divide-slate-800/60">
                    ${readiness.recentMocks.map(m => {
                      const net = typeof m.netScore === 'number' ? m.netScore : 0;
                      const isPlaza = net >= 42.00;
                      const isPass = net >= 30.00;
                      const modeLabel = m.mode === 'inedito' ? '🎖️ Inédito' :
                                        m.mode === 'oficial_age_2025' ? '🏛️ AGE 2025' :
                                        m.mode === 'oficial_defensa_2025' ? '⚔️ Defensa 2025' :
                                        m.mode === 'evaluacion_final' ? '🔒 Eval. Final' : '🎲 General';
                      const mins = Math.floor((m.timeSpentSecs || 0) / 60);
                      const secs = (m.timeSpentSecs || 0) % 60;
                      const timeStr = m.timeSpentSecs ? `${mins}m ${secs}s` : '—';
                      const comNet = m.blockScores?.comun?.net !== undefined ? `${m.blockScores.comun.net}` : '—';
                      const espNet = m.blockScores?.especifico?.net !== undefined ? `${m.blockScores.especifico.net}` : '—';

                      return `
                        <tr>
                          <td class="py-2.5 font-mono text-slate-300">${m.date || 'Reciente'}</td>
                          <td class="py-2.5 font-bold text-white">${modeLabel}</td>
                          <td class="py-2.5 text-center font-mono font-black text-sm ${isPlaza ? 'text-emerald-400' : isPass ? 'text-amber-400' : 'text-rose-400'}">
                            ${net.toFixed(2)}
                          </td>
                          <td class="py-2.5 text-center font-mono text-slate-400">
                            ${comNet} / ${espNet}
                          </td>
                          <td class="py-2.5 text-center font-mono text-slate-400">${timeStr}</td>
                          <td class="py-2.5 text-right">
                            <span class="px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                              isPlaza ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30' :
                              isPass ? 'bg-amber-500/20 text-amber-300 border border-amber-500/30' :
                              'bg-rose-500/20 text-rose-300 border border-rose-500/30'
                            }">
                              ${isPlaza ? 'Zona Plaza' : isPass ? 'Apto (Sin Margen)' : 'No Apto'}
                            </span>
                          </td>
                        </tr>
                      `;
                    }).join('')}
                  </tbody>
                </table>
              </div>
            </div>
          ` : ''}
        </div>

        <!-- MAPA DE CALOR INTERACTIVO POR TEMAS (1 AL 10) -->
        <div class="space-y-4">
          <div class="flex items-center justify-between">
            <h3 class="text-lg font-bold text-white flex items-center gap-2">
              <span>🗺️</span> Mapa de Calor y Dominio por Temas (T1 al T10)
            </h3>
            <span class="text-xs text-slate-400">Pulsa cualquier tema para lanzar su test</span>
          </div>

          <div class="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
            ${this.syllabus.map(t => {
              const st = topicStats[t.id] || { answered: 0, correct: 0 };
              const pct = st.answered > 0 ? Math.round((st.correct / st.answered) * 100) : null;
              const isCommon = t.id <= 4;
              const colorClass = pct === null 
                ? 'border-slate-800 bg-slate-950/60 text-slate-500' 
                : pct >= 75 
                  ? 'border-emerald-500/40 bg-emerald-950/20 text-emerald-400'
                  : pct >= 50 
                    ? 'border-amber-500/40 bg-amber-950/20 text-amber-400'
                    : 'border-rose-500/40 bg-rose-950/20 text-rose-400';

              const badgeText = pct === null ? 'Sin datos' : `${pct}% (${st.correct}/${st.answered})`;

              return `
                <div onclick="window.app.startTopicQuiz(${t.id})" class="cursor-pointer border rounded-2xl p-4 transition-all hover:scale-[1.02] hover:shadow-lg flex flex-col justify-between gap-3 ${colorClass}">
                  <div class="space-y-1">
                    <div class="flex items-center justify-between gap-1">
                      <span class="text-[10px] font-black uppercase px-1.5 py-0.5 rounded ${isCommon ? 'bg-indigo-500/20 text-indigo-300' : 'bg-emerald-500/20 text-emerald-300'}">
                        ${isCommon ? 'Común (33,3%)' : 'Espec. (66,7%)'}
                      </span>
                      <span class="text-base">${t.icon || '📄'}</span>
                    </div>
                    <div class="text-xs font-bold text-white leading-snug line-clamp-2">
                      ${t.shortTitle || t.title}
                    </div>
                  </div>

                  <div class="pt-2 border-t border-slate-800/80 flex items-center justify-between text-[11px] font-mono">
                    <span class="font-bold">${badgeText}</span>
                    <span class="text-xs">&rarr;</span>
                  </div>
                </div>
              `;
            }).join('')}
          </div>
        </div>

        <!-- 4 ACCESOS RÁPIDOS A MODOS TÁCTICOS -->
        <div class="space-y-4">
          <div class="flex items-center justify-between">
            <h3 class="text-lg font-bold text-white flex items-center gap-2">
              <span>🎯</span> Baterías de Test con Valor Esperado (EV)
            </h3>
            <span class="text-xs text-slate-400">Modalidades optimizadas</span>
          </div>

          <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <!-- MODO 1: SIMULACRO OFICIAL INÉDITO -->
            <div onclick="window.app.startNewExam('inedito')" class="group cursor-pointer bg-slate-900/70 hover:bg-slate-800/90 border border-slate-800 hover:border-emerald-500/50 rounded-2xl p-6 transition-all shadow-md hover:-translate-y-1">
              <div class="w-12 h-12 rounded-xl bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 flex items-center justify-center text-2xl mb-4 group-hover:bg-emerald-500 group-hover:text-slate-950 transition-colors">
                🎖️
              </div>
              <h3 class="text-base font-bold text-white mb-1">Simulacro Oficial Inédito</h3>
              <p class="text-xs text-slate-400 mb-4 leading-relaxed">
                60 ord. + 6 reservas (60 min). 20 comunes + 40 específicas con preguntas nunca vistas para diagnóstico 100% real.
              </p>
              <span class="text-xs font-bold text-emerald-400 flex items-center gap-1">Lanzar Inédito &rarr;</span>
            </div>

            <!-- MODO 2: SPRINT 45' -->
            <div onclick="window.app.startNewExam('sprint45')" class="group cursor-pointer bg-slate-900/70 hover:bg-slate-800/90 border border-slate-800 hover:border-indigo-500/50 rounded-2xl p-6 transition-all shadow-md hover:-translate-y-1">
              <div class="w-12 h-12 rounded-xl bg-indigo-500/10 text-indigo-400 border border-indigo-500/20 flex items-center justify-center text-2xl mb-4 group-hover:bg-indigo-500 group-hover:text-slate-950 transition-colors">
                ⚡
              </div>
              <h3 class="text-base font-bold text-white mb-1">Sprint 45' Táctico</h3>
              <p class="text-xs text-slate-400 mb-4 leading-relaxed">
                45 preguntas (15 comunes + 30 específicas, 45 min). Entrenamiento intensivo de ritmo para no consumir tiempo.
              </p>
              <span class="text-xs font-bold text-indigo-400 flex items-center gap-1">Iniciar Sprint &rarr;</span>
            </div>

            <!-- MODO 3: CAZA-TRAMPAS -->
            <div onclick="window.app.startNewExam('trampas')" class="group cursor-pointer bg-slate-900/70 hover:bg-slate-800/90 border border-slate-800 hover:border-amber-500/50 rounded-2xl p-6 transition-all shadow-md hover:-translate-y-1">
              <div class="w-12 h-12 rounded-xl bg-amber-500/10 text-amber-400 border border-amber-500/20 flex items-center justify-center text-2xl mb-4 group-hover:bg-amber-500 group-hover:text-slate-950 transition-colors">
                🪤
              </div>
              <h3 class="text-base font-bold text-white mb-1">Caza-Trampas (20q)</h3>
              <p class="text-xs text-slate-400 mb-4 leading-relaxed">
                20 preguntas con trampas clásicas ("15 días", E0 vs E1/E2, dobles sobres, órganos directivos, PRL).
              </p>
              <span class="text-xs font-bold text-amber-400 flex items-center gap-1">Cazar Trampas &rarr;</span>
            </div>

            <!-- MODO 4: LIMPIEZA SRS -->
            <div onclick="window.app.startSRSSession()" class="group cursor-pointer bg-slate-900/70 hover:bg-slate-800/90 border border-slate-800 hover:border-rose-500/50 rounded-2xl p-6 transition-all shadow-md hover:-translate-y-1">
              <div class="w-12 h-12 rounded-xl bg-rose-500/10 text-rose-400 border border-rose-500/20 flex items-center justify-center text-2xl mb-4 group-hover:bg-rose-500 group-hover:text-slate-950 transition-colors">
                🗄️
              </div>
              <div class="flex items-center justify-between mb-1">
                <h3 class="text-base font-bold text-white">Limpieza Bóveda SRS</h3>
                <span class="px-2 py-0.5 rounded-full text-xs font-bold ${srsPendingCount > 0 ? 'bg-rose-500/20 text-rose-300' : 'bg-slate-800 text-slate-400'}">
                  ${srsPendingCount} hoy
                </span>
              </div>
              <p class="text-xs text-slate-400 mb-4 leading-relaxed">
                Repasa solo los fallos y dudas bloqueados que tocan hoy hasta completar los 3 aciertos seguros en días distintos.
              </p>
              <span class="text-xs font-bold text-rose-400 flex items-center gap-1">Limpiar Bóveda &rarr;</span>
            </div>
          </div>
        </div>

        <!-- PANEL DE COPIA DE SEGURIDAD OFFLINE -->
        <div class="bg-slate-900/90 border border-slate-800 rounded-3xl p-6 sm:p-8 flex flex-col sm:flex-row items-center justify-between gap-6">
          <div class="space-y-1 text-center sm:text-left">
            <h3 class="text-base font-bold text-white flex items-center justify-center sm:justify-start gap-2">
              <span>💾</span> Copia de Seguridad Offline &bull; 1 Clic
            </h3>
            <p class="text-xs text-slate-400 max-w-xl">
              Exporta tu historial, tu Bóveda SRS y tus preguntas personalizadas en un archivo JSON seguro o sincronízalo sin servidores mediante GitHub Gist.
            </p>
          </div>

          <div class="flex flex-wrap items-center gap-3">
            <button onclick="window.app.exportProgress()" class="px-4 py-2.5 bg-slate-800 hover:bg-slate-700 text-white font-bold text-xs rounded-xl border border-slate-700 flex items-center gap-2 shadow">
              <span>📥</span> Descargar Progreso (JSON)
            </button>
            <label class="px-4 py-2.5 bg-sky-500 hover:bg-sky-400 text-slate-950 font-extrabold text-xs rounded-xl shadow cursor-pointer flex items-center gap-2">
              <span>📤</span> Restaurar Copia
              <input type="file" accept=".json,application/json,text/plain" onchange="window.app.importProgress(event)" class="hidden">
            </label>
            <button onclick="window.app.setTab('importador')" class="px-3.5 py-2.5 bg-slate-900 hover:bg-slate-800 text-slate-300 border border-slate-800 font-bold text-xs rounded-xl flex items-center gap-1.5 transition-all">
              <span>⚡ Gist API &rarr;</span>
            </button>
          </div>
        </div>
      </div>
    `;
  }

  // =========================================================================
  // MÓDULO 2: CENTRO DE ESTUDIO Y MANUAL INTERACTIVO
  // =========================================================================
  renderStudyCenter() {
    const activeTopic = this.syllabus.find(t => t.id === this.selectedTopicId) || this.syllabus[0];

    return `
      <div class="space-y-6 animate-fadeIn">
        <!-- HEADER DEL CENTRO DE ESTUDIO -->
        <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-800">
          <div>
            <h1 class="text-2xl sm:text-3xl font-black text-white flex items-center gap-2">
              <span>📖</span> Centro de Estudio Oficial E1
            </h1>
            <p class="text-xs sm:text-sm text-slate-400">
              Programa íntegro de 10 temas: 4 Bloque Común (33%) + 6 Bloque Específico (67%).
            </p>
          </div>

          <!-- SELECTOR DE SUBPESTAÑAS -->
          <div class="inline-flex p-1 bg-slate-900 border border-slate-800 rounded-xl flex-wrap">
            <button onclick="window.app.setStudySubTab('temas')" class="px-3 py-1.5 text-xs font-bold rounded-lg transition-all ${this.studySubTab === 'temas' ? 'bg-sky-500 text-slate-950 shadow' : 'text-slate-400 hover:text-white'}">
              10 Temas Íntegros
            </button>
            <button onclick="window.app.setStudySubTab('cifras')" class="px-3 py-1.5 text-xs font-bold rounded-lg transition-all ${this.studySubTab === 'cifras' ? 'bg-amber-500 text-slate-950 shadow' : 'text-slate-400 hover:text-white'}">
              ⭐ 50 Cifras BOE
            </button>
            <button onclick="window.app.setStudySubTab('trampas')" class="px-3 py-1.5 text-xs font-bold rounded-lg transition-all ${this.studySubTab === 'trampas' ? 'bg-rose-500 text-slate-950 shadow' : 'text-slate-400 hover:text-white'}">
              ⚠️ Control de Trampas
            </button>
            <button onclick="window.app.setStudySubTab('plan')" class="px-3 py-1.5 text-xs font-bold rounded-lg transition-all ${this.studySubTab === 'plan' ? 'bg-emerald-500 text-slate-950 shadow' : 'text-slate-400 hover:text-white'}">
              📅 Sprint Final 8D (11–18 Dic)
            </button>
          </div>
        </div>

        <!-- BARRA DE TÉCNICAS DE ESTUDIO COGNITIVO Y ROTULADOR MNEMOTÉCNICO -->
        <div class="bg-gradient-to-r from-slate-900 via-slate-900 to-slate-950 border border-slate-800 rounded-2xl p-4 shadow-lg space-y-3">
          <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div class="flex items-center gap-2.5">
              <span class="text-2xl">🖍️</span>
              <div>
                <h3 class="text-xs sm:text-sm font-black text-white flex items-center gap-2">
                  <span>Técnica de Subrayado Mnemotécnico Flúor</span>
                  <span class="text-[10px] font-extrabold uppercase px-2 py-0.5 rounded bg-sky-500/10 text-sky-400 border border-sky-500/20">Alto Rendimiento</span>
                </h3>
                <p class="text-[11px] text-slate-400">Codificación cromática neurocognitiva para fijar cifras exactas, plazos y neutralizar trampas del Tribunal</p>
              </div>
            </div>
            <button onclick="window.app.toggleHighlighter()" class="self-start sm:self-auto px-4 py-2 rounded-xl text-xs font-black transition-all flex items-center gap-2 ${this.highlighterEnabled ? 'bg-amber-400 text-slate-950 shadow-md shadow-amber-400/20' : 'bg-slate-800 text-slate-400 hover:text-white border border-slate-700'}">
              <span>${this.highlighterEnabled ? '⚡' : '⚪'}</span>
              <span>${this.highlighterEnabled ? 'Efecto Subrayado: ACTIVADO' : 'Efecto Subrayado: DESACTIVADO'}</span>
            </button>
          </div>

          <!-- LEYENDA CROMÁTICA OFICIAL -->
          <div class="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-800/80 text-[11px] font-bold">
            <span class="subrayado-amarillo px-2.5 py-0.5 rounded flex items-center gap-1">
              <span>🟡</span> <span>Cifras, Plazos & Fechas BOE</span>
            </span>
            <span class="subrayado-cian px-2.5 py-0.5 rounded flex items-center gap-1">
              <span>🔵</span> <span>Leyes & Conceptos Clave</span>
            </span>
            <span class="subrayado-verde px-2.5 py-0.5 rounded flex items-center gap-1">
              <span>🟢</span> <span>Procedimientos & Garantías</span>
            </span>
            <span class="subrayado-rosa px-2.5 py-0.5 rounded flex items-center gap-1">
              <span>🔴</span> <span>Trampas & Prohibiciones</span>
            </span>
            <span class="subrayado-lila px-2.5 py-0.5 rounded flex items-center gap-1">
              <span>🟣</span> <span>Órganos, Mandos & Rangos</span>
            </span>
          </div>
        </div>

        ${this.renderStudyContent(activeTopic)}
      </div>
    `;
  }

  renderStudyContent(activeTopic) {
    if (this.studySubTab === 'cifras') {
      return this.renderCifrasSagradas();
    }
    if (this.studySubTab === 'trampas') {
      return this.renderTrampasExamen();
    }
    if (this.studySubTab === 'plan') {
      return this.renderStudyPlanView();
    }

    // SUBPESTAÑA PRINCIPAL: LOS 10 TEMAS
    return `
      <div class="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <!-- ÍNDICE LATERAL DE LOS 10 TEMAS -->
        <div class="lg:col-span-4 space-y-3">
          <div class="bg-slate-900/90 border border-slate-800 rounded-2xl p-4">
            <div class="text-xs font-bold text-slate-400 uppercase tracking-wider mb-3 px-1 flex items-center justify-between">
              <span>Temario Oficial</span>
              <span class="text-sky-400 font-mono">10 Temas</span>
            </div>

            <!-- BLOQUE COMÚN (33%) -->
            <div class="mb-4">
              <div class="text-[11px] font-extrabold text-indigo-400 uppercase tracking-wider mb-2 px-1 flex items-center justify-between">
                <span>Bloque Común (33,3%)</span>
                <span>20 Q</span>
              </div>
              <div class="space-y-1">
                ${this.syllabus.filter(t => t.block === 'comun').map(t => `
                  <button onclick="window.app.selectTopic(${t.id})" class="w-full text-left px-3 py-2.5 rounded-xl text-xs font-medium transition-all flex items-center gap-2.5 ${t.id === this.selectedTopicId ? 'bg-indigo-500/15 text-indigo-300 font-bold border border-indigo-500/30' : 'text-slate-400 hover:bg-slate-800 hover:text-white border border-transparent'}">
                    <span class="w-5 h-5 rounded-md flex items-center justify-center text-[10px] font-black ${t.id === this.selectedTopicId ? 'bg-indigo-400 text-slate-950' : 'bg-slate-800 text-slate-400'}">
                      ${t.id}
                    </span>
                    <span class="truncate">${t.shortTitle}</span>
                  </button>
                `).join('')}
              </div>
            </div>

            <!-- BLOQUE ESPECÍFICO (67% - DONDE SE GANA LA PLAZA) -->
            <div>
              <div class="text-[11px] font-extrabold text-emerald-400 uppercase tracking-wider mb-2 px-1 flex items-center justify-between">
                <span>Bloque Específico (66,7%)</span>
                <span>40 Q</span>
              </div>
              <div class="space-y-1">
                ${this.syllabus.filter(t => t.block === 'especifico').map(t => `
                  <button onclick="window.app.selectTopic(${t.id})" class="w-full text-left px-3 py-2.5 rounded-xl text-xs font-medium transition-all flex items-center gap-2.5 ${t.id === this.selectedTopicId ? 'bg-emerald-500/15 text-emerald-300 font-bold border border-emerald-500/30' : 'text-slate-400 hover:bg-slate-800 hover:text-white border border-transparent'}">
                    <span class="w-5 h-5 rounded-md flex items-center justify-center text-[10px] font-black ${t.id === this.selectedTopicId ? 'bg-emerald-400 text-slate-950' : 'bg-slate-800 text-slate-400'}">
                      ${t.id}
                    </span>
                    <span class="truncate">${t.shortTitle}</span>
                  </button>
                `).join('')}
              </div>
            </div>
          </div>
        </div>

        <!-- CUERPO PRINCIPAL DEL TEMA SELECCIONADO -->
        <div class="lg:col-span-8 space-y-6">
          <div class="bg-slate-900 border border-slate-800 rounded-3xl p-6 sm:p-8 shadow-xl">
            <!-- ENCABEZADO DEL TEMA -->
            <div class="border-b border-slate-800 pb-6 mb-6">
              <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-2">
                <div class="flex items-center gap-2 text-xs font-bold text-sky-400 uppercase tracking-wider">
                  <span>${activeTopic.icon}</span>
                  <span>${activeTopic.weight}</span>
                </div>
                <div class="flex flex-wrap items-center gap-2">
                  <button onclick="window.app.playTrack(${activeTopic.id}); window.app.setTab('podcast');" class="px-3 py-1.5 bg-sky-500/10 hover:bg-sky-500/20 text-sky-400 border border-sky-500/30 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-all shadow-sm">
                    <span>🎧</span> Escuchar Podcast
                  </button>
                  <button onclick="window.app.downloadGuide(${activeTopic.id})" class="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-sky-300 border border-slate-700 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-all shadow-sm">
                    <span>📥</span> Descargar Guía (.MD)
                  </button>
                  <button onclick="window.print()" class="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-all shadow-sm">
                    <span>🖨️</span> Imprimir
                  </button>
                </div>
              </div>
              <h2 class="text-2xl sm:text-3xl font-black text-white leading-tight mb-2">
                ${activeTopic.title}
              </h2>
              <p class="text-xs sm:text-sm text-slate-400 font-mono bg-slate-950/60 p-3 rounded-xl border border-slate-800/80">
                ⚖️ <strong>Referencia Normativa:</strong> ${activeTopic.lawRef}
              </p>
            </div>

            <!-- EPÍGRAFES DESARROLLADOS -->
            <div class="space-y-8 text-slate-300 text-sm sm:text-base leading-relaxed">
              ${activeTopic.sections.map((sec, idx) => `
                <div class="space-y-4">
                  <h3 class="text-lg sm:text-xl font-bold text-white flex items-center gap-2 pt-2 border-t border-slate-800/50">
                    <span class="w-2 h-2 rounded-full bg-sky-400"></span>
                    ${sec.title}
                  </h3>
                  <div class="prose prose-invert max-w-none text-slate-300">
                    ${this.applyMnemonicHighlights(sec.content)}
                  </div>

                  ${sec.quote ? `
                    <div class="relative bg-slate-950/80 border-l-4 border-sky-400 p-4 rounded-r-xl my-4">
                      <p class="text-sky-200 text-xs sm:text-sm italic font-medium leading-relaxed">
                        "${sec.quote}"
                      </p>
                      <div class="text-[11px] font-bold text-sky-400 uppercase mt-2">
                        &mdash; ${sec.quoteSource}
                      </div>
                    </div>
                  ` : ''}

                  ${sec.alert ? `
                    <div class="bg-rose-500/10 border border-rose-500/30 rounded-2xl p-4 sm:p-5 my-4">
                      <div class="flex items-start gap-3">
                        <span class="text-xl">⚠️</span>
                        <div>
                          <h4 class="text-xs sm:text-sm font-extrabold text-rose-300 uppercase tracking-wider mb-1">
                            ${sec.alert.title}
                          </h4>
                          <p class="text-xs sm:text-sm text-rose-200/90 leading-relaxed">
                            ${this.applyMnemonicHighlights(sec.alert.desc)}
                          </p>
                        </div>
                      </div>
                    </div>
                  ` : ''}
                </div>
              `).join('')}
            </div>

            <!-- TABLA DE CIFRAS SAGRADAS DEL TEMA -->
            ${activeTopic.keyFigures && activeTopic.keyFigures.length > 0 ? `
              <div class="mt-10 pt-6 border-t border-slate-800">
                <h4 class="text-sm font-extrabold text-amber-400 uppercase tracking-wider mb-3 flex items-center gap-2">
                  <span>⭐</span> Cifras Sagradas Clave de este Tema
                </h4>
                <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  ${activeTopic.keyFigures.map(fig => `
                    <div class="bg-slate-950/60 border border-slate-800 rounded-xl p-3">
                      <div class="text-xs text-slate-400 font-medium">${fig.term}</div>
                      <div class="text-sm font-bold text-white mt-0.5">
                        <span class="subrayado-amarillo">${fig.value}</span>
                      </div>
                    </div>
                  `).join('')}
                </div>
              </div>
            ` : ''}

            <!-- CONTROL DE TRAMPAS DEL TEMA -->
            ${activeTopic.examTraps && activeTopic.examTraps.length > 0 ? `
              <div class="mt-6">
                <h4 class="text-sm font-extrabold text-rose-400 uppercase tracking-wider mb-3 flex items-center gap-2">
                  <span>🎯</span> Trampas Típicas de Examen en este Tema
                </h4>
                <ul class="space-y-2">
                  ${activeTopic.examTraps.map(trap => `
                    <li class="bg-rose-500/5 border border-rose-500/20 rounded-xl p-3 text-xs sm:text-sm text-rose-200/90 flex items-start gap-2">
                      <span class="text-rose-400 font-bold">&bull;</span>
                      <span class="subrayado-rosa">${trap}</span>
                    </li>
                  `).join('')}
                </ul>
              </div>
            ` : ''}

            <!-- ESQUEMA CONCEPTUAL ASOCIADO -->
            ${(() => {
              const topicSchemeMap = { 1: 'reformas_ce', 2: 'age', 7: 'din_formatos', 8: 'circuito_postal' };
              const linkedSchemeId = topicSchemeMap[activeTopic.id];
              const linkedScheme = linkedSchemeId ? this.esquemas.find(e => e.id === linkedSchemeId) : null;
              if (!linkedScheme) return '';
              return `
                <div class="mt-8 pt-6 border-t border-slate-800 space-y-4">
                  <div class="flex items-center justify-between">
                    <h4 class="text-sm font-extrabold text-sky-400 uppercase tracking-wider flex items-center gap-2">
                      <span>🗺️</span> Esquema Conceptual Oficial: ${linkedScheme.title}
                    </h4>
                    <button onclick="window.app.selectEsquema('${linkedScheme.id}')" class="text-xs font-bold text-sky-400 hover:underline flex items-center gap-1">
                      Ver en Módulo de Esquemas &rarr;
                    </button>
                  </div>
                  <div class="bg-slate-950 rounded-2xl border border-slate-800 p-2 sm:p-4 overflow-x-auto">
                    ${linkedScheme.renderSvg()}
                  </div>
                </div>
              `;
            })()}

            <!-- BOTONES DE ACCIÓN AL PIE DEL TEMA -->
            <div class="mt-8 pt-6 border-t border-slate-800 flex flex-wrap items-center justify-between gap-3">
              <div class="flex flex-wrap items-center gap-2">
                <button onclick="window.app.startTopicQuiz(${activeTopic.id})" class="px-5 py-2.5 bg-sky-500 hover:bg-sky-400 text-slate-950 font-bold rounded-xl text-xs sm:text-sm flex items-center gap-2 shadow-lg">
                  <span>🎯</span> Entrenar Preguntas de este Tema
                </button>
                <button onclick="window.app.playTrack(${activeTopic.id}); window.app.setTab('podcast');" class="px-4 py-2.5 bg-sky-500/10 hover:bg-sky-500/20 text-sky-300 font-bold rounded-xl text-xs sm:text-sm border border-sky-500/30 flex items-center gap-2">
                  <span>🎧</span> Audio-Repaso
                </button>
              </div>
              <button onclick="window.app.setTab('flashcards')" class="px-5 py-2.5 bg-slate-800 hover:bg-slate-700 text-white font-bold rounded-xl text-xs sm:text-sm border border-slate-700">
                <span>🗂️</span> Ver Flashcards Relacionadas
              </button>
            </div>
          </div>
        </div>
      </div>
    `;
  }

  // CALENDARIO SPRINT FINAL 8 DÍAS (11 -> 18 DIC 2026) Y EXAMEN 19/12 10:00h AGA SAN JAVIER
  renderStudyPlanView() {
    const todayKey = getMadridDateKey();
    const planDays = SPRINT_FINAL_8D_PLAN;
    const todayPlan = getFinalSprintDayByDateKey(todayKey);
    const topicStats = this.calculateTopicStats ? this.calculateTopicStats() : {};
    const readiness = calculateReadinessMetrics(this.examHistory, this.allQuestions || this.questionBank, {
      srsVault: this.srsVault,
      failedQuestionsSet: this.failedQuestions,
      seenQuestionIds: this.getSeenQuestionIds()
    });

    const examTs = new Date(EXAM_DATETIME_ISO).getTime();
    const diffMs = Math.max(0, examTs - Date.now());
    const remDays = Math.floor(diffMs / (1000 * 60 * 60 * 24));
    const remHours = Math.floor((diffMs % (1000 * 60 * 60 * 24)) / (1000 * 60 * 60));
    const remMins = Math.floor((diffMs % (1000 * 60 * 60)) / (1000 * 60));

    const completedCount = planDays.filter(p => !!(this.sprint8dChecklist && this.sprint8dChecklist[p.day])).length;
    const progressPct = Math.round((completedCount / planDays.length) * 100);
    const agaDoneCount = AGA_LOGISTICS_CHECKLIST.filter(item => !!(this.agaLogistics && this.agaLogistics[item.id])).length;

    return `
      <div id="sprint-8d" class="space-y-6">
        <!-- CABECERA SPRINT FINAL 8D -->
        <div class="bg-gradient-to-br from-slate-900 via-slate-900 to-rose-950/30 border border-rose-500/30 rounded-3xl p-6 sm:p-8 space-y-5 shadow-xl">
          <div class="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div>
              <span class="text-xs font-black uppercase px-2.5 py-1 rounded-full bg-rose-500/20 text-rose-300 border border-rose-500/40">
                🔥 Sprint Final 8D &bull; 11–18 Dic 2026 &rarr; Examen 19 Dic 10:00 h
              </span>
              <h2 class="text-2xl sm:text-3xl font-black text-white mt-2">
                Plan Quirúrgico Rumbo a Plaza Fija (&ge; 50,00 netos)
              </h2>
            </div>

            <!-- CUENTA ATRÁS DINÁMICA AL 19/12/2026 10:00 -->
            <div class="flex items-center gap-2 shrink-0 bg-slate-950/90 border border-sky-500/30 rounded-2xl px-4 py-2.5">
              <div class="text-center px-2">
                <div class="text-xl sm:text-2xl font-black text-white font-mono">${remDays}</div>
                <div class="text-[9px] uppercase font-bold text-slate-400">Días</div>
              </div>
              <span class="text-slate-600 font-black">:</span>
              <div class="text-center px-2">
                <div class="text-xl sm:text-2xl font-black text-sky-400 font-mono">${remHours}</div>
                <div class="text-[9px] uppercase font-bold text-slate-400">Horas</div>
              </div>
              <span class="text-slate-600 font-black">:</span>
              <div class="text-center px-2">
                <div class="text-xl sm:text-2xl font-black text-emerald-400 font-mono">${remMins}</div>
                <div class="text-[9px] uppercase font-bold text-slate-400">Min</div>
              </div>
              <div class="border-l border-slate-800 pl-3 ml-1 text-left">
                <div class="text-[10px] font-black text-emerald-400 uppercase">AGA San Javier</div>
                <div class="text-[10px] text-slate-400 font-mono">19/12 &bull; 10:00 h</div>
              </div>
            </div>
          </div>

          <p class="text-xs sm:text-sm text-slate-300 leading-relaxed max-w-3xl">
            Base real: <strong>47,03 / 59 netos</strong> (50 aciertos, 9 fallos, 0 en blanco). Objetivo en los próximos 8 días: rescatar las 4 fugas críticas (<strong>T2 44% &bull; T1 60% &bull; T3 64% &bull; T8 69%</strong>) y aplicar la regla estricta de blanco ante dudas (&lt;50%) para asegurar <strong>&ge; 50,00 puntos netos</strong>.
          </p>

          <!-- BARRA DE ESTADO REAL + PROGRESO DEL SPRINT 8D -->
          <div class="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
            <div class="bg-slate-950/80 border border-slate-800 rounded-xl p-3">
              <div class="text-slate-400 font-bold">Avance Sprint 8D</div>
              <div class="text-lg font-black text-emerald-400">${progressPct}% <span class="text-[10px] font-normal text-slate-400">(${completedCount}/${planDays.length} días)</span></div>
            </div>
            <div class="bg-slate-950/80 border border-slate-800 rounded-xl p-3">
              <div class="text-slate-400 font-bold">Mediana Simulacros</div>
              <div class="text-lg font-black ${readiness.medianScore !== null && readiness.medianScore >= 50 ? 'text-emerald-400' : 'text-amber-400'}">
                ${readiness.medianScore !== null ? `${readiness.medianScore} / 60` : '47,03 / 59'}
              </div>
            </div>
            <div class="bg-slate-950/80 border border-slate-800 rounded-xl p-3">
              <div class="text-slate-400 font-bold">Meta Plaza Fija</div>
              <div class="text-lg font-black text-emerald-400">&ge; 50,00 <span class="text-[10px] font-normal text-slate-400">ptos netos</span></div>
            </div>
            <div class="bg-slate-950/80 border border-slate-800 rounded-xl p-3">
              <div class="text-slate-400 font-bold">Inéditas Restantes</div>
              <div class="text-lg font-black text-sky-400">${readiness.bankCoverage.unseenCount} <span class="text-[10px] font-normal text-slate-400">de ${readiness.bankCoverage.totalBank}</span></div>
            </div>
          </div>

          <div class="w-full bg-slate-950 rounded-full h-3 border border-slate-800 overflow-hidden">
            <div class="bg-emerald-500 h-full rounded-full transition-all duration-300" style="width: ${progressPct}%"></div>
          </div>
        </div>

        ${todayPlan && todayPlan.isSprint8D ? `
          <!-- TARJETA DESTACADA DE HOY EN EL SPRINT 8D -->
          <div class="bg-gradient-to-r from-sky-950/80 via-slate-900 to-emerald-950/50 border-2 border-sky-400/60 rounded-3xl p-5 sm:p-6 shadow-xl flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div class="space-y-1.5">
              <div class="flex flex-wrap items-center gap-2">
                <span class="px-2.5 py-0.5 rounded-full text-[11px] font-black uppercase bg-sky-500 text-slate-950">
                  ⚡ TOCA HOY (${todayPlan.dateLabel})
                </span>
                <span class="text-xs font-mono text-sky-300 font-bold">
                  Faltan ${todayPlan.daysLeft} días para el 19-D
                </span>
              </div>
              <h3 class="text-lg sm:text-xl font-black text-white">${todayPlan.title}</h3>
              <p class="text-xs sm:text-sm text-slate-200 leading-relaxed">${todayPlan.objetivoPlaza}</p>
            </div>
            <div class="flex flex-wrap items-center gap-2 shrink-0">
              ${todayPlan.testAction ? `
                <button onclick="window.app.launchPlanDayAction('${todayPlan.testAction.mode}')" class="px-4 py-2.5 bg-sky-500 hover:bg-sky-400 text-slate-950 font-black text-xs rounded-xl shadow transition-all">
                  🎯 ${todayPlan.testAction.label} &rarr;
                </button>
              ` : ''}
              ${todayPlan.secondaryAction ? `
                <button onclick="${todayPlan.secondaryAction.call}" class="px-4 py-2.5 bg-slate-800 hover:bg-slate-700 text-white font-bold text-xs rounded-xl border border-slate-700 transition-all">
                  ${todayPlan.secondaryAction.label}
                </button>
              ` : ''}
            </div>
          </div>
        ` : ''}

        <!-- CRONOGRAMA SPRINT FINAL 8 DÍAS (11 DIC -> 18 DIC 2026) -->
        <div class="space-y-3">
          ${planDays.map(p => {
            const isDone = !!(this.sprint8dChecklist && this.sprint8dChecklist[p.day]);
            const isToday = p.dateKey === todayKey;
            const isPast = p.dateKey < todayKey;
            const focusChips = (p.focusTopics || []).map(tid => {
              const st = topicStats[tid];
              const pct = st && st.answered > 0 ? Math.round((st.correct / st.answered) * 100) : null;
              const chipColor = pct === null ? 'bg-slate-800 text-slate-400' : pct >= 80 ? 'bg-emerald-500/20 text-emerald-300' : pct >= 65 ? 'bg-amber-500/20 text-amber-300' : 'bg-rose-500/20 text-rose-300';
              return `<span class="px-1.5 py-0.5 rounded text-[10px] font-mono font-bold ${chipColor}">T${tid}${pct !== null ? ` (${pct}%)` : ''}</span>`;
            }).join(' ');

            return `
              <div onclick="window.app.toggleSprint8dDay(${p.day})" class="cursor-pointer bg-slate-900 border ${
                isToday ? 'border-2 border-sky-400 shadow-lg shadow-sky-500/10' :
                isDone ? 'border-emerald-500/40 bg-emerald-950/10' :
                'border-slate-800'
              } hover:border-slate-700 rounded-2xl p-5 transition-all flex items-start gap-4">
                <div class="w-6 h-6 shrink-0 mt-0.5 rounded-lg border flex items-center justify-center font-black text-xs transition-colors ${isDone ? 'bg-emerald-500 border-emerald-400 text-slate-950' : 'bg-slate-950 border-slate-700 text-transparent'}">
                  ✓
                </div>
                <div class="flex-1 space-y-2.5">
                  <div class="flex flex-wrap items-center gap-2">
                    <span class="text-xs font-black px-2 py-0.5 rounded bg-slate-950 text-white border border-slate-700 font-mono">
                      ${p.dateLabel}
                    </span>
                    <span class="text-[10px] font-extrabold uppercase px-2 py-0.5 rounded ${p.phaseBadge}">
                      ${p.phase}
                    </span>
                    ${p.targetNet ? `<span class="text-[10px] font-black uppercase px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">Meta &ge; ${p.targetNet.toFixed(1).replace('.', ',')} netos</span>` : ''}
                    ${isToday ? '<span class="text-[10px] font-black uppercase px-2 py-0.5 rounded bg-sky-500 text-slate-950">HOY</span>' : ''}
                    ${!isToday && isPast && !isDone ? '<span class="text-[10px] font-bold text-amber-400 uppercase">Pendiente</span>' : ''}
                    ${isDone ? '<span class="text-[10px] font-bold text-emerald-400 uppercase ml-auto">Completado ✓</span>' : ''}
                  </div>

                  <h4 class="text-sm sm:text-base font-bold text-white ${isDone ? 'line-through text-slate-400' : ''}">
                    ${p.title}
                  </h4>

                  <p class="text-xs text-slate-300 leading-relaxed">
                    ${p.objetivoPlaza}
                  </p>

                  ${p.tareas && p.tareas.length > 0 ? `
                    <ul class="space-y-1 text-xs text-slate-400 pt-1">
                      ${p.tareas.map(t => `<li>• ${t.desc}</li>`).join('')}
                    </ul>
                  ` : ''}

                  ${p.day === 8 ? `
                    <!-- CHECKLIST LOGÍSTICO AGA SAN JAVIER -->
                    <div onclick="event.stopPropagation()" class="mt-3 p-3.5 bg-slate-950/90 border border-purple-500/30 rounded-xl space-y-2">
                      <div class="flex items-center justify-between text-[11px] font-black uppercase text-purple-300">
                        <span>✈️ Checklist Logístico AGA San Javier (Llegada 09:00 h)</span>
                        <span class="font-mono">${agaDoneCount}/${AGA_LOGISTICS_CHECKLIST.length}</span>
                      </div>
                      <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        ${AGA_LOGISTICS_CHECKLIST.map(item => {
                          const checked = !!(this.agaLogistics && this.agaLogistics[item.id]);
                          return `
                            <button type="button" onclick="window.app.toggleAgaLogisticsItem('${item.id}')" class="text-left px-3 py-2 rounded-lg border text-xs transition-all flex items-center gap-2 ${checked ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-200 line-through' : 'bg-slate-900 border-slate-800 text-slate-200 hover:border-purple-400/50'}">
                              <span class="w-4 h-4 rounded border flex items-center justify-center text-[10px] font-black shrink-0 ${checked ? 'bg-emerald-500 border-emerald-400 text-slate-950' : 'border-slate-600 text-transparent'}">✓</span>
                              <span>${item.label}</span>
                            </button>
                          `;
                        }).join('')}
                      </div>
                    </div>
                  ` : ''}

                  <div class="pt-2 flex flex-wrap items-center justify-between gap-2">
                    <div class="flex flex-wrap items-center gap-1.5">
                      ${focusChips}
                      ${p.noSimulacros ? '<span class="px-2 py-0.5 rounded text-[10px] font-black bg-rose-500/15 text-rose-300 border border-rose-500/30">SIN SIMULACROS</span>' : ''}
                    </div>
                    <div class="flex flex-wrap items-center gap-2" onclick="event.stopPropagation()">
                      ${p.testAction ? `
                        <button type="button" onclick="window.app.launchPlanDayAction('${p.testAction.mode}')" class="px-3.5 py-1.5 bg-sky-500 hover:bg-sky-400 text-slate-950 font-black text-[11px] rounded-lg shadow transition-all">
                          🎯 ${p.day === 8 ? 'Tarjetas (Máx. 30m)' : 'Iniciar Test del Día'} &rarr;
                        </button>
                      ` : ''}
                      ${p.secondaryAction ? `
                        <button type="button" onclick="${p.secondaryAction.call}" class="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 font-bold text-[11px] rounded-lg transition-all">
                          ${p.secondaryAction.label}
                        </button>
                      ` : ''}
                    </div>
                  </div>
                </div>
              </div>
            `;
          }).join('')}
        </div>
      </div>
    `;
  }

  // =========================================================================
  // MÓDULO DE CIFRAS SAGRADAS Y DRILL INTERACTIVO CONTRARRELOJ (2 MINUTOS)
  // =========================================================================
  renderCifrasSagradas() {
    if (this.cifrasDrillState.status === 'running') {
      return this.renderCifrasDrillRunning();
    }
    if (this.cifrasDrillState.status === 'finished') {
      return this.renderCifrasDrillFinished();
    }

    return `
      <div class="space-y-6">
        <!-- HERO BANNER: MODO RÁFAGA INTERACTIVO (2 MINUTOS) -->
        <div class="bg-gradient-to-r from-amber-500/20 via-slate-900 to-indigo-950/40 border border-amber-500/40 rounded-3xl p-6 sm:p-8 flex flex-col md:flex-row items-center justify-between gap-6 shadow-xl">
          <div class="space-y-2 text-center md:text-left">
            <div class="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-amber-400 text-slate-950 text-xs font-black uppercase tracking-wider shadow">
              <span>⚡ NUEVO</span> <span>Modo Ráfaga Contrarreloj</span>
            </div>
            <h3 class="text-xl sm:text-2xl font-black text-white">
              Drill de Reflejo Numérico (2 Minutos)
            </h3>
            <p class="text-xs sm:text-sm text-slate-300 max-w-xl">
              Mecaniza tu retención: entrena preguntas de memoria instantánea contrarreloj con 4 opciones rápidas para responder en menos de 10 segundos en el examen de Defensa E1.
            </p>
            ${this.cifrasBestScore && this.cifrasBestScore.bestScore > 0 ? `
              <div class="text-xs text-amber-300/90 font-mono pt-1 flex items-center justify-center md:justify-start gap-3">
                <span>⭐ Récord: <strong>${this.cifrasBestScore.bestScore} aciertos</strong></span>
                <span>🔥 Mejor racha: <strong>${this.cifrasBestScore.bestStreak} seguidas</strong></span>
              </div>
            ` : ''}
          </div>
          <button onclick="window.app.startCifrasDrill()" class="shrink-0 px-7 py-4 bg-amber-400 hover:bg-amber-300 active:scale-95 text-slate-950 font-black rounded-2xl shadow-lg shadow-amber-400/25 transition-all text-base flex items-center gap-2.5">
            <span class="text-xl">⚡</span>
            <span>Iniciar Drill (2 Min)</span>
          </button>
        </div>

        <div class="bg-slate-900 border border-slate-800 rounded-3xl p-6 sm:p-8">
          <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6">
            <div>
              <h2 class="text-2xl font-black text-white flex items-center gap-2">
                <span>⭐</span> Las 50 Cifras Sagradas del BOE
              </h2>
              <p class="text-xs sm:text-sm text-slate-400 mt-1">
                Plazos, mayorías parlamentarias, porcentajes, medidas DIN y prescripciones que suponen el 80% de las preguntas de memoria numérica.
              </p>
            </div>
            <button onclick="window.print()" class="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold rounded-xl border border-slate-700 flex items-center gap-2 shadow-sm">
              <span>🖨️</span> Imprimir en PDF (Ctrl+P)
            </button>
          </div>

          <!-- LISTADO DE LAS 50 CIFRAS -->
          <div class="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            ${this.cifras.map(c => `
              <div class="bg-slate-950/70 border border-slate-800 rounded-2xl p-4 flex flex-col justify-between hover:border-amber-500/50 transition-all shadow-sm">
                <div>
                  <div class="flex items-center justify-between gap-2 mb-2">
                    <span class="text-[10px] font-extrabold uppercase px-2 py-0.5 rounded bg-slate-800 text-sky-400">
                      ${c.tema}
                    </span>
                    <span class="subrayado-amarillo text-xs font-black px-2.5 py-0.5 rounded-md pulse-cifra">
                      ${c.cifra}
                    </span>
                  </div>
                  <h4 class="text-sm font-extrabold text-white mb-1.5 leading-snug">
                    <span class="subrayado-cian">${c.concepto}</span>
                  </h4>
                  <p class="text-xs text-slate-300 leading-relaxed pt-1">
                    ${this.applyMnemonicHighlights(c.detalle)}
                  </p>
                </div>
              </div>
            `).join('')}
          </div>
        </div>
      </div>
    `;
  }

  startCifrasDrill() {
    this.cifrasDrillState.questions = this.generateCifrasDrillQuestions();
    this.cifrasDrillState.currentIndex = 0;
    this.cifrasDrillState.timeRemaining = 120; // 2 minutos exactos
    this.cifrasDrillState.score = { correct: 0, wrong: 0, streak: 0, maxStreak: 0 };
    this.cifrasDrillState.failedList = [];
    this.cifrasDrillState.feedback = null;
    this.cifrasDrillState.status = 'running';

    if (this.cifrasDrillState.timerInterval) {
      clearInterval(this.cifrasDrillState.timerInterval);
    }

    this.cifrasDrillState.timerInterval = setInterval(() => {
      this.cifrasDrillState.timeRemaining--;
      this.updateCifrasDrillTimer();
      if (this.cifrasDrillState.timeRemaining <= 0) {
        this.finishCifrasDrill();
      }
    }, 1000);

    this.setTab('estudio');
  }

  updateCifrasDrillTimer() {
    const el = document.getElementById('cifras-drill-timer');
    if (!el) return;
    const mins = Math.floor(this.cifrasDrillState.timeRemaining / 60);
    const secs = this.cifrasDrillState.timeRemaining % 60;
    el.innerText = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
    if (this.cifrasDrillState.timeRemaining <= 20) {
      el.classList.add('text-rose-400', 'animate-pulse');
    }
  }

  generateDistractors(targetCifra, allCifras) {
    const target = targetCifra.trim().toLowerCase();
    const unitMatch = target.match(/(horas?|d[íi]as|mes(?:es)?|a[ñn]os?|m²|m³|metros?|mm|cm|kg|g\/m²|ºc|%|\d+\/\d+)/i);
    const unit = unitMatch ? unitMatch[1].toLowerCase() : null;

    let pool = allCifras
      .map(c => c.cifra)
      .filter(val => val.trim().toLowerCase() !== target);

    pool = [...new Set(pool)];

    let similar = [];
    if (unit) {
      similar = pool.filter(val => val.toLowerCase().includes(unit));
    }

    const chosen = [];
    similar.sort(() => Math.random() - 0.5);
    for (const s of similar) {
      if (chosen.length < 3 && !chosen.includes(s)) {
        chosen.push(s);
      }
    }

    pool.sort(() => Math.random() - 0.5);
    for (const p of pool) {
      if (chosen.length < 3 && !chosen.includes(p)) {
        chosen.push(p);
      }
    }

    return chosen.slice(0, 3);
  }

  generateCifrasDrillQuestions() {
    const questions = this.cifras.map(c => {
      const distractors = this.generateDistractors(c.cifra, this.cifras);
      const options = [c.cifra, ...distractors].sort(() => Math.random() - 0.5);
      return {
        id: c.id,
        tema: c.tema,
        concepto: c.concepto,
        correct: c.cifra,
        detalle: c.detalle,
        options: options
      };
    });
    return questions.sort(() => Math.random() - 0.5);
  }

  answerCifrasDrill(optIdx) {
    if (this.cifrasDrillState.status !== 'running' || this.cifrasDrillState.feedback !== null) return;

    const q = this.cifrasDrillState.questions[this.cifrasDrillState.currentIndex];
    if (!q) return;

    const chosen = q.options[optIdx];
    const isCorrect = chosen === q.correct;

    if (isCorrect) {
      this.cifrasDrillState.score.correct++;
      this.cifrasDrillState.score.streak++;
      if (this.cifrasDrillState.score.streak > this.cifrasDrillState.score.maxStreak) {
        this.cifrasDrillState.score.maxStreak = this.cifrasDrillState.score.streak;
      }
    } else {
      this.cifrasDrillState.score.wrong++;
      this.cifrasDrillState.score.streak = 0;
      this.cifrasDrillState.failedList.push({ ...q, chosenAnswer: chosen });
    }

    this.cifrasDrillState.feedback = {
      selectedIdx: optIdx,
      isCorrect,
      correctIdx: q.options.indexOf(q.correct)
    };

    this.renderStudyCenterUpdate();

    setTimeout(() => {
      if (this.cifrasDrillState.status !== 'running') return;
      this.cifrasDrillState.feedback = null;
      this.cifrasDrillState.currentIndex++;
      if (this.cifrasDrillState.currentIndex >= this.cifrasDrillState.questions.length) {
        this.finishCifrasDrill();
      } else {
        this.renderStudyCenterUpdate();
      }
    }, 420);
  }

  finishCifrasDrill() {
    if (this.cifrasDrillState.timerInterval) {
      clearInterval(this.cifrasDrillState.timerInterval);
      this.cifrasDrillState.timerInterval = null;
    }
    this.cifrasDrillState.status = 'finished';

    if (this.cifrasDrillState.score.correct > (this.cifrasBestScore?.bestScore || 0)) {
      this.cifrasBestScore = {
        bestScore: this.cifrasDrillState.score.correct,
        bestStreak: Math.max(this.cifrasDrillState.score.maxStreak, this.cifrasBestScore?.bestStreak || 0)
      };
      try {
        localStorage.setItem(STORAGE_KEYS.CIFRAS_DRILL, JSON.stringify(this.cifrasBestScore));
      } catch (e) {}
    }

    if (typeof window !== 'undefined' && typeof CustomEvent !== 'undefined') {
      window.dispatchEvent(new CustomEvent('opo:cifras-finished', { detail: this.cifrasDrillState.score }));
    }

    this.setTab('estudio');
  }

  exitCifrasDrill() {
    if (this.cifrasDrillState.timerInterval) {
      clearInterval(this.cifrasDrillState.timerInterval);
      this.cifrasDrillState.timerInterval = null;
    }
    this.cifrasDrillState.status = 'idle';
    this.setTab('estudio');
  }

  renderStudyCenterUpdate() {
    const mainContainer = document.getElementById('app-main-content');
    if (mainContainer && this.activeTab === 'estudio') {
      mainContainer.innerHTML = this.renderStudyCenter();
    }
  }

  renderCifrasDrillRunning() {
    const q = this.cifrasDrillState.questions[this.cifrasDrillState.currentIndex];
    const totalQ = this.cifrasDrillState.questions.length;
    const mins = Math.floor(this.cifrasDrillState.timeRemaining / 60);
    const secs = this.cifrasDrillState.timeRemaining % 60;
    const timerStr = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
    const fb = this.cifrasDrillState.feedback;

    return `
      <div class="max-w-2xl mx-auto space-y-6 animate-fadeIn pb-12 select-none">
        <!-- BARRA SUPERIOR DEL DRILL -->
        <div class="bg-slate-900 border border-slate-800 rounded-3xl p-5 flex items-center justify-between shadow-xl">
          <div class="flex items-center gap-3">
            <button onclick="window.app.exitCifrasDrill()" class="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-bold transition-all">
              &larr; Salir
            </button>
            <div>
              <div class="text-[10px] font-extrabold uppercase text-slate-400">Progreso</div>
              <div class="text-xs font-black text-sky-400">
                ${this.cifrasDrillState.currentIndex + 1} de ${totalQ}
              </div>
            </div>
          </div>

          <!-- TEMPORIZADOR CONTRARRELOJ -->
          <div id="cifras-drill-timer" class="text-2xl sm:text-3xl font-black font-mono px-4 py-1.5 rounded-2xl bg-slate-950 border border-slate-800 ${this.cifrasDrillState.timeRemaining <= 20 ? 'text-rose-400 animate-pulse' : 'text-amber-400'} shadow-inner">
            ${timerStr}
          </div>

          <!-- MARCADOR Y RACHA -->
          <div class="text-right flex items-center gap-3">
            <div class="${this.cifrasDrillState.score.streak > 2 ? 'animate-combo' : ''}">
              <div class="text-[10px] font-extrabold uppercase text-amber-400">Racha</div>
              <div class="text-base font-black text-white flex items-center justify-end gap-1">
                <span>🔥</span> <span>${this.cifrasDrillState.score.streak}</span>
              </div>
            </div>
            <div>
              <div class="text-[10px] font-extrabold uppercase text-emerald-400">Aciertos</div>
              <div class="text-base font-black text-emerald-300">
                ${this.cifrasDrillState.score.correct}
              </div>
            </div>
          </div>
        </div>

        <!-- TARJETA DEL CONCEPTO -->
        <div class="bg-gradient-to-b from-slate-900 to-slate-950 border border-slate-800 rounded-3xl p-6 sm:p-8 text-center space-y-4 shadow-2xl">
          <span class="inline-block px-3 py-1 rounded-full text-xs font-black uppercase tracking-wider bg-sky-500/10 text-sky-400 border border-sky-500/20">
            ${q.tema}
          </span>
          <div class="text-xs font-bold text-slate-400 uppercase tracking-widest">¿Cuál es la cifra o plazo exacto?</div>
          <h2 class="text-xl sm:text-3xl font-black text-white leading-relaxed">
            ${q.concepto}
          </h2>
        </div>

        <!-- 4 BOTONES RÁPIDOS DE OPCIÓN (REACCIÓN INMEDIATA) -->
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          ${q.options.map((opt, idx) => {
            let btnClass = 'bg-slate-900 border-slate-800 hover:border-amber-400 hover:bg-slate-800 text-white active:scale-95';
            if (fb) {
              if (idx === fb.correctIdx) {
                btnClass = 'bg-emerald-500 border-emerald-400 text-slate-950 shadow-lg shadow-emerald-500/30 font-black';
              } else if (idx === fb.selectedIdx && !fb.isCorrect) {
                btnClass = 'bg-rose-500 border-rose-400 text-white font-black';
              } else {
                btnClass = 'bg-slate-950/60 border-slate-900 text-slate-500 opacity-40';
              }
            }

            return `
              <button
                onclick="window.app.answerCifrasDrill(${idx})"
                class="p-4 sm:p-5 rounded-2xl border text-base sm:text-lg font-bold transition-all flex items-center justify-between shadow-md ${btnClass}">
                <span class="truncate">${opt}</span>
                <kbd class="text-[10px] font-mono px-2 py-0.5 rounded bg-black/30 opacity-70">${idx + 1}</kbd>
              </button>
            `;
          }).join('')}
        </div>

        <div class="text-center text-xs text-slate-500">
          💡 Puedes responder pulsando en pantalla o con las teclas <kbd class="px-1.5 py-0.5 rounded bg-slate-800 border border-slate-700 text-slate-300 font-mono">[1]</kbd>, <kbd class="px-1.5 py-0.5 rounded bg-slate-800 border border-slate-700 text-slate-300 font-mono">[2]</kbd>, <kbd class="px-1.5 py-0.5 rounded bg-slate-800 border border-slate-700 text-slate-300 font-mono">[3]</kbd>, <kbd class="px-1.5 py-0.5 rounded bg-slate-800 border border-slate-700 text-slate-300 font-mono">[4]</kbd>.
        </div>
      </div>
    `;
  }

  renderCifrasDrillFinished() {
    const score = this.cifrasDrillState.score;
    const answered = score.correct + score.wrong;
    const accuracy = answered > 0 ? Math.round((score.correct / answered) * 100) : 0;
    const isNewRecord = score.correct >= (this.cifrasBestScore?.bestScore || 0) && score.correct > 0;

    return `
      <div class="max-w-3xl mx-auto space-y-6 animate-fadeIn pb-16">
        <!-- SCORECARD FINAL -->
        <div class="bg-gradient-to-b from-slate-900 to-slate-950 border border-slate-800 rounded-3xl p-6 sm:p-8 text-center space-y-4 shadow-2xl">
          <div class="text-5xl">🏆</div>
          <h2 class="text-2xl sm:text-3xl font-black text-white">
            ¡Drill de Cifras Completado!
          </h2>
          <p class="text-xs sm:text-sm text-slate-400 max-w-md mx-auto">
            Has entrenado tu memoria de reflejo numérico para el examen de E1 Servicios Administrativos.
          </p>

          ${isNewRecord ? `
            <div class="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-amber-400 text-slate-950 text-xs font-black uppercase tracking-wider shadow">
              <span>⭐ ¡NUEVO RÉCORD PERSONAL!</span>
            </div>
          ` : ''}

          <!-- MÉTRICAS CLAVE -->
          <div class="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-4">
            <div class="bg-slate-950/80 border border-slate-800 rounded-2xl p-4">
              <div class="text-[10px] font-bold text-slate-400 uppercase">Aciertos</div>
              <div class="text-2xl font-black text-emerald-400 mt-1">${score.correct}</div>
            </div>
            <div class="bg-slate-950/80 border border-slate-800 rounded-2xl p-4">
              <div class="text-[10px] font-bold text-slate-400 uppercase">Fallos</div>
              <div class="text-2xl font-black text-rose-400 mt-1">${score.wrong}</div>
            </div>
            <div class="bg-slate-950/80 border border-slate-800 rounded-2xl p-4">
              <div class="text-[10px] font-bold text-slate-400 uppercase">Precisión</div>
              <div class="text-2xl font-black text-sky-400 mt-1">${accuracy}%</div>
            </div>
            <div class="bg-slate-950/80 border border-slate-800 rounded-2xl p-4">
              <div class="text-[10px] font-bold text-slate-400 uppercase">Racha Máx.</div>
              <div class="text-2xl font-black text-amber-400 mt-1">${score.maxStreak}</div>
            </div>
          </div>

          <div class="flex flex-wrap justify-center gap-3 pt-4">
            <button onclick="window.app.startCifrasDrill()" class="px-6 py-3.5 bg-amber-400 hover:bg-amber-300 text-slate-950 font-black rounded-xl text-sm transition-all shadow-lg shadow-amber-400/20">
              ⚡ Repetir Drill (2 Min)
            </button>
            <button onclick="window.app.exitCifrasDrill()" class="px-6 py-3.5 bg-slate-800 hover:bg-slate-700 text-white font-bold rounded-xl text-sm transition-all border border-slate-700">
              📖 Volver a la Tabla Completa
            </button>
          </div>
        </div>

        <!-- REFUERZO DE CIFRAS FALLADAS -->
        ${this.cifrasDrillState.failedList.length > 0 ? `
          <div class="bg-slate-900 border border-slate-800 rounded-3xl p-6 sm:p-8 space-y-4 shadow-xl">
            <div class="flex items-center justify-between">
              <h3 class="text-lg font-black text-white flex items-center gap-2">
                <span>⚠️</span> Cifras para Consolidar (${this.cifrasDrillState.failedList.length})
              </h3>
              <span class="text-xs text-rose-400 font-bold">Repaso de fallos</span>
            </div>
            <div class="space-y-3">
              ${this.cifrasDrillState.failedList.map(item => `
                <div class="bg-slate-950/80 border border-rose-950/40 rounded-2xl p-4 space-y-2">
                  <div class="flex items-center justify-between gap-2">
                    <span class="text-[10px] font-extrabold uppercase px-2 py-0.5 rounded bg-slate-800 text-sky-400">
                      ${item.tema}
                    </span>
                    <span class="text-xs font-mono line-through text-rose-400 font-bold">
                      Marcaste: ${item.chosenAnswer}
                    </span>
                  </div>
                  <h4 class="text-sm font-bold text-white">${item.concepto}</h4>
                  <div class="text-xs text-slate-300 flex items-center gap-2 pt-1 border-t border-slate-800">
                    <span class="text-emerald-400 font-extrabold">Oficial BOE:</span>
                    <span class="subrayado-amarillo font-black px-2 py-0.5 rounded">${item.correct}</span>
                  </div>
                  <p class="text-xs text-slate-400 pt-1 leading-relaxed">
                    ${this.applyMnemonicHighlights(item.detalle)}
                  </p>
                </div>
              `).join('')}
            </div>
          </div>
        ` : `
          <div class="bg-emerald-950/20 border border-emerald-500/30 rounded-2xl p-5 text-center text-emerald-300 text-sm font-bold">
            🎉 ¡Impresionante! Has clavado todas las respuestas sin cometer un solo fallo.
          </div>
        `}
      </div>
    `;
  }

  renderTrampasExamen() {
    return `
      <div class="space-y-6">
        <div class="bg-slate-900 border border-slate-800 rounded-3xl p-6 sm:p-8">
          <div class="mb-6">
            <h2 class="text-2xl font-black text-white flex items-center gap-2">
              <span>⚠️</span> Control de Trampas Lingüísticas y de Tribunal
            </h2>
            <p class="text-xs sm:text-sm text-slate-400 mt-1">
              Desglose de los conceptos confusos donde la mayoría de opositores tropieza en el examen oficial de Defensa E1.
            </p>
          </div>

          <div class="space-y-4">
            ${this.trampas.map(t => `
              <div class="bg-slate-950/70 border border-slate-800 rounded-2xl p-5 space-y-3 shadow-md">
                <div class="text-xs font-black uppercase text-rose-400 tracking-wider flex items-center gap-2">
                  <span>⚠️</span>
                  <span>Trampa #${t.id}: ${t.titulo}</span>
                </div>
                <div class="bg-rose-500/10 border border-rose-500/30 rounded-xl p-3.5 text-xs sm:text-sm text-rose-200 leading-relaxed">
                  <strong class="text-rose-400 block mb-1 flex items-center gap-1.5">
                    <span>❌</span> <span>La Trampa del Tribunal (Falso):</span>
                  </strong>
                  <span class="subrayado-rosa">${t.trampa}</span>
                </div>
                <div class="bg-emerald-500/10 border border-emerald-500/30 rounded-xl p-3.5 text-xs sm:text-sm text-emerald-200 leading-relaxed">
                  <strong class="text-emerald-400 block mb-1 flex items-center gap-1.5">
                    <span>✅</span> <span>La Realidad Oficial (BOE - Verdadero):</span>
                  </strong>
                  <span class="subrayado-verde">${t.realidad}</span>
                </div>
              </div>
            `).join('')}
          </div>
        </div>
      </div>
    `;
  }

  selectTopic(topicId) {
    this.selectedTopicId = topicId;
    this.setTab('estudio');
  }

  openStudyTopic(topicId) {
    this.selectedTopicId = Number(topicId) || 1;
    this.studySubTab = 'temas';
    if (typeof window !== 'undefined' && typeof CustomEvent !== 'undefined') {
      window.dispatchEvent(new CustomEvent('opo:study-guide-opened', { detail: { topicId: this.selectedTopicId } }));
    }
    this.setTab('estudio');
  }

  setStudySubTab(subTab) {
    this.studySubTab = subTab;
    this.setTab('estudio');
  }

  startTopicQuiz(topicId) {
    this.startNewExam(`tema:${topicId}`);
  }

  getSourceBadge(sourceType, isRealExam2025) {
    if (sourceType === 'norma_verificada') {
      return '<span class="inline-flex items-center gap-1 text-[10px] font-bold text-sky-300 uppercase bg-sky-500/15 px-2 py-0.5 rounded border border-sky-500/30">⚖️ Norma Verificada</span>';
    }
    if (sourceType === 'norma_identificada_sin_auditar') {
      return '<span class="inline-flex items-center gap-1 text-[10px] font-bold text-amber-300 uppercase bg-amber-500/15 px-2 py-0.5 rounded border border-amber-500/30">📜 Norma Identificada (Sin Auditar)</span>';
    }
    if (sourceType === 'original_propia') {
      return '<span class="inline-flex items-center gap-1 text-[10px] font-bold text-slate-300 uppercase bg-slate-800 px-2 py-0.5 rounded border border-slate-700">📋 Práctica Administrativa</span>';
    }
    return '<span class="inline-flex items-center gap-1 text-[10px] font-bold text-rose-300 uppercase bg-rose-500/20 px-2 py-0.5 rounded border border-rose-500/40">⚠️ Sin Verificar</span>';
  }

  toggleExcludeUnverified() {
    this.excludeUnverified = this.excludeUnverified === undefined ? false : !this.excludeUnverified;
    this.renderSimulatorUpdate();
  }

  // =========================================================================
  // MÓDULO 3: SIMULADOR DE EXAMEN (MOTOR IMPARCIAL Y RIGUROSO)
  // =========================================================================
  renderSimulator() {
    if (this.examState.status === 'running') {
      return this.renderActiveExam();
    }
    if (this.examState.status === 'finished') {
      return this.renderExamResults();
    }
    return this.renderSimulatorLauncher();
  }

  setPenaltyRate(rate) {
    if (!this.settings) this.settings = {};
    this.settings.penaltyRate = Number(rate);
    try {
      localStorage.setItem(STORAGE_KEYS.SETTINGS, JSON.stringify(this.settings));
    } catch (e) {}
    this.renderSimulatorUpdate();
  }

  renderSimulatorLauncher() {
    const isExcluding = this.excludeUnverified !== false; // por defecto activo
    const pendingSRS = this.getPendingSRSItems ? this.getPendingSRSItems() : [];
    const currentPenalty = (this.settings && this.settings.penaltyRate !== undefined) ? this.settings.penaltyRate : 0.3333333333333333;
    const readiness = calculateReadinessMetrics(this.examHistory, this.allQuestions || this.questionBank, {
      srsVault: this.srsVault,
      failedQuestionsSet: this.failedQuestions,
      seenQuestionIds: this.getSeenQuestionIds()
    });
    const unseenCount = readiness.bankCoverage.unseenCount;

    let activeExamBanner = '';
    try {
      const savedRaw = typeof localStorage !== 'undefined' ? localStorage.getItem(STORAGE_KEYS.ACTIVE_EXAM) : null;
      if (savedRaw) {
        const savedExam = JSON.parse(savedRaw);
        if (savedExam && Array.isArray(savedExam.questions) && savedExam.questions.length > 0) {
          const ansCount = Object.keys(savedExam.userAnswers || {}).length;
          const totalQ = savedExam.questions.length;
          const minsRem = Math.floor((savedExam.timeRemaining || 0) / 60);
          activeExamBanner = `
            <div class="p-4 sm:p-5 bg-gradient-to-r from-amber-950/70 via-slate-900 to-amber-950/50 border-2 border-amber-500/50 rounded-2xl flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 shadow-xl animate-fadeIn">
              <div class="flex items-center gap-3">
                <span class="text-3xl shrink-0">⏳</span>
                <div class="space-y-0.5">
                  <div class="flex items-center gap-2">
                    <span class="text-xs font-black uppercase text-amber-400 bg-amber-500/20 px-2 py-0.5 rounded border border-amber-500/40">
                      Examen en Curso Detectado
                    </span>
                    <span class="text-xs text-slate-400 font-mono">Modo: ${savedExam.mode}</span>
                  </div>
                  <p class="text-xs sm:text-sm text-slate-200">
                    Tienes un intento pausado con <strong>${ansCount} de ${totalQ}</strong> preguntas contestadas (${minsRem} min restantes).
                  </p>
                </div>
              </div>
              <div class="flex items-center gap-2 self-end sm:self-auto shrink-0">
                <button onclick="window.app.restoreActiveExam()" class="px-4 py-2 bg-amber-500 hover:bg-amber-400 active:scale-95 text-slate-950 font-black text-xs rounded-xl shadow transition-all flex items-center gap-1.5">
                  <span>▶️</span> Reanudar Examen
                </button>
                <button onclick="window.app.discardActiveExam()" class="px-3 py-2 bg-slate-800 hover:bg-rose-900/60 text-slate-400 hover:text-rose-300 font-bold text-xs rounded-xl border border-slate-700 transition-all">
                  Descartar
                </button>
              </div>
            </div>
          `;
        }
      }
    } catch (e) {}

    return `
      <div class="max-w-4xl mx-auto space-y-6 animate-fadeIn">
        ${activeExamBanner}
        <div class="text-center space-y-2 mb-8">
          <div class="inline-flex items-center gap-1.5 px-3.5 py-1 rounded-full text-xs font-bold uppercase bg-sky-500/10 text-sky-400 border border-sky-500/30 mb-2">
            🛡️ Preparación Grupo E1 Servicios Administrativos &bull; IV CUAGE
          </div>
          <h1 class="text-3xl sm:text-4xl font-black text-white">
            Simulador de Examen E1 (Ministerio de Defensa)
          </h1>
          <p class="text-xs sm:text-base text-slate-400 max-w-2xl mx-auto">
            Resolución 430/38310/2026 (BOE-A-2026-14677): <strong>40 plazas libre + 24 promoción interna</strong>. Turno libre por sistema de oposición. Examen oficial: <strong>19/12/2026 (Sede Murcia)</strong>.
          </p>
        </div>

        <!-- REGLAS DE CORTE Y CALIFICACIÓN -->
        <div class="bg-slate-900 border border-slate-800 rounded-3xl p-6 sm:p-8 space-y-4">
          <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <h2 class="text-lg font-bold text-white flex items-center gap-2">
              <span>📋</span> Normas de Calificación del Ejercicio
            </h2>
            <span class="text-[11px] font-mono text-emerald-400/90 bg-emerald-500/10 border border-emerald-500/30 px-2.5 py-1 rounded-lg">
              ✓ Estructura Oficial Anexo V (BOE-A-2026-14677)
            </span>
          </div>
          <div class="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs sm:text-sm">
            <div class="bg-slate-950 p-4 rounded-xl border border-slate-800/80">
              <div class="text-slate-400">Preguntas del Ejercicio</div>
              <div class="text-base font-bold text-white mt-1">60 Ord + 6 Reserva</div>
              <div class="text-slate-500 text-[11px] mt-0.5">20 comunes + 40 específicas (+6 res)</div>
            </div>
            <div class="bg-slate-950 p-4 rounded-xl border border-slate-800/80">
              <div class="text-slate-400">Tiempo de Prueba</div>
              <div class="text-base font-bold text-white mt-1">60 Minutos</div>
              <div class="text-slate-500 text-[11px] mt-0.5">1 min / pregunta en bloques</div>
            </div>
            <div class="bg-slate-950 p-4 rounded-xl border border-slate-800/80">
              <div class="text-slate-400">Fórmula de Puntuación</div>
              <div class="text-base font-bold text-amber-400 mt-1">Aciertos − (Errores &times; ${currentPenalty > 0.3 ? '1/3' : '1/4'})</div>
              <div class="text-slate-500 text-[11px] mt-0.5">Blancas 0. Corte: 50% de la prueba</div>
            </div>
          </div>

          <!-- SELECTOR DE PENALIZACIÓN TÁCTICA -->
          <div class="pt-2 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 bg-slate-950/60 p-3.5 rounded-2xl border border-slate-800/70">
            <div class="flex items-center gap-2.5 text-xs text-slate-300">
              <span class="text-amber-400">⚖️</span>
              <div>
                <span class="font-bold text-white">Régimen de Penalización:</span>
                <span class="text-slate-400 block sm:inline sm:ml-1">Fórmula táctica de descuento por fallo en examen.</span>
              </div>
            </div>
            <div class="flex items-center gap-2">
              <button onclick="window.app.setPenaltyRate(0.3333333333333333)" class="px-3 py-1.5 rounded-xl text-xs font-bold transition-all border ${currentPenalty > 0.3 ? 'bg-amber-500/20 text-amber-300 border-amber-500/40' : 'bg-slate-800 text-slate-400 border-slate-700'}">
                −0,33 (1/3 Oficial AGE)
              </button>
              <button onclick="window.app.setPenaltyRate(0.25)" class="px-3 py-1.5 rounded-xl text-xs font-bold transition-all border ${currentPenalty <= 0.26 ? 'bg-amber-500/20 text-amber-300 border-amber-500/40' : 'bg-slate-800 text-slate-400 border-slate-700'}">
                −0,25 (1/4 Alternativa)
              </button>
            </div>
          </div>

          <!-- FILTRO DE INTEGRIDAD NORMATIVA -->
          <div class="flex items-center justify-between bg-slate-950/60 p-3.5 rounded-2xl border border-slate-800/70">
            <div class="flex items-center gap-2.5 text-xs text-slate-300">
              <span class="text-emerald-400">🛡️</span>
              <div>
                <span class="font-bold text-white">Garantía de Integridad:</span>
                <span class="text-slate-400 block sm:inline sm:ml-1">Excluir preguntas que no tengan fuente legal contrastada.</span>
              </div>
            </div>
            <button onclick="window.app.toggleExcludeUnverified()" class="px-3 py-1.5 rounded-xl text-xs font-bold transition-all border ${isExcluding ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40' : 'bg-slate-800 text-slate-400 border-slate-700'}">
              ${isExcluding ? '✓ Activado (Estricto)' : 'Permitir Todo'}
            </button>
          </div>
        </div>

        <!-- SELECTOR DE MODALIDAD DE EXAMEN -->
        <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          <!-- 0. ATAQUE QUIRÚRGICO: SPRINT FUGAS (T2·T8·T1·T3) -->
          <div class="p-6 bg-gradient-to-br from-rose-950/75 via-slate-900 to-slate-900 border-2 border-rose-500/60 rounded-3xl text-left shadow-xl sm:col-span-2 lg:col-span-3 flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div class="space-y-1.5">
              <div class="flex flex-wrap items-center gap-2">
                <span class="text-2xl">🎯</span>
                <span class="px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase bg-rose-500/20 text-rose-300 border border-rose-500/40">
                  Ataque Quirúrgico &bull; Sprint 8D
                </span>
                <span class="px-2 py-0.5 rounded text-[10px] font-mono font-bold bg-slate-950 text-amber-300 border border-amber-500/30">
                  Prioridad x3 Falladas
                </span>
              </div>
              <h3 class="text-lg sm:text-xl font-black text-white">
                Sprint Fugas (T2&middot;T8&middot;T1&middot;T3)
              </h3>
              <p class="text-xs text-slate-300 leading-relaxed max-w-2xl">
                Batería ponderada sobre tus fugas reales: <strong>35% T2 (Ley 40)</strong> &bull; <strong>30% T8 (Correos/Ley 39)</strong> &bull; <strong>20% T3 (CUAGE/TREBEP)</strong> &bull; <strong>15% T1 (CE 1978)</strong>.
              </p>
            </div>
            <div class="flex flex-wrap items-center gap-2.5 shrink-0">
              <button onclick="window.app.startNewExam('fugas:20')" class="px-4 py-3 bg-rose-500 hover:bg-rose-400 active:scale-95 text-slate-950 font-black text-xs rounded-xl shadow transition-all">
                🎯 20 Preguntas (20m)
              </button>
              <button onclick="window.app.startNewExam('fugas:30')" class="px-4 py-3 bg-amber-400 hover:bg-amber-300 active:scale-95 text-slate-950 font-black text-xs rounded-xl shadow transition-all">
                🔥 30 Preguntas (30m)
              </button>
            </div>
          </div>

          <!-- 1. SIMULACRO OFICIAL INÉDITO (PREGUNTAS NUNCA VISTAS) -->
          <button onclick="window.app.startNewExam('inedito')" class="p-6 bg-gradient-to-br from-emerald-950/70 via-slate-900 to-slate-900 border-2 border-emerald-500/50 hover:border-emerald-400 rounded-3xl text-left transition-all hover:scale-[1.01] shadow-xl group sm:col-span-2 lg:col-span-2">
            <div class="flex items-center justify-between mb-2">
              <span class="text-3xl">🎖️</span>
              <span class="px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase bg-emerald-500/20 text-emerald-300 border border-emerald-500/40">
                ⭐ Modo Recomendado (Sin Sesgo)
              </span>
            </div>
            <h3 class="text-lg font-black text-white group-hover:text-emerald-300">
              Simulacro Oficial Inédito (Preguntas Nunca Vistas)
            </h3>
            <p class="text-xs text-slate-300 mt-1 leading-relaxed">
              60 ordinarias (20 comunes + 40 específicas) + 6 reservas seleccionadas <strong>exclusivamente de preguntas que no has visto antes</strong>. Mide tu preparación real sin el falso inflado de la memoria visual.
            </p>
            <div class="mt-3 flex flex-wrap items-center gap-3 text-[11px] text-emerald-300/90 font-mono">
              <span class="px-2 py-0.5 bg-emerald-950/80 rounded border border-emerald-500/30 font-bold">
                ${unseenCount} preguntas inéditas disponibles (${readiness.bankCoverage.unseenComun} comunes / ${readiness.bankCoverage.unseenEsp} específicas)
              </span>
              <span>60 min &bull; Penalización -1/3 &bull; Corte: 30 pts</span>
            </div>
          </button>

          <!-- 2. EXAMEN OFICIAL ÍNTEGRO AGE 25/02/2025 -->
          <button onclick="window.app.startNewExam('oficial_age_2025')" class="p-6 bg-gradient-to-br from-indigo-950/70 to-slate-900 border border-indigo-500/40 hover:border-indigo-400 rounded-3xl text-left transition-all hover:scale-[1.01] shadow-xl group">
            <div class="flex items-center justify-between mb-2">
              <span class="text-3xl">🏛️</span>
              <span class="px-2 py-0.5 rounded-full text-[10px] font-black uppercase bg-indigo-500/20 text-indigo-300 border border-indigo-500/40">
                Oficial 2025
              </span>
            </div>
            <h3 class="text-lg font-bold text-white group-hover:text-indigo-300">
              Examen Oficial AGE (25/02/2025)
            </h3>
            <p class="text-xs text-slate-400 mt-1 leading-relaxed">
              Las 60 preguntas del ejercicio unitario IV CUAGE en orden y opciones oficiales originales, con R1 incorporada por la anulación de P11.
            </p>
            <div class="mt-2 text-[11px] text-indigo-300/80 font-mono">
              60 preguntas &bull; 60 min &bull; Plantilla definitiva
            </div>
          </button>

          <!-- 3. EXAMEN OFICIAL ÍNTEGRO DEFENSA 01/02/2025 -->
          <button onclick="window.app.startNewExam('oficial_defensa_2025')" class="p-6 bg-gradient-to-br from-sky-950/70 to-slate-900 border border-sky-500/40 hover:border-sky-400 rounded-3xl text-left transition-all hover:scale-[1.01] shadow-xl group">
            <div class="flex items-center justify-between mb-2">
              <span class="text-3xl">⚔️</span>
              <span class="px-2 py-0.5 rounded-full text-[10px] font-black uppercase bg-sky-500/20 text-sky-300 border border-sky-500/40">
                Convocatoria Anterior
              </span>
            </div>
            <h3 class="text-lg font-bold text-white group-hover:text-sky-300">
              Examen Oficial Defensa (01/02/2025)
            </h3>
            <p class="text-xs text-slate-400 mt-1 leading-relaxed">
              59 preguntas operativas reales validadas del examen libre de E1 Defensa celebrado en la convocatoria anterior.
            </p>
            <div class="mt-2 text-[11px] text-sky-300/80 font-mono">
              59 preguntas &bull; 60 min &bull; Corte: 29.5 pts
            </div>
          </button>

          <!-- 4. SIMULACRO ALEATORIO GENERAL (BANCO 310) -->
          <button onclick="window.app.startNewExam('oficial')" class="p-6 bg-slate-900 border border-slate-800 hover:border-slate-700 rounded-3xl text-left transition-all hover:scale-[1.01] shadow-xl group">
            <div class="text-3xl mb-3">🎲</div>
            <h3 class="text-base font-bold text-white group-hover:text-slate-200">
              Simulacro General (Banco 310)
            </h3>
            <p class="text-xs text-slate-400 mt-1 leading-relaxed">
              60 ord. + 6 reservas barajadas del banco completo (310 preguntas auditadas).
            </p>
            <div class="mt-2 text-[11px] text-slate-400 font-mono">
              Sustitución por bloque &bull; 60 min
            </div>
          </button>

          <!-- 5. EXAMEN DE EVALUACIÓN FINAL RESERVADO -->
          <button onclick="window.app.startNewExam('evaluacion_final')" class="p-6 bg-gradient-to-br from-amber-950/60 to-slate-900 border border-amber-500/40 hover:border-amber-400 rounded-3xl text-left transition-all hover:scale-[1.01] shadow-xl group">
            <div class="flex items-center justify-between mb-2">
              <span class="text-3xl">🔒</span>
              <span class="px-2 py-0.5 rounded-full text-[10px] font-black uppercase bg-amber-500/20 text-amber-300 border border-amber-500/40">
                Diagnóstico 19-D
              </span>
            </div>
            <h3 class="text-base font-bold text-white group-hover:text-amber-300">
              Evaluación Final Reservada
            </h3>
            <p class="text-xs text-slate-400 mt-1 leading-relaxed">
              Simulacro de corte para evaluar si aseguras plaza (&ge; 42 netos). Requiere confirmación antes de iniciarlo.
            </p>
            <div class="mt-2 text-[11px] text-amber-300/80 font-mono">
              60 ord. + 6 res &bull; Margen de plaza
            </div>
          </button>

          <!-- 6. SPRINT 45' -->
          <button onclick="window.app.startNewExam('sprint45')" class="p-6 bg-gradient-to-br from-purple-950/70 to-slate-900 border border-purple-500/40 hover:border-purple-400 rounded-3xl text-left transition-all hover:scale-[1.01] shadow-xl group">
            <div class="text-3xl mb-3">⚡</div>
            <h3 class="text-base font-bold text-white group-hover:text-purple-300">Sprint 45' (45 Preguntas)</h3>
            <p class="text-xs text-slate-400 mt-1 leading-relaxed">
              Sesión contrarreloj de 45 preguntas equilibradas en 45 minutos. Ideal para entrenar ritmo y toma de decisiones bajo presión.
            </p>
            <div class="mt-2 text-[11px] text-purple-300/80">
              Corte: 22.5 pts netos &bull; 45 min
            </div>
          </button>

          <!-- 7. CAZA-TRAMPAS -->
          <button onclick="window.app.startNewExam('trampas')" class="p-6 bg-gradient-to-br from-amber-950/70 to-slate-900 border border-amber-500/40 hover:border-amber-400 rounded-3xl text-left transition-all hover:scale-[1.01] shadow-xl group">
            <div class="text-3xl mb-3">🎯</div>
            <h3 class="text-base font-bold text-white group-hover:text-amber-300">Caza-Trampas (20 Preguntas)</h3>
            <p class="text-xs text-slate-400 mt-1 leading-relaxed">
              Batería con distractores clásicos del tribunal (E0 vs E1/E2, plazos, 17–27ºC, doble sobre, inviolabilidad). 20 min.
            </p>
            <div class="mt-2 text-[11px] text-amber-300/80">
              Corte: 10 pts netos &bull; 20 min
            </div>
          </button>

          <!-- 8. LIMPIEZA SRS -->
          <button onclick="window.app.startSRSSession()" class="p-6 bg-gradient-to-br from-rose-950/70 to-slate-900 border border-rose-500/40 hover:border-rose-400 rounded-3xl text-left transition-all hover:scale-[1.01] shadow-xl group">
            <div class="text-3xl mb-3">🔁</div>
            <h3 class="text-lg font-bold text-white group-hover:text-rose-300">Limpieza Bóveda SRS</h3>
            <p class="text-xs text-slate-400 mt-1 leading-relaxed">
              Preguntas pendientes de repetición espaciada en las 4 cajas Leitner. 3 aciertos seguros seguidos para dominar.
            </p>
            <div class="mt-2 text-[11px] font-bold ${pendingSRS.length > 0 ? 'text-rose-400' : 'text-slate-400'}">
              ${pendingSRS.length > 0 ? `🔥 ${pendingSRS.length} preguntas listas para hoy` : '✓ Bóveda al día (repasar cajas)'}
            </div>
          </button>

          <!-- 9. BLOQUE COMÚN -->
          <button onclick="window.app.startNewExam('comun')" class="p-6 bg-slate-900 border border-slate-800 hover:border-indigo-500/40 rounded-3xl text-left transition-all hover:scale-[1.01] shadow-xl group">
            <div class="text-3xl mb-3">⚖️</div>
            <h3 class="text-base font-bold text-white group-hover:text-indigo-300">Bloque Común (33,3%)</h3>
            <p class="text-xs text-slate-400 mt-1 leading-relaxed">
              20 preguntas de los Temas 1 al 4 (Constitución, Gobierno, Personal Laboral CUAGE e Igualdad). 20 min. Corte: 10 pts.
            </p>
          </button>

          <!-- 10. BLOQUE ESPECÍFICO -->
          <button onclick="window.app.startNewExam('especifico')" class="p-6 bg-slate-900 border border-slate-800 hover:border-emerald-500/40 rounded-3xl text-left transition-all hover:scale-[1.01] shadow-xl group">
            <div class="text-3xl mb-3">🛡️</div>
            <h3 class="text-base font-bold text-white group-hover:text-emerald-300">Bloque Específico (66,7%)</h3>
            <p class="text-xs text-slate-400 mt-1 leading-relaxed">
              40 preguntas de los Temas 5 al 10 (Accesos, Paquetes, DIN 476, Correos, Recados y Averías/PRL). 40 min. Corte: 20 pts.
            </p>
          </button>

          <!-- 11. CUADERNO DE FALLADAS -->
          <button onclick="window.app.startNewExam('falladas')" class="p-6 bg-slate-900 border border-slate-800 hover:border-rose-500/40 rounded-3xl text-left transition-all hover:scale-[1.01] shadow-xl group">
            <div class="text-3xl mb-3">📓</div>
            <h3 class="text-base font-bold text-white group-hover:text-rose-300">
              Preguntas Falladas (${this.failedQuestions.size})
            </h3>
            <p class="text-xs text-slate-400 mt-1 leading-relaxed">
              Reentrena las preguntas de tu cuaderno de errores clásico hasta dominarlas a 0 fallos.
            </p>
          </button>
        </div>
      </div>
    `;
  }

  startNewExam(mode, examOptions = {}) {
    if (mode === 'evaluacion_final') {
      const confirmFinal = typeof window !== 'undefined' && typeof window.confirm === 'function'
        ? window.confirm('⚠️ ADVERTENCIA DE EVALUACIÓN FINAL 19-D:\n\nEste simulacro está reservado como prueba oficial de diagnóstico final antes del 19-D para medir si tienes plaza asegurada (>= 42 netos).\n\n¿Deseas iniciarlo ahora?')
        : true;
      if (!confirmFinal) return;
    }

    const isExcluding = this.excludeUnverified !== false;
    const pendingSRS = this.getPendingSRSItems ? this.getPendingSRSItems() : [];
    const sortedPending = [...pendingSRS].sort((a, b) => (a.box || 1) - (b.box || 1));
    const srsSource = sortedPending.length > 0
      ? sortedPending
      : Object.values(this.srsVault || {}).filter(it => !it.graduated).sort((a, b) => (a.box || 1) - (b.box || 1));

    const limitedSrs = (examOptions.srsLimit && srsSource.length > examOptions.srsLimit)
      ? srsSource.slice(0, examOptions.srsLimit)
      : srsSource;
    const srsSet = new Set(limitedSrs.map(it => Number(it.qId)));

    const session = initExamSessionState(this.allQuestions || this.questionBank, mode, {
      failedQuestionsSet: this.failedQuestions,
      srsQuestionIds: srsSet,
      srsVault: this.srsVault,
      srsLimit: examOptions.srsLimit || null,
      seenQuestionIds: this.getSeenQuestionIds(),
      allowUnverified: !isExcluding
    });

    if (session.error || !session.questions || session.questions.length === 0) {
      alert(session.error || 'No se han podido cargar preguntas para esta modalidad.');
      return;
    }

    if (this.examState.timerInterval) {
      clearInterval(this.examState.timerInterval);
      this.examState.timerInterval = null;
    }

    this.examState = {
      ...session,
      timerInterval: setInterval(() => {
        this.examState.timeRemaining--;
        this.updateTimerDisplay();
        if (this.examState.timeRemaining <= 0) {
          this.finishExam(true);
        }
      }, 1000)
    };
    this.saveActiveExam();

    this.setTab('simulador');
  }

  setupExamSession(questions, mode) {
    if (this.examState.timerInterval) {
      clearInterval(this.examState.timerInterval);
      this.examState.timerInterval = null;
    }

    const timeLimit = getTimeLimitForMode(mode, questions.length);

    this.examState = {
      mode: mode,
      status: 'running',
      questions: questions,
      currentIndex: 0,
      userAnswers: {},
      crossedOptions: {}, // { [qId]: [optIdx, ...] } Descarte táctico (-0,33)
      flagged: new Set(),
      initialTime: timeLimit,
      timeRemaining: timeLimit,
      timerInterval: null,
      filterReview: 'all',
      results: null
    };

    this.examState.timerInterval = setInterval(() => {
      this.examState.timeRemaining--;
      this.updateTimerDisplay();
      if (this.examState.timeRemaining <= 0) {
        this.finishExam(true);
      }
    }, 1000);
    this.saveActiveExam();

    this.setTab('simulador');
  }

  updateTimerDisplay() {
    const el = document.getElementById('exam-timer');
    if (!el) return;
    const mins = Math.floor(this.examState.timeRemaining / 60);
    const secs = this.examState.timeRemaining % 60;
    const formatted = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
    el.innerText = formatted;

    if (this.examState.timeRemaining <= 600) {
      el.classList.add('text-rose-400', 'animate-pulse');
      el.classList.remove('text-sky-400');
    }
  }

  renderActiveExam() {
    const q = this.examState.questions[this.examState.currentIndex];
    const totalQ = this.examState.questions.length;
    const hasReserves = isOfficialMode(this.examState.mode) && this.examState.questions.length >= 66;
    const isReserve = hasReserves && this.examState.currentIndex >= 60;
    const reserveNum = isReserve ? (this.examState.currentIndex - 59) : 0;
    const selectedOpt = this.examState.userAnswers[q.id];
    const isFlagged = this.examState.flagged.has(q.id);

    const answeredCount = Object.keys(this.examState.userAnswers).length;

    return `
      <div class="max-w-4xl mx-auto space-y-6 animate-fadeIn pb-16">
        <!-- BARRA SUPERIOR DE ESTADO DEL SIMULACRO -->
        <div class="sticky top-16 z-30 bg-slate-900/95 backdrop-blur-md border border-slate-800 rounded-2xl p-4 shadow-lg flex items-center justify-between gap-4">
          <div class="flex items-center gap-3">
            <span class="text-xs font-black uppercase px-2.5 py-1 rounded-lg ${isReserve ? 'bg-amber-500/20 text-amber-300 border border-amber-500/30' : 'bg-sky-500/20 text-sky-300 border border-sky-500/30'}">
              ${isReserve ? `⭐ RESERVA R${reserveNum} (${reserveNum <= 2 ? 'Común' : 'Específica'})` : `Pregunta ${this.examState.currentIndex + 1} de ${hasReserves ? 60 : totalQ}`}
            </span>
            <span class="text-xs text-slate-400 hidden sm:inline">
              ${answeredCount} de ${totalQ} respondidas
            </span>
          </div>

          <div class="flex items-center gap-4">
            <!-- CRONÓMETRO REGRESIVO -->
            <div class="flex items-center gap-2 bg-slate-950 px-3.5 py-1.5 rounded-xl border border-slate-800">
              <span class="text-xs">⏱️</span>
              <span id="exam-timer" class="font-mono font-black text-sm text-sky-400">
                ${Math.floor(this.examState.timeRemaining / 60)}:${String(this.examState.timeRemaining % 60).padStart(2, '0')}
              </span>
            </div>

            <button onclick="window.app.confirmFinishExam()" class="px-4 py-1.5 bg-rose-500 hover:bg-rose-400 active:scale-95 text-slate-950 font-extrabold text-xs rounded-xl shadow transition-all">
              Finalizar
            </button>
          </div>
        </div>

        <!-- AVISO DE CONVOCATORIA OFICIAL -->
        ${isOfficialMode(this.examState.mode) ? `
          <div class="p-3.5 bg-sky-950/40 border border-sky-500/30 rounded-2xl flex items-start gap-2.5 text-xs text-sky-200">
            <span class="text-base shrink-0">🏛️</span>
            <div class="space-y-1">
              <div><strong>Convocatoria Oficial E1 Defensa (Resolución 430/38310/2026, Anexo V):</strong></div>
              <div>• Modalidad: ${this.examState.mode === 'inedito' ? 'Simulacro Oficial Inédito (Preguntas Nuevas)' : this.examState.mode === 'oficial_age_2025' ? 'Examen Oficial Íntegro AGE (25/02/2025)' : this.examState.mode === 'oficial_defensa_2025' ? 'Examen Oficial Íntegro Defensa (01/02/2025)' : 'Simulacro Tipo Examen'}.</div>
              <div>• Duración: 60 minutos &bull; Penalización oficial: -1/3 &bull; Umbral de corte mínimo: 30 netos (50%).</div>
            </div>
          </div>
        ` : ''}

        <!-- TARJETA DE PREGUNTA PRINCIPAL -->
        <div class="bg-slate-900 border border-slate-800 rounded-3xl p-6 sm:p-8 shadow-xl space-y-6">
          <div class="flex items-start justify-between gap-4">
            <div class="flex flex-wrap items-center gap-2">
              <span class="text-[11px] font-extrabold uppercase px-2 py-0.5 rounded bg-slate-800 text-sky-400">
                ${this.escapeHtml(q.topic)}
              </span>
              ${this.getSourceBadge(q.sourceType, q.isRealExam2025)}
              <span class="text-[11px] text-slate-500 font-mono">ID #${q.id}</span>
            </div>
            <button type="button" onclick="window.app.toggleFlag(${q.id})" class="px-3 py-1.5 rounded-lg text-xs font-extrabold border transition-colors flex items-center gap-1.5 ${isFlagged ? 'bg-rose-500/20 border-rose-500/60 text-rose-300 shadow-sm shadow-rose-500/20' : 'bg-slate-800 border-slate-700 text-amber-300 hover:border-amber-400/50 hover:text-amber-200'}">
              <span>⚠️</span>
              <span>${isFlagged ? 'Marcada Duda (<50%)' : 'Duda (<50%)'}</span>
            </button>
          </div>

          ${isFlagged ? `
            <div class="px-3.5 py-2 rounded-xl bg-rose-500/10 border border-rose-500/30 text-[11px] text-rose-200 flex items-center justify-between gap-2">
              <span>⚠️ <strong>Regla anti-penalización (−0,33):</strong> Si no descartas al menos 2 opciones, déjala en blanco para proteger tu nota.</span>
              ${selectedOpt !== undefined ? `<button type="button" onclick="window.app.clearAnswer(${q.id})" class="px-2 py-0.5 rounded bg-slate-900 border border-rose-500/40 text-rose-300 font-bold shrink-0 hover:bg-rose-500/20">Dejar en blanco</button>` : ''}
            </div>
          ` : ''}

          <div class="text-base sm:text-xl font-bold text-white leading-relaxed">
            ${this.escapeHtml(q.question)}
          </div>

          <!-- INDICADOR TÁCTICO DE DESCARTE (-0,33) -->
          <div class="flex flex-wrap items-center justify-between gap-2 pt-2 px-1 text-xs">
            <div class="flex items-center gap-1.5 text-slate-400">
              <span class="text-amber-400">💡</span>
              <span><strong>Descarte Táctico (−0,33):</strong> Clic derecho, doble clic o pulsa ✂️ para tachar distractores.</span>
            </div>
            ${(() => {
              const crossedList = this.examState.crossedOptions[q.id] || [];
              const remaining = 4 - crossedList.length;
              const isFavorable = crossedList.length >= 2;
              return `
                <div class="font-bold flex items-center gap-1.5 ${isFavorable ? 'text-emerald-400' : crossedList.length === 1 ? 'text-amber-400' : 'text-slate-400'}">
                  <span>Viables:</span>
                  <span class="px-2 py-0.5 rounded-md ${isFavorable ? 'bg-emerald-500/20 border border-emerald-500/30 text-emerald-300' : 'bg-slate-800 text-slate-300'}">
                    ${remaining} de 4 ${isFavorable ? '🎯 ¡Compensa arriesgarse!' : ''}
                  </span>
                </div>
              `;
            })()}
          </div>

          <!-- BARRA DE CONFIANZA TÁCTICA (METACOGNICIÓN Y VALOR ESPERADO) -->
          <div class="p-3 bg-slate-950/80 rounded-2xl border border-slate-800 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2.5">
            <div class="flex items-center gap-2 text-xs text-slate-300">
              <span class="text-sm">🎯</span>
              <span class="font-bold text-white">Nivel de Confianza:</span>
              <span class="text-slate-400 text-[11px] hidden sm:inline">Calibra tu convicción antes de responder para evaluar tu EV.</span>
            </div>
            <div class="flex items-center gap-1.5 w-full sm:w-auto">
              ${(() => {
                const currentConf = (this.examState.confidenceLevels && this.examState.confidenceLevels[q.id]) || 'segura';
                return `
                  <button type="button" onclick="window.app.setConfidence(${q.id}, 'segura')" class="flex-1 sm:flex-initial px-3 py-1.5 rounded-xl text-xs font-bold transition-all border ${currentConf === 'segura' ? 'bg-emerald-500/25 border-emerald-500 text-emerald-300 shadow-sm shadow-emerald-500/20' : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-white'}">
                    🟢 Segura
                  </button>
                  <button type="button" onclick="window.app.setConfidence(${q.id}, 'duda')" class="flex-1 sm:flex-initial px-3 py-1.5 rounded-xl text-xs font-bold transition-all border ${currentConf === 'duda' ? 'bg-amber-500/25 border-amber-500 text-amber-300 shadow-sm shadow-amber-500/20' : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-white'}">
                    🟡 Duda 50/50
                  </button>
                  <button type="button" onclick="window.app.setConfidence(${q.id}, 'riesgo')" class="flex-1 sm:flex-initial px-3 py-1.5 rounded-xl text-xs font-bold transition-all border ${currentConf === 'riesgo' ? 'bg-rose-500/25 border-rose-500 text-rose-300 shadow-sm shadow-rose-500/20' : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-white'}">
                    🔴 Duda (&lt;50%)
                  </button>
                `;
              })()}
            </div>
          </div>

          <!-- OPCIONES A, B, C, D (GRANDES TÁCTILES CON DESCARTE TÁCTICO) -->
          <div class="space-y-3 pt-2">
            ${q.options.map((opt, idx) => {
              const letter = ['A', 'B', 'C', 'D'][idx];
              const isSelected = selectedOpt === idx;
              const crossedList = this.examState.crossedOptions[q.id] || [];
              const isCrossed = crossedList.includes(idx);
              return `
                <div class="relative group">
                  <button
                    onclick="window.app.handleOptionClick(${q.id}, ${idx})"
                    oncontextmenu="event.preventDefault(); window.app.toggleCrossOption(${q.id}, ${idx}, event)"
                    ondblclick="window.app.toggleCrossOption(${q.id}, ${idx}, event)"
                    class="w-full text-left p-4 sm:p-5 pr-14 rounded-2xl border transition-all flex items-start gap-4 active:scale-[0.99] select-none ${
                      isCrossed
                        ? 'option-crossed'
                        : isSelected
                          ? 'bg-sky-500/15 border-sky-400 text-white font-medium shadow-md shadow-sky-500/10'
                          : 'bg-slate-950/70 border-slate-800 hover:bg-slate-800/80 hover:border-slate-700 text-slate-300'
                    }">
                    <span class="w-7 h-7 shrink-0 rounded-lg flex items-center justify-center font-black text-xs ${
                      isCrossed
                        ? 'bg-rose-950/60 text-rose-400 border border-rose-800/50'
                        : isSelected
                          ? 'bg-sky-400 text-slate-950'
                          : 'bg-slate-800 text-slate-400'
                    }">
                      ${letter}
                    </span>
                    <span class="text-sm sm:text-base leading-relaxed pt-0.5 ${isCrossed ? 'line-through decoration-rose-500 decoration-2' : ''}">
                      ${this.escapeHtml(opt)}
                    </span>
                  </button>

                  <!-- BOTÓN TÁCTIL DE TACHAR/DESCARTAR (MOBILE & DESKTOP) -->
                  <button
                    type="button"
                    onclick="window.app.toggleCrossOption(${q.id}, ${idx}, event)"
                    title="${isCrossed ? 'Restaurar opción descartada' : 'Tachar / Descartar opción (−0,33)'}"
                    class="absolute right-3 top-1/2 -translate-y-1/2 px-2.5 py-1.5 rounded-xl border text-xs font-bold transition-all flex items-center gap-1 ${
                      isCrossed
                        ? 'bg-rose-500/20 border-rose-500/50 text-rose-300 hover:bg-rose-500/30'
                        : 'bg-slate-900/90 border-slate-800 text-slate-400 hover:text-rose-400 hover:border-rose-500/40 opacity-70 group-hover:opacity-100'
                    }">
                    <span>${isCrossed ? '↩️' : '✂️'}</span>
                    <span class="hidden sm:inline text-[10px] uppercase font-bold">${isCrossed ? 'Tachada' : 'Tachar'}</span>
                  </button>
                </div>
              `;
            }).join('')}
          </div>

          <!-- BOTÓN PARA DEJAR EN BLANCO -->
          ${selectedOpt !== undefined ? `
            <div class="pt-2 text-right">
              <button onclick="window.app.clearAnswer(${q.id})" class="text-xs text-slate-400 hover:text-rose-400 underline font-medium">
                Dejar en Blanco (No resta)
              </button>
            </div>
          ` : ''}
        </div>

        <!-- NAVEGACIÓN Y REJILLA RÁPIDA -->
        <div class="flex items-center justify-between gap-3">
          <button onclick="window.app.prevQuestion()" ${this.examState.currentIndex === 0 ? 'disabled' : ''} class="px-5 py-3 rounded-xl bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-white font-bold text-xs sm:text-sm transition-all">
            &larr; Anterior
          </button>

          <button onclick="window.app.toggleGridModal()" class="px-4 py-3 rounded-xl bg-slate-900 border border-slate-800 hover:border-slate-700 text-slate-300 font-bold text-xs sm:text-sm flex items-center gap-1.5">
            <span>🔢</span> Ver Rejilla (${answeredCount}/${totalQ})
          </button>

          <button onclick="window.app.nextQuestion()" ${this.examState.currentIndex === totalQ - 1 ? 'disabled' : ''} class="px-5 py-3 rounded-xl bg-sky-500 hover:bg-sky-400 disabled:opacity-40 text-slate-950 font-extrabold text-xs sm:text-sm transition-all">
            Siguiente &rarr;
          </button>
        </div>

        <!-- REJILLA DE NAVEGACIÓN RÁPIDA -->
        <div id="exam-grid-container" class="bg-slate-900 border border-slate-800 rounded-3xl p-6 shadow-xl space-y-4">
          <div class="flex items-center justify-between">
            <h4 class="text-sm font-bold text-white flex items-center gap-2">
              <span>🗺️</span> Cuadrícula Táctil de Navegación Rápida
            </h4>
            <div class="flex items-center gap-3 text-[11px] text-slate-400">
              <span class="flex items-center gap-1"><span class="w-2.5 h-2.5 rounded bg-sky-400 inline-block"></span> Respondida</span>
              <span class="flex items-center gap-1"><span class="w-2.5 h-2.5 rounded bg-slate-800 inline-block"></span> Blanco</span>
              <span class="flex items-center gap-1"><span class="w-2.5 h-2.5 rounded bg-amber-400 inline-block"></span> Duda</span>
            </div>
          </div>

          <!-- PREGUNTAS DEL EXAMEN -->
          <div>
            <div class="text-[11px] font-bold text-slate-400 uppercase mb-2">
              ${this.examState.questions.length > 60 ? 'Preguntas Ordinarias (1 a 60)' : `Preguntas del Examen (1 a ${this.examState.questions.length})`}
            </div>
            <div class="grid grid-cols-6 sm:grid-cols-10 md:grid-cols-12 gap-2">
              ${(this.examState.questions.length > 60 ? this.examState.questions.slice(0, 60) : this.examState.questions).map((ques, idx) => {
                const isCurrent = idx === this.examState.currentIndex;
                const hasAns = this.examState.userAnswers[ques.id] !== undefined;
                const isDuda = this.examState.flagged.has(ques.id);

                let bgClass = 'bg-slate-800 text-slate-400 border-slate-700';
                if (hasAns) bgClass = 'bg-sky-500/20 text-sky-300 border-sky-500/50';
                if (isDuda) bgClass = 'bg-amber-500/20 text-amber-300 border-amber-500/50';
                if (isCurrent) bgClass += ' ring-2 ring-white font-black';

                return `
                  <button onclick="window.app.jumpToQuestion(${idx})" class="h-9 rounded-lg border text-xs font-bold transition-all flex items-center justify-center ${bgClass}">
                    ${idx + 1}
                  </button>
                `;
              }).join('')}
            </div>
          </div>

          <!-- 6 PREGUNTAS DE RESERVA (SI ES MODO OFICIAL) -->
          ${this.examState.questions.length > 60 ? `
            <div class="pt-3 border-t border-slate-800">
              <div class="text-[11px] font-bold text-amber-400 uppercase mb-2 flex items-center gap-1.5">
                <span>⭐</span> Preguntas de Reserva (R1 a R6) &bull; Clave ante Anulaciones
              </div>
              <div class="grid grid-cols-6 gap-2">
                ${this.examState.questions.slice(60, 66).map((ques, rIdx) => {
                  const realIdx = 60 + rIdx;
                  const isCurrent = realIdx === this.examState.currentIndex;
                  const hasAns = this.examState.userAnswers[ques.id] !== undefined;
                  const isDuda = this.examState.flagged.has(ques.id);

                  let bgClass = 'bg-amber-500/10 text-amber-400 border-amber-500/30';
                  if (hasAns) bgClass = 'bg-amber-500 text-slate-950 font-black border-amber-400';
                  if (isCurrent) bgClass += ' ring-2 ring-white';

                  return `
                    <button onclick="window.app.jumpToQuestion(${realIdx})" class="h-9 rounded-lg border text-xs font-bold transition-all flex items-center justify-center ${bgClass}">
                      R${rIdx + 1}
                    </button>
                  `;
                }).join('')}
              </div>
            </div>
          ` : ''}
        </div>
      </div>
    `;
  }

  handleOptionClick(qId, optIdx) {
    const crossed = this.examState.crossedOptions[qId] || [];
    if (crossed.includes(optIdx)) {
      this.examState.crossedOptions[qId] = crossed.filter(i => i !== optIdx);
    }
    this.selectAnswer(qId, optIdx);
  }

  toggleCrossOption(qId, optIdx, event) {
    if (event) {
      event.stopPropagation();
      if (event.preventDefault) event.preventDefault();
    }
    if (!this.examState.crossedOptions[qId]) {
      this.examState.crossedOptions[qId] = [];
    }
    const crossed = this.examState.crossedOptions[qId];
    const foundIdx = crossed.indexOf(optIdx);
    if (foundIdx >= 0) {
      crossed.splice(foundIdx, 1);
    } else {
      crossed.push(optIdx);
      if (this.examState.userAnswers[qId] === optIdx) {
        delete this.examState.userAnswers[qId];
      }
    }
    this.renderSimulatorUpdate();
  }

  selectAnswer(qId, optIdx) {
    this.examState.userAnswers[qId] = optIdx;
    if (!this.examState.confidenceLevels) {
      this.examState.confidenceLevels = {};
    }
    if (!this.examState.confidenceLevels[qId]) {
      this.examState.confidenceLevels[qId] = 'segura';
    }
    this.renderSimulatorUpdate();
  }

  setConfidence(qId, level) {
    if (!this.examState.confidenceLevels) {
      this.examState.confidenceLevels = {};
    }
    this.examState.confidenceLevels[qId] = level;
    if (this.examState.flagged) {
      if (level === 'riesgo') {
        this.examState.flagged.add(qId);
      } else if (level === 'segura') {
        this.examState.flagged.delete(qId);
      }
    }
    this.renderSimulatorUpdate();
  }

  clearAnswer(qId) {
    delete this.examState.userAnswers[qId];
    this.renderSimulatorUpdate();
  }

  toggleFlag(qId) {
    if (!this.examState.confidenceLevels) {
      this.examState.confidenceLevels = {};
    }
    if (this.examState.flagged.has(qId)) {
      this.examState.flagged.delete(qId);
      if (this.examState.confidenceLevels[qId] === 'riesgo') {
        this.examState.confidenceLevels[qId] = 'segura';
      }
    } else {
      this.examState.flagged.add(qId);
      if (!this.examState.confidenceLevels[qId] || this.examState.confidenceLevels[qId] === 'segura') {
        this.examState.confidenceLevels[qId] = 'riesgo';
      }
    }
    this.renderSimulatorUpdate();
  }

  prevQuestion() {
    if (this.examState.currentIndex > 0) {
      this.examState.currentIndex--;
      this.renderSimulatorUpdate();
    }
  }

  nextQuestion() {
    if (this.examState.currentIndex < this.examState.questions.length - 1) {
      this.examState.currentIndex++;
      this.renderSimulatorUpdate();
    }
  }

  jumpToQuestion(idx) {
    this.examState.currentIndex = idx;
    this.renderSimulatorUpdate();
  }

  toggleGridModal() {
    const el = document.getElementById('exam-grid-container');
    if (el) el.scrollIntoView({ behavior: 'smooth' });
  }

  renderSimulatorUpdate() {
    this.saveActiveExam();
    const mainContainer = document.getElementById('app-main-content');
    if (mainContainer && this.activeTab === 'simulador') {
      mainContainer.innerHTML = this.renderSimulator();
    }
  }

  handleKeyboardShortcuts(e) {
    if (['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName)) return;

    // 1. ATAJOS EN EL SIMULADOR DE EXAMEN
    if (this.activeTab === 'simulador' && this.examState.status === 'running') {
      const key = e.key.toUpperCase();
      const currentQ = this.examState.questions[this.examState.currentIndex];
      if (!currentQ) return;

      if (['1', 'A'].includes(key)) this.handleOptionClick(currentQ.id, 0);
      else if (['2', 'B'].includes(key)) this.handleOptionClick(currentQ.id, 1);
      else if (['3', 'C'].includes(key)) this.handleOptionClick(currentQ.id, 2);
      else if (['4', 'D'].includes(key)) this.handleOptionClick(currentQ.id, 3);
      else if (e.key === 'ArrowRight') this.nextQuestion();
      else if (e.key === 'ArrowLeft') this.prevQuestion();
      return;
    }

    // 2. ATAJOS EN EL MÓDULO DE FLASHCARDS (LEITNER)
    if (this.activeTab === 'flashcards') {
      const deck = this.flashcardState.sessionDeck;
      if (!deck || deck.length === 0 || this.flashcardState.currentIndex >= deck.length) return;
      const currentCard = deck[this.flashcardState.currentIndex];
      if (!currentCard) return;

      if (e.code === 'Space' || e.key === 'Enter') {
        e.preventDefault();
        this.flipCard();
      } else if (e.key === '1') {
        e.preventDefault();
        this.rateCard(currentCard.id, 'fallada');
      } else if (e.key === '2') {
        e.preventDefault();
        this.rateCard(currentCard.id, 'duda');
      } else if (e.key === '3') {
        e.preventDefault();
        this.rateCard(currentCard.id, 'facil');
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        this.nextCard();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        this.prevCard();
      }
      return;
    }

    // 3. ATAJOS EN EL DRILL RÁFAGA DE CIFRAS (2 MINUTOS)
    if (this.activeTab === 'estudio' && this.cifrasDrillState && this.cifrasDrillState.status === 'running') {
      const key = e.key.toUpperCase();
      if (['1', 'A'].includes(key)) {
        e.preventDefault();
        this.answerCifrasDrill(0);
      } else if (['2', 'B'].includes(key)) {
        e.preventDefault();
        this.answerCifrasDrill(1);
      } else if (['3', 'C'].includes(key)) {
        e.preventDefault();
        this.answerCifrasDrill(2);
      } else if (['4', 'D'].includes(key)) {
        e.preventDefault();
        this.answerCifrasDrill(3);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        this.exitCifrasDrill();
      }
      return;
    }

    // 4. ATAJOS EN EL MÓDULO DE PODCAST & AUDIO
    if (this.activeTab === 'podcast') {
      if (e.code === 'Space') {
        e.preventDefault();
        this.togglePlayPodcast();
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        this.seekAudio(15);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        this.seekAudio(-15);
      } else if (e.key === '1') {
        e.preventDefault();
        this.setAudioPlaybackRate(1.0);
      } else if (e.key === '2') {
        e.preventDefault();
        this.setAudioPlaybackRate(1.2);
      } else if (e.key === '3') {
        e.preventDefault();
        this.setAudioPlaybackRate(1.5);
      }
      return;
    }
  }

  confirmFinishExam() {
    const total = this.examState.questions.length;
    const unanswered = total - Object.keys(this.examState.userAnswers).length;
    let msg = unanswered > 0
      ? `Tienes ${unanswered} preguntas en blanco. ¿Deseas finalizar y calificar ahora?`
      : '¿Deseas finalizar y calificar el simulacro ahora?';

    if (this.examState.mode === 'srs' && unanswered > Math.floor(total / 2)) {
      msg = `⚠️ AVISO BÓVEDA SRS: Tienes ${unanswered} de ${total} tarjetas sin responder.\n\nSi finalizas dejándolas en blanco, volverán automáticamente a la Caja 1 (repaso diario) y perderán su progreso de graduación.\n\n¿Seguro que quieres finalizar ahora?`;
    }

    if (confirm(msg)) {
      this.finishExam(false);
    }
  }

  finishExam(isTimeout = false) {
    if (this.examState.timerInterval) {
      clearInterval(this.examState.timerInterval);
      this.examState.timerInterval = null;
    }

    this.calculateResults();
    this.examState.status = 'finished';
    this.saveHistory(this.examState.results);
    this.clearActiveExam();

    if (typeof window !== 'undefined' && typeof CustomEvent !== 'undefined') {
      window.dispatchEvent(new CustomEvent('opo:test-finished', {
        detail: {
          mode: this.examState.mode,
          questionsCount: this.examState.questions ? this.examState.questions.length : 0,
          netScore: this.examState.results ? this.examState.results.netScore : 0
        }
      }));
    }

    this.setTab('simulador');
  }

  // CÁLCULO DE RESULTADOS CON MOTOR IMPARCIAL Y RIGUROSO
  calculateResults() {
    const penaltyRate = (this.settings && this.settings.penaltyRate !== undefined) ? this.settings.penaltyRate : 0.3333333333333333;
    const results = calculateExamScore({
      mode: this.examState.mode,
      questions: this.examState.questions,
      userAnswers: this.examState.userAnswers,
      timeRemaining: this.examState.timeRemaining,
      initialTime: this.examState.initialTime || 3600,
      confidenceLevels: this.examState.confidenceLevels || {},
      flagged: this.examState.flagged || [],
      penaltyRate: penaltyRate
    });

    // Actualizar cuaderno de falladas
    results.newlySucceededIds.forEach(id => this.failedQuestions.delete(id));
    results.newlyFailedIds.forEach(id => this.failedQuestions.add(id));
    try {
      localStorage.setItem(STORAGE_KEYS.FAILED_QIDS, JSON.stringify(Array.from(this.failedQuestions)));
    } catch (e) {}

    // Bóveda Leitner SRS: captura automática de fallos, dudas y respuestas
    if (results.reviewList) {
      results.reviewList.forEach(item => {
        const qId = item.id || item.question?.id;
        const conf = item.confidence || (this.examState.confidenceLevels && this.examState.confidenceLevels[qId]) || 'segura';
        if (this.captureQuestionForSRS) {
          this.captureQuestionForSRS(qId, conf, item.isCorrect, item.isBlank);
        }
      });
    }

    this.examState.results = results;
  }

  renderExamResults() {
    const res = this.examState.results;
    if (!res) return this.renderSimulatorLauncher();

    const filteredReviews = res.reviewList.filter(item => {
      if (this.examState.filterReview === 'wrong') return !item.isCorrect && !item.isBlank;
      if (this.examState.filterReview === 'correct') return item.isCorrect;
      if (this.examState.filterReview === 'blank') return item.isBlank;
      return true;
    });

    const minsSpent = Math.floor(res.timeSpentSecs / 60);
    const secsSpent = res.timeSpentSecs % 60;
    const timeSpentStr = `${minsSpent} min ${secsSpent} s`;

    return `
      <div class="max-w-4xl mx-auto space-y-8 animate-fadeIn pb-16">
        <!-- CABECERA DE RESULTADOS -->
        <div class="bg-gradient-to-br ${res.passed ? 'from-emerald-950 via-slate-900 to-slate-900 border-emerald-500/50' : 'from-rose-950 via-slate-900 to-slate-900 border-rose-500/50'} border rounded-3xl p-6 sm:p-10 shadow-2xl text-center space-y-4">
          <div class="inline-flex items-center gap-2 px-4 py-1 rounded-full text-xs font-black uppercase ${res.passed ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/30' : 'bg-rose-500/20 text-rose-400 border border-rose-500/30'}">
            ${res.passed ? '🎉 ¡APROBADO!' : '❌ NO APTO (Por debajo del corte)'}
          </div>

          <h2 class="text-4xl sm:text-6xl font-black text-white">
            ${res.netScore} <span class="text-xl sm:text-2xl font-medium text-slate-400">/ ${res.totalGraded} Netos</span>
          </h2>

          <p class="text-xs sm:text-sm text-slate-300 max-w-xl mx-auto leading-relaxed">
            ${res.passed
              ? `Has superado el umbral del 50% (${res.cutoffScore} puntos netos) establecido en las bases de la convocatoria oficial (Anexo V).`
              : `Para superar el umbral del 50% establecido en el Anexo V necesitabas un mínimo de ${res.cutoffScore} puntos netos. Repasa tus errores en el solucionario abajo.`}
          </p>

          ${res.rawNetScore !== res.netScore ? `
            <div class="text-[11px] text-slate-400 bg-slate-950/60 inline-block px-3 py-1 rounded-lg border border-slate-800">
              Puntuación bruta teórica sin truncar: <strong>${res.rawNetScore} pts</strong> (calificación ajustada a suelo 0,00 pts según bases oficiales).
            </div>
          ` : ''}

          <!-- 4 TARJETAS RESUMEN -->
          <div class="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-4">
            <div class="bg-slate-950/80 p-3.5 rounded-xl border border-slate-800">
              <div class="text-[11px] font-bold text-slate-400">Aciertos (+1,00)</div>
              <div class="text-xl font-black text-emerald-400 mt-1">${res.correct}</div>
            </div>
            <div class="bg-slate-950/80 p-3.5 rounded-xl border border-slate-800">
              <div class="text-[11px] font-bold text-slate-400">Fallos (${res.penaltyRate > 0.3 ? '-0,33' : '-0,25'})</div>
              <div class="text-xl font-black text-rose-400 mt-1">${res.wrong}</div>
            </div>
            <div class="bg-slate-950/80 p-3.5 rounded-xl border border-slate-800">
              <div class="text-[11px] font-bold text-slate-400">En Blanco (0,00)</div>
              <div class="text-xl font-black text-slate-400 mt-1">${res.blank}</div>
            </div>
            <div class="bg-slate-950/80 p-3.5 rounded-xl border border-slate-800">
              <div class="text-[11px] font-bold text-slate-400">Tiempo Invertido</div>
              <div class="text-sm font-bold text-sky-400 mt-1">${timeSpentStr}</div>
            </div>
          </div>

          <!-- INDICADOR META DE PLAZA FIJA (>= 50,00 NETOS) & DISCIPLINA DE BLANCO -->
          <div class="grid grid-cols-1 md:grid-cols-2 gap-3 pt-2 text-left">
            ${res.plazaMeta ? (() => {
              const pm = res.plazaMeta;
              const pctPlaza = Math.min(100, Math.max(0, Math.round((pm.referenceScore / pm.target) * 100)));
              const gapAbs = Math.abs(pm.distance).toFixed(2).replace('.', ',');
              return `
                <div class="bg-slate-950/90 p-4 rounded-2xl border ${pm.achieved ? 'border-emerald-500/50' : 'border-amber-500/40'} space-y-2">
                  <div class="flex items-center justify-between text-xs font-black uppercase">
                    <span class="${pm.achieved ? 'text-emerald-400' : 'text-amber-300'}">🏆 Meta Plaza Fija (&ge; 50,00 netos)</span>
                    <span class="font-mono text-white">${pm.referenceScore.toFixed(2).replace('.', ',')} / 50,00</span>
                  </div>
                  <div class="w-full bg-slate-900 rounded-full h-2.5 border border-slate-800 overflow-hidden">
                    <div class="h-full rounded-full ${pm.achieved ? 'bg-emerald-500' : 'bg-amber-400'}" style="width: ${pctPlaza}%"></div>
                  </div>
                  <div class="text-[11px] ${pm.achieved ? 'text-emerald-300' : 'text-slate-300'}">
                    ${pm.achieved
                      ? `¡Objetivo de Plaza superado en <strong>+${gapAbs} ptos</strong>${pm.isOfficial60Scale ? '' : ' (proyección /60)'}!`
                      : `Distancia exacta hasta Plaza Fija (50,00): <strong class="text-amber-300">−${gapAbs} ptos netos</strong>${pm.isOfficial60Scale ? '' : ' (escala /60)'}.`}
                  </div>
                </div>
              `;
            })() : ''}

            ${res.dudaDiscipline ? (() => {
              const dd = res.dudaDiscipline;
              const recStr = dd.recoverableIfBlank.toFixed(2).replace('.', ',');
              return `
                <div class="bg-slate-950/90 p-4 rounded-2xl border border-rose-500/35 space-y-1.5">
                  <div class="flex items-center justify-between text-xs font-black uppercase text-rose-300">
                    <span>⚠️ Disciplina de Blanco (&minus;0,33)</span>
                    <span class="font-mono">${dd.markedCount} marcadas Duda</span>
                  </div>
                  <div class="text-sm font-black text-white">
                    ${dd.answeredWrong > 0
                      ? `Has perdido <span class="text-rose-400">−${recStr} ptos</span> en ${dd.answeredWrong} dudas falladas`
                      : dd.markedCount > 0
                        ? `¡Cero pérdida en dudas! (${dd.leftBlank} en blanco, ${dd.answeredCorrect} acertadas)`
                        : 'Sin preguntas marcadas como ⚠️ Duda (<50%)'}
                  </div>
                  <div class="text-[11px] text-slate-300">
                    ${dd.answeredWrong > 0
                      ? `Habrías recuperado <strong class="text-emerald-400">+${recStr} ptos netos</strong> dejándolas en blanco (+0,33 por fallo evitado).`
                      : `Dejadas en blanco: <strong>${dd.leftBlank}</strong> &bull; Acertadas: <strong>${dd.answeredCorrect}</strong>.`}
                  </div>
                </div>
              `;
            })() : ''}
          </div>

          <!-- DESGLOSE POR BLOQUE OFICIAL (COMÚN 33,3% VS ESPECÍFICO 66,7%) -->
          ${res.blockScores && res.blockScores.comun.total > 0 && res.blockScores.especifico.total > 0 ? `
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 text-left">
              <div class="bg-slate-950/80 p-4 rounded-xl border border-indigo-500/30">
                <div class="flex items-center justify-between text-indigo-400 font-bold text-xs uppercase mb-1">
                  <span>⚖️ Bloque Común (33,3%)</span>
                  <span class="font-mono">${res.blockScores.comun.pct}% precisión</span>
                </div>
                <div class="text-white text-base font-black">
                  ${res.blockScores.comun.net} pts netos <span class="text-xs text-slate-400 font-normal">(${res.blockScores.comun.correct} aciertos / ${res.blockScores.comun.wrong} fallos)</span>
                </div>
              </div>
              <div class="bg-slate-950/80 p-4 rounded-xl border ${res.blockScores.especifico.pct < 65 ? 'border-rose-500/40 bg-rose-950/20' : 'border-emerald-500/30'}">
                <div class="flex items-center justify-between text-emerald-400 font-bold text-xs uppercase mb-1">
                  <span>🛡️ Bloque Específico (66,7%)</span>
                  <span class="font-mono ${res.blockScores.especifico.pct < 65 ? 'text-rose-400 font-black' : ''}">${res.blockScores.especifico.pct}% precisión</span>
                </div>
                <div class="text-white text-base font-black">
                  ${res.blockScores.especifico.net} pts netos <span class="text-xs text-slate-400 font-normal">(${res.blockScores.especifico.correct} aciertos / ${res.blockScores.especifico.wrong} fallos)</span>
                </div>
              </div>
            </div>
          ` : ''}

          <!-- TARJETA DE AUDITORÍA METACOGNITIVA & RENTABILIDAD DEL RIESGO (EV) -->
          ${res.confidenceBreakdown ? `
            <div class="bg-slate-950/90 border border-indigo-500/30 rounded-2xl p-5 text-left space-y-3 mt-4">
              <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div class="flex items-center gap-2">
                  <span class="text-base">🧠</span>
                  <span class="font-bold text-white text-sm">Auditoría Metacognitiva & Rentabilidad del Riesgo (EV)</span>
                </div>
                <span class="text-xs font-mono font-bold px-2 py-0.5 rounded-lg ${res.totalRiskNet >= 0 ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30' : 'bg-rose-500/20 text-rose-300 border border-rose-500/30'}">
                  Balance en Dudas/Riesgo: ${res.totalRiskNet >= 0 ? '+' : ''}${res.totalRiskNet.toFixed(2)} pts
                </span>
              </div>

              <div class="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1 text-xs">
                <div class="bg-slate-900/90 p-3 rounded-xl border border-emerald-500/20">
                  <div class="flex items-center justify-between text-emerald-400 font-bold mb-1">
                    <span>🟢 Segura (100%)</span>
                    <span>${res.confidenceBreakdown.segura.count} resp.</span>
                  </div>
                  <div class="text-slate-300 text-[11px] space-y-0.5">
                    <div>Aciertos: <strong>${res.confidenceBreakdown.segura.correct}</strong> | Fallos: <strong>${res.confidenceBreakdown.segura.wrong}</strong></div>
                    <div>Precisión: <strong>${res.confidenceBreakdown.segura.pct !== null ? res.confidenceBreakdown.segura.pct + '%' : 'N/A'}</strong></div>
                    <div>Impacto neto: <strong class="${res.confidenceBreakdown.segura.net >= 0 ? 'text-emerald-400' : 'text-rose-400'}">${res.confidenceBreakdown.segura.net >= 0 ? '+' : ''}${res.confidenceBreakdown.segura.net.toFixed(2)} pts</strong></div>
                  </div>
                </div>

                <div class="bg-slate-900/90 p-3 rounded-xl border border-amber-500/20">
                  <div class="flex items-center justify-between text-amber-400 font-bold mb-1">
                    <span>🟡 Duda 50/50</span>
                    <span>${res.confidenceBreakdown.duda.count} resp.</span>
                  </div>
                  <div class="text-slate-300 text-[11px] space-y-0.5">
                    <div>Aciertos: <strong>${res.confidenceBreakdown.duda.correct}</strong> | Fallos: <strong>${res.confidenceBreakdown.duda.wrong}</strong></div>
                    <div>Precisión: <strong>${res.confidenceBreakdown.duda.pct !== null ? res.confidenceBreakdown.duda.pct + '%' : 'N/A'}</strong></div>
                    <div>Impacto neto: <strong class="${res.confidenceBreakdown.duda.net >= 0 ? 'text-emerald-400' : 'text-rose-400'}">${res.confidenceBreakdown.duda.net >= 0 ? '+' : ''}${res.confidenceBreakdown.duda.net.toFixed(2)} pts</strong></div>
                  </div>
                </div>

                <div class="bg-slate-900/90 p-3 rounded-xl border border-rose-500/20">
                  <div class="flex items-center justify-between text-rose-400 font-bold mb-1">
                    <span>🔴 Riesgo</span>
                    <span>${res.confidenceBreakdown.riesgo.count} resp.</span>
                  </div>
                  <div class="text-slate-300 text-[11px] space-y-0.5">
                    <div>Aciertos: <strong>${res.confidenceBreakdown.riesgo.correct}</strong> | Fallos: <strong>${res.confidenceBreakdown.riesgo.wrong}</strong></div>
                    <div>Precisión: <strong>${res.confidenceBreakdown.riesgo.pct !== null ? res.confidenceBreakdown.riesgo.pct + '%' : 'N/A'}</strong></div>
                    <div>Impacto neto: <strong class="${res.confidenceBreakdown.riesgo.net >= 0 ? 'text-emerald-400' : 'text-rose-400'}">${res.confidenceBreakdown.riesgo.net >= 0 ? '+' : ''}${res.confidenceBreakdown.riesgo.net.toFixed(2)} pts</strong></div>
                  </div>
                </div>
              </div>

              ${res.tacticalAdvice ? `
                <div class="p-3 bg-indigo-500/10 border border-indigo-500/20 rounded-xl text-xs text-indigo-200 flex items-start gap-2">
                  <span class="text-base shrink-0">🎯</span>
                  <div><strong>Dictamen Táctico:</strong> ${res.tacticalAdvice}</div>
                </div>
              ` : ''}

              ${(() => {
                const secPerQ = res.totalGraded > 0 ? Math.round((res.timeSpentSecs || 0) / res.totalGraded) : 0;
                const seguraWrong = res.confidenceBreakdown?.segura?.wrong || 0;
                if (res.mode !== 'srs' && res.totalGraded >= 20 && secPerQ > 0 && secPerQ < 38 && seguraWrong >= 3) {
                  return `
                    <div class="p-3 bg-rose-500/15 border border-rose-500/40 rounded-xl text-xs text-rose-200 flex items-start gap-2">
                      <span class="text-base shrink-0">⏱️</span>
                      <div><strong>Alerta de Precipitación (${secPerQ} s/preg):</strong> Has terminado demasiado rápido y cometido <strong>${seguraWrong} fallos marcados como [🟢 Segura]</strong>. En el examen oficial dispones de 54 s/preg: frena a 42–45 s/preg y relee negaciones ("NO / INCORRECTA").</div>
                    </div>
                  `;
                }
                return '';
              })()}
            </div>
          ` : ''}

          <div class="pt-2 flex flex-wrap justify-center gap-3">
            <button onclick="window.app.startNewExam('${res.mode}')" class="px-6 py-3 bg-sky-500 hover:bg-sky-400 text-slate-950 font-extrabold rounded-xl shadow transition-all text-xs sm:text-sm">
              🔄 Repetir Simulacro
            </button>
            <button onclick="window.app.startSRSSession()" class="px-6 py-3 bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold rounded-xl shadow transition-all text-xs sm:text-sm">
              🔁 Limpieza Bóveda SRS
            </button>
            <button onclick="window.app.startNewExam('falladas')" class="px-6 py-3 bg-rose-500 hover:bg-rose-400 text-slate-950 font-extrabold rounded-xl shadow transition-all text-xs sm:text-sm">
              📓 Entrenar Falladas (${this.failedQuestions.size})
            </button>
          </div>
        </div>

        <!-- REVISIÓN Y DESGLOSE PORMENORIZADO CON CITAS DEL BOE -->
        <div class="space-y-4">
          <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-2 border-b border-slate-800">
            <h3 class="text-lg font-bold text-white flex items-center gap-2">
              <span>🔍</span> Solucionario Razonado con Cita Legal
            </h3>

            <!-- FILTRO DE REVISIÓN -->
            <div class="inline-flex p-1 bg-slate-900 border border-slate-800 rounded-xl text-xs font-bold">
              <button onclick="window.app.setReviewFilter('all')" class="px-3 py-1 rounded-lg ${this.examState.filterReview === 'all' ? 'bg-slate-700 text-white' : 'text-slate-400'}">
                Todas (${res.totalGraded})
              </button>
              <button onclick="window.app.setReviewFilter('wrong')" class="px-3 py-1 rounded-lg ${this.examState.filterReview === 'wrong' ? 'bg-rose-500 text-slate-950' : 'text-slate-400'}">
                Solo Falladas (${res.wrong})
              </button>
              <button onclick="window.app.setReviewFilter('blank')" class="px-3 py-1 rounded-lg ${this.examState.filterReview === 'blank' ? 'bg-slate-700 text-white' : 'text-slate-400'}">
                En Blanco (${res.blank})
              </button>
            </div>
          </div>

          <div class="space-y-4">
            ${filteredReviews.map(item => {
              const q = item.question;
              return `
                <div class="bg-slate-900 border ${item.isCorrect ? 'border-emerald-500/30' : item.isBlank ? 'border-slate-800' : 'border-rose-500/40'} rounded-2xl p-5 space-y-3">
                  <div class="flex items-center justify-between gap-2">
                    <div class="flex flex-wrap items-center gap-2">
                      <span class="w-auto px-2 h-6 rounded-md flex items-center justify-center text-xs font-black ${item.isCorrect ? 'bg-emerald-500 text-slate-950' : item.isBlank ? 'bg-slate-800 text-slate-400' : 'bg-rose-500 text-slate-950'}">
                        ${item.num}
                      </span>
                      <span class="text-xs font-bold text-slate-400">${this.escapeHtml(q.topic)}</span>
                      ${this.getSourceBadge(q.sourceType, q.isRealExam2025)}
                    </div>

                    <span class="text-xs font-bold px-2 py-0.5 rounded-md ${item.isCorrect ? 'bg-emerald-500/20 text-emerald-400' : item.isBlank ? 'bg-slate-800 text-slate-400' : 'bg-rose-500/20 text-rose-400'}">
                      ${item.isCorrect ? 'Correcta (+1.00)' : item.isBlank ? 'En Blanco (0.00)' : 'Fallo (-0.33)'}
                    </span>
                  </div>

                  <p class="text-sm sm:text-base font-bold text-white leading-relaxed">
                    ${this.escapeHtml(q.question)}
                  </p>

                  <!-- OPCIONES -->
                  <div class="space-y-1.5 text-xs sm:text-sm">
                    ${q.options.map((opt, oIdx) => {
                      const isCorrectAnswer = oIdx === q.correct;
                      const isUserChoice = oIdx === item.userAns;
                      let badgeClass = 'bg-slate-950 text-slate-400 border-slate-800';

                      if (isCorrectAnswer) {
                        badgeClass = 'bg-emerald-500/15 border-emerald-500/50 text-emerald-300 font-bold';
                      } else if (isUserChoice && !isCorrectAnswer) {
                        badgeClass = 'bg-rose-500/15 border-rose-500/50 text-rose-300 line-through';
                      }

                      return `
                        <div class="p-3 rounded-xl border flex items-center gap-3 ${badgeClass}">
                          <span class="font-black">${['A', 'B', 'C', 'D'][oIdx]}</span>
                          <span>${this.escapeHtml(opt)}</span>
                          ${isCorrectAnswer ? '<span class="ml-auto text-xs text-emerald-400 font-bold">✓ Correcta</span>' : ''}
                          ${isUserChoice && !isCorrectAnswer ? '<span class="ml-auto text-xs text-rose-400 font-bold">✗ Tu opción</span>' : ''}
                        </div>
                      `;
                    }).join('')}
                  </div>

                  <!-- JUSTIFICACIÓN LEGAL LITERAL -->
                  <div class="bg-slate-950 p-4 rounded-xl border border-slate-800/80 text-xs sm:text-sm text-slate-300 space-y-1.5">
                    <div class="text-[11px] font-black uppercase text-sky-400 flex items-center gap-1.5">
                      <span>⚖️</span> ${this.escapeHtml(q.law)} ${q.article ? `&bull; ${this.escapeHtml(q.article)}` : ''}
                    </div>
                    <p class="leading-relaxed text-slate-300">${this.applyMnemonicHighlights(this.escapeHtml(q.explanation))}</p>
                  </div>
                </div>
              `;
            }).join('')}
          </div>
        </div>
      </div>
    `;
  }

  setReviewFilter(filter) {
    this.examState.filterReview = filter;
    this.setTab('simulador');
  }

  // =========================================================================
  // =========================================================================
  // MÓDULO: BÓVEDA DE FALLOS (SISTEMA LEITNER SRS 4 CAJAS)
  // =========================================================================
  captureQuestionForSRS(qId, confidence = 'segura', isCorrect = false, isBlank = false) {
    if (!qId || qId === 'undefined' || qId === 'null') return;
    const numericQId = Number(qId);
    if (!Number.isInteger(numericQId) || numericQId <= 0) return;

    if (!this.srsVault) this.srsVault = {};
    const now = new Date();
    const todayKey = getMadridDateKey(now);

    const isFailure = !isCorrect && !isBlank;
    const isBlankAnswer = Boolean(isBlank);
    const isDoubt = confidence === 'duda' || confidence === 'riesgo';
    const isSafeHit = isCorrect && confidence === 'segura';

    // Intervalos Leitner: Caja 1 (1 día), Caja 2 (3 días), Caja 3 (7 días), Caja 4 (14 días)
    const intervals = { 1: 1 * 86400000, 2: 3 * 86400000, 3: 7 * 86400000, 4: 14 * 86400000 };

    const existing = this.srsVault[numericQId];

    // REGLA DE ORO: Si no estaba en la Bóveda y es un acierto con [🟢 Segura], NO entra a la Bóveda de Fallos
    if (!existing && isSafeHit) {
      return;
    }

    const item = existing || {
      qId: numericQId,
      box: 1,
      streak: 0,
      consecutiveSafeHits: 0,
      lastReviewed: null,
      lastSafeHitDateKey: null,
      nextReview: now.toISOString(),
      history: [],
      graduated: false
    };

    if (isFailure || isBlankAnswer || isDoubt) {
      // Fallo, Blanca o Duda: regresa a Caja 1, reinicia racha de aciertos seguros y pierde graduación
      item.box = 1;
      item.streak = 0;
      item.consecutiveSafeHits = 0;
      item.graduated = false;
      item.nextReview = new Date(now.getTime() + intervals[1]).toISOString();
    } else if (isSafeHit) {
      // Acierto con [🟢 Segura]:
      // Exige aciertos en DÍAS DISTINTOS (Europe/Madrid)
      if (item.lastSafeHitDateKey !== todayKey) {
        item.consecutiveSafeHits = (item.consecutiveSafeHits || 0) + 1;
        item.lastSafeHitDateKey = todayKey;

        // 3 aciertos seguros consecutivos en días distintos -> Dominada (Graduada)
        if (item.consecutiveSafeHits >= 3) {
          item.graduated = true;
          item.box = 4;
          item.consecutiveSafeHits = 3;
        } else {
          item.box = Math.min(4, (item.box || 1) + 1);
        }
      }
      item.streak = (item.streak || 0) + 1;
      const curBox = item.box || 1;
      item.nextReview = new Date(now.getTime() + (intervals[curBox] || intervals[1])).toISOString();
    }

    item.lastReviewed = now.toISOString();
    if (!Array.isArray(item.history)) item.history = [];
    item.history.push({
      date: now.toISOString(),
      dateKey: todayKey,
      confidence,
      isCorrect,
      isBlank: isBlankAnswer,
      box: item.box
    });
    if (item.history.length > 20) item.history.shift();

    this.srsVault[numericQId] = item;
    try {
      localStorage.setItem(STORAGE_KEYS.SRS_VAULT, JSON.stringify(this.srsVault));
    } catch (e) {
      console.warn('Error guardando SRS Vault:', e);
    }
  }

  getPendingSRSItems() {
    const now = new Date();
    const todayKey = getMadridDateKey(now);
    return Object.values(this.srsVault || {}).filter(item => {
      if (!item || item.graduated) return false;
      if (!item.nextReview) return true;
      try {
        const reviewDateKey = getMadridDateKey(new Date(item.nextReview));
        return reviewDateKey <= todayKey || new Date(item.nextReview) <= now;
      } catch (e) {
        return true;
      }
    });
  }

  startSRSSession(limit = null) {
    const pending = this.getPendingSRSItems();
    if (pending.length === 0) {
      const ungraduated = Object.values(this.srsVault || {}).filter(item => !item.graduated);
      if (ungraduated.length === 0) {
        alert('¡Enhorabuena! No tienes preguntas en la Bóveda de Fallos. Cuando falles o dudes en los simulacros, se incorporarán automáticamente.');
        return;
      }
    }
    this.startNewExam('srs', limit ? { srsLimit: Number(limit) } : {});
  }

  removeSRSItem(qId) {
    if (this.srsVault && this.srsVault[qId]) {
      delete this.srsVault[qId];
      try {
        localStorage.setItem(STORAGE_KEYS.SRS_VAULT, JSON.stringify(this.srsVault));
      } catch (e) {}
      this.setTab(this.activeTab);
    }
  }

  graduateSRSItem(qId) {
    if (this.srsVault && this.srsVault[qId]) {
      this.srsVault[qId].graduated = true;
      this.srsVault[qId].box = 4;
      this.srsVault[qId].consecutiveSafeHits = 3;
      try {
        localStorage.setItem(STORAGE_KEYS.SRS_VAULT, JSON.stringify(this.srsVault));
      } catch (e) {}
      this.setTab(this.activeTab);
    }
  }

  setSRSBoxFilter(filter) {
    this.srsBoxFilter = filter;
    this.setTab('errores');
  }

  renderErrores() {
    const allSRS = Object.values(this.srsVault || {});
    const pendingItems = this.getPendingSRSItems();
    const activeFilter = this.srsBoxFilter || 'all';

    const boxCounts = {
      1: allSRS.filter(it => !it.graduated && it.box === 1).length,
      2: allSRS.filter(it => !it.graduated && it.box === 2).length,
      3: allSRS.filter(it => !it.graduated && it.box === 3).length,
      4: allSRS.filter(it => !it.graduated && it.box === 4).length,
      graduated: allSRS.filter(it => it.graduated).length
    };

    let filteredList = allSRS;
    if (activeFilter === 'pending') {
      filteredList = pendingItems;
    } else if (activeFilter === 'box1') {
      filteredList = allSRS.filter(it => !it.graduated && it.box === 1);
    } else if (activeFilter === 'box2') {
      filteredList = allSRS.filter(it => !it.graduated && it.box === 2);
    } else if (activeFilter === 'box3') {
      filteredList = allSRS.filter(it => !it.graduated && it.box === 3);
    } else if (activeFilter === 'box4') {
      filteredList = allSRS.filter(it => !it.graduated && it.box === 4);
    } else if (activeFilter === 'graduated') {
      filteredList = allSRS.filter(it => it.graduated);
    }

    return `
      <div class="max-w-4xl mx-auto space-y-6 animate-fadeIn pb-16">
        <!-- CABECERA -->
        <div class="text-center space-y-2 mb-6">
          <div class="inline-flex items-center gap-1.5 px-3.5 py-1 rounded-full text-xs font-bold uppercase bg-rose-500/10 text-rose-400 border border-rose-500/30 mb-1">
            🔒 Retención Blindada &bull; Algoritmo Leitner SRS
          </div>
          <h1 class="text-3xl sm:text-4xl font-black text-white">
            Bóveda de Fallos & Repetición Espaciada
          </h1>
          <p class="text-xs sm:text-sm text-slate-400 max-w-2xl mx-auto">
            Captura automática de fallos, dudas y blancas. Exige <strong>3 aciertos consecutivos con [🟢 Segura]</strong> en días distintos para dar una pregunta por dominada antes del 19/12/2026.
          </p>
        </div>

        <!-- 4 CAJAS LEITNER + DOMINADAS -->
        <div class="grid grid-cols-2 sm:grid-cols-5 gap-3">
          <button onclick="window.app.setSRSBoxFilter('box1')" class="p-3.5 rounded-2xl border text-left transition-all ${activeFilter === 'box1' ? 'bg-rose-500/20 border-rose-400 text-white' : 'bg-slate-900 border-slate-800 text-slate-300 hover:border-slate-700'}">
            <div class="text-xs text-rose-400 font-bold">Caja 1 (24h)</div>
            <div class="text-2xl font-black mt-1">${boxCounts[1]}</div>
            <div class="text-[10px] text-slate-500">Repaso diario</div>
          </button>

          <button onclick="window.app.setSRSBoxFilter('box2')" class="p-3.5 rounded-2xl border text-left transition-all ${activeFilter === 'box2' ? 'bg-amber-500/20 border-amber-400 text-white' : 'bg-slate-900 border-slate-800 text-slate-300 hover:border-slate-700'}">
            <div class="text-xs text-amber-400 font-bold">Caja 2 (3 días)</div>
            <div class="text-2xl font-black mt-1">${boxCounts[2]}</div>
            <div class="text-[10px] text-slate-500">Consolidación</div>
          </button>

          <button onclick="window.app.setSRSBoxFilter('box3')" class="p-3.5 rounded-2xl border text-left transition-all ${activeFilter === 'box3' ? 'bg-sky-500/20 border-sky-400 text-white' : 'bg-slate-900 border-slate-800 text-slate-300 hover:border-slate-700'}">
            <div class="text-xs text-sky-400 font-bold">Caja 3 (7 días)</div>
            <div class="text-2xl font-black mt-1">${boxCounts[3]}</div>
            <div class="text-[10px] text-slate-500">Medio plazo</div>
          </button>

          <button onclick="window.app.setSRSBoxFilter('box4')" class="p-3.5 rounded-2xl border text-left transition-all ${activeFilter === 'box4' ? 'bg-purple-500/20 border-purple-400 text-white' : 'bg-slate-900 border-slate-800 text-slate-300 hover:border-slate-700'}">
            <div class="text-xs text-purple-400 font-bold">Caja 4 (14 días)</div>
            <div class="text-2xl font-black mt-1">${boxCounts[4]}</div>
            <div class="text-[10px] text-slate-500">Blindaje final</div>
          </button>

          <button onclick="window.app.setSRSBoxFilter('graduated')" class="p-3.5 rounded-2xl border text-left transition-all col-span-2 sm:col-span-1 ${activeFilter === 'graduated' ? 'bg-emerald-500/20 border-emerald-400 text-white' : 'bg-slate-900 border-slate-800 text-slate-300 hover:border-slate-700'}">
            <div class="text-xs text-emerald-400 font-bold">🎓 Dominadas</div>
            <div class="text-2xl font-black mt-1">${boxCounts.graduated}</div>
            <div class="text-[10px] text-slate-500">Graduadas</div>
          </button>
        </div>

        <!-- BANNER DE ACCIÓN RÁPIDA -->
        <div class="p-5 rounded-3xl border bg-gradient-to-r from-rose-950/60 via-slate-900 to-slate-900 border-rose-500/30 flex flex-col sm:flex-row items-center justify-between gap-4">
          <div class="space-y-1 text-center sm:text-left">
            <div class="flex items-center justify-center sm:justify-start gap-2 text-rose-300 font-bold text-sm">
              <span>🔥</span>
              <span>${pendingItems.length > 0 ? `${pendingItems.length} preguntas listas para repaso hoy` : '¡Bóveda al día! No tienes preguntas vencidas hoy'}</span>
            </div>
            <p class="text-xs text-slate-400">
              ${pendingItems.length > 0 ? 'Repásalas ahora para afianzar el intervalo antes de que se desvanezca en la curva de retención.' : 'Puedes entrenar la Caja 1 o hacer una sesión de mantenimiento preventivo.'}
            </p>
          </div>
          <div class="flex flex-wrap items-center gap-2 shrink-0">
            <button onclick="window.app.startSRSSession(15)" class="px-5 py-2.5 rounded-xl bg-rose-500 hover:bg-rose-400 text-slate-950 font-extrabold text-xs sm:text-sm shadow transition-all active:scale-95">
              🚀 Tanda Táctica (15 • Prioridad Caja 1)
            </button>
            ${pendingItems.length > 15 ? `
              <button onclick="window.app.startSRSSession()" class="px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 font-bold text-xs transition-all">
                Todas (${pendingItems.length})
              </button>
            ` : ''}
          </div>
        </div>

        <!-- FILTROS DE VISTA -->
        <div class="flex items-center justify-between gap-2 border-b border-slate-800 pb-2">
          <div class="flex flex-wrap items-center gap-1.5 text-xs font-bold">
            <button onclick="window.app.setSRSBoxFilter('all')" class="px-3 py-1 rounded-lg ${activeFilter === 'all' ? 'bg-slate-700 text-white' : 'bg-slate-900 text-slate-400 border border-slate-800'}">
              Todas (${allSRS.length})
            </button>
            <button onclick="window.app.setSRSBoxFilter('pending')" class="px-3 py-1 rounded-lg ${activeFilter === 'pending' ? 'bg-rose-500 text-slate-950' : 'bg-slate-900 text-slate-400 border border-slate-800'}">
              Pendientes Hoy (${pendingItems.length})
            </button>
            <button onclick="window.app.setSRSBoxFilter('box1')" class="px-3 py-1 rounded-lg ${activeFilter === 'box1' ? 'bg-rose-500/30 text-rose-300 border border-rose-500/40' : 'bg-slate-900 text-slate-400 border border-slate-800'}">
              Caja 1 (${boxCounts[1]})
            </button>
            <button onclick="window.app.setSRSBoxFilter('graduated')" class="px-3 py-1 rounded-lg ${activeFilter === 'graduated' ? 'bg-emerald-500/30 text-emerald-300 border border-emerald-500/40' : 'bg-slate-900 text-slate-400 border border-slate-800'}">
              Dominadas (${boxCounts.graduated})
            </button>
          </div>

          <span class="text-xs text-slate-500 hidden sm:inline font-mono">Total Bóveda: ${allSRS.length}</span>
        </div>

        <!-- LISTA DE PREGUNTAS EN BÓVEDA -->
        <div class="space-y-3">
          ${filteredList.length === 0 ? `
            <div class="text-center py-12 bg-slate-900/50 rounded-2xl border border-slate-800 text-slate-400 space-y-2">
              <div class="text-3xl">🛡️</div>
              <p class="text-sm font-bold text-white">No hay preguntas en esta vista de la Bóveda</p>
              <p class="text-xs text-slate-500">Realiza simulacros o activa filtros diferentes.</p>
            </div>
          ` : filteredList.map(item => {
            const q = (this.allQuestions || []).find(q => String(q.id) === String(item.qId)) || {
              id: item.qId,
              topic: 'Pregunta',
              question: `Pregunta identificada #${item.qId}`
            };
            const isDue = !item.graduated && (!item.nextReview || new Date(item.nextReview) <= new Date());
            const nextDateStr = item.nextReview ? new Date(item.nextReview).toLocaleDateString('es-ES', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : 'Inmediato';

            return `
              <div class="bg-slate-900 border ${item.graduated ? 'border-emerald-500/30' : isDue ? 'border-rose-500/40' : 'border-slate-800'} rounded-2xl p-4 sm:p-5 space-y-3">
                <div class="flex items-center justify-between gap-2">
                  <div class="flex items-center gap-2">
                    <span class="px-2.5 py-0.5 rounded-lg text-xs font-bold ${
                      item.graduated
                        ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/30'
                        : item.box === 1
                          ? 'bg-rose-500/20 text-rose-400 border border-rose-500/30'
                          : item.box === 2
                            ? 'bg-amber-500/20 text-amber-400 border border-amber-500/30'
                            : item.box === 3
                              ? 'bg-sky-500/20 text-sky-400 border border-sky-500/30'
                              : 'bg-purple-500/20 text-purple-400 border border-purple-500/30'
                    }">
                      ${item.graduated ? '🎓 Dominada' : `📦 Caja ${item.box}`}
                    </span>
                    <span class="text-xs text-slate-400 font-bold">${q.topic || 'General'}</span>
                    <span class="text-[11px] font-mono text-slate-500">#${q.id}</span>
                  </div>

                  <div class="flex items-center gap-2 text-xs">
                    <span class="px-2 py-0.5 rounded-md bg-slate-950 border border-slate-800 text-slate-300">
                      Racha Seguras: <strong>${item.consecutiveSafeHits || 0}/3</strong>
                    </span>
                    <span class="text-[11px] ${isDue ? 'text-rose-400 font-bold' : 'text-slate-500'}">
                      ${item.graduated ? 'Completada' : `Próximo: ${nextDateStr}`}
                    </span>
                  </div>
                </div>

                <div class="text-xs sm:text-sm font-bold text-white leading-relaxed">
                  ${this.escapeHtml(q.question)}
                </div>

                <div class="flex items-center justify-end gap-2 pt-1 border-t border-slate-800/60 text-xs">
                  ${!item.graduated ? `
                    <button onclick="window.app.graduateSRSItem('${item.qId}')" class="px-3 py-1 rounded-lg bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 font-bold transition-all">
                      ✓ Marcar Dominada
                    </button>
                  ` : ''}
                  <button onclick="window.app.removeSRSItem('${item.qId}')" class="px-3 py-1 rounded-lg bg-slate-800 hover:bg-rose-500/20 text-slate-400 hover:text-rose-400 border border-slate-700 font-bold transition-all">
                    Eliminar
                  </button>
                </div>
              </div>
            `;
          }).join('')}
        </div>
      </div>
    `;
  }

  // =========================================================================
  // =========================================================================
  // MÓDULO: ENTRENADOR DE LITERALIDAD (CLOZE DELETION)
  // =========================================================================
  toggleClozeBlank(clozeId, wordIdx) {
    if (!this.clozeState) {
      this.clozeState = { revealed: {}, topicFilter: 'all' };
    }
    if (!this.clozeState.revealed[clozeId]) {
      this.clozeState.revealed[clozeId] = {};
    }
    this.clozeState.revealed[clozeId][wordIdx] = !this.clozeState.revealed[clozeId][wordIdx];
    if (this.clozeState.revealed[clozeId][wordIdx] && typeof window !== 'undefined' && typeof CustomEvent !== 'undefined') {
      window.dispatchEvent(new CustomEvent('opo:cloze-completed', { detail: { count: 1, clozeId } }));
    }
    this.setTab('literalidad');
  }

  toggleAllCloze(show = true) {
    if (!this.clozeState) {
      this.clozeState = { revealed: {}, topicFilter: 'all' };
    }
    const bank = this.clozeBank || [];
    bank.forEach(item => {
      if (!this.clozeState.revealed[item.id]) {
        this.clozeState.revealed[item.id] = {};
      }
      const matches = item.text.match(/\{\{([^}]+)\}\}/g) || [];
      matches.forEach((_, idx) => {
        this.clozeState.revealed[item.id][idx] = show;
      });
    });
    if (show && typeof window !== 'undefined' && typeof CustomEvent !== 'undefined') {
      window.dispatchEvent(new CustomEvent('opo:cloze-completed', { detail: { count: bank.length } }));
    }
    this.setTab('literalidad');
  }

  setClozeTopicFilter(topic) {
    if (!this.clozeState) {
      this.clozeState = { revealed: {}, topicFilter: 'all' };
    }
    this.clozeState.topicFilter = topic;
    this.setTab('literalidad');
  }

  renderLiteralidad() {
    const bank = this.clozeBank || [];
    const activeFilter = (this.clozeState && this.clozeState.topicFilter) || 'all';

    const filteredBank = activeFilter === 'all'
      ? bank
      : bank.filter(c => String(c.topicId) === String(activeFilter));

    return `
      <div class="max-w-4xl mx-auto space-y-6 animate-fadeIn pb-16">
        <!-- CABECERA -->
        <div class="text-center space-y-2 mb-6">
          <div class="inline-flex items-center gap-1.5 px-3.5 py-1 rounded-full text-xs font-bold uppercase bg-sky-500/10 text-sky-400 border border-sky-500/30 mb-1">
            👁️ Memoria Fotográfica &bull; Cloze Deletion
          </div>
          <h1 class="text-3xl sm:text-4xl font-black text-white">
            Entrenador de Literalidad Normativa
          </h1>
          <p class="text-xs sm:text-sm text-slate-400 max-w-2xl mx-auto">
            Aprende las palabras exactas que el Tribunal suele modificar en las preguntas trampa (plazos, mayorías, dimensiones DIN, <em>podrá</em> vs <em>deberá</em>). Pulsa en cada hueco para desvelar.
          </p>
        </div>

        <!-- CONTROLES Y FILTROS -->
        <div class="bg-slate-900 border border-slate-800 rounded-2xl p-4 flex flex-col sm:flex-row items-center justify-between gap-3">
          <div class="flex flex-wrap items-center gap-1.5 text-xs font-bold">
            <button onclick="window.app.setClozeTopicFilter('all')" class="px-3 py-1.5 rounded-xl transition-all ${activeFilter === 'all' ? 'bg-sky-500 text-slate-950 font-black' : 'bg-slate-950 text-slate-400 border border-slate-800'}">
              Todos (${bank.length})
            </button>
            ${[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(tid => `
              <button onclick="window.app.setClozeTopicFilter('${tid}')" class="px-2.5 py-1.5 rounded-xl transition-all ${String(activeFilter) === String(tid) ? 'bg-sky-500 text-slate-950 font-black' : 'bg-slate-950 text-slate-400 border border-slate-800'}">
                T${tid}
              </button>
            `).join('')}
          </div>

          <div class="flex items-center gap-2">
            <button onclick="window.app.toggleAllCloze(true)" class="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 font-bold text-xs border border-slate-700 transition-all">
              👁️ Revelar Todos
            </button>
            <button onclick="window.app.toggleAllCloze(false)" class="px-3 py-1.5 rounded-xl bg-slate-950 hover:bg-slate-800 text-slate-400 font-bold text-xs border border-slate-800 transition-all">
              🙈 Ocultar Todos
            </button>
          </div>
        </div>

        <!-- TARJETAS DE EXTRACTOS CLOZE -->
        <div class="space-y-4">
          ${filteredBank.map(item => {
            let blankIndex = 0;
            // Parsear texto para transformar {{palabra}} en botones interactivos
            const renderedHtml = item.text.replace(/\{\{([^}]+)\}\}/g, (match, word) => {
              const currentIdx = blankIndex++;
              const isRevealed = this.clozeState && this.clozeState.revealed && this.clozeState.revealed[item.id] && this.clozeState.revealed[item.id][currentIdx];

              if (isRevealed) {
                return `
                  <button type="button" onclick="window.app.toggleClozeBlank('${item.id}', ${currentIdx})" class="inline-flex items-center px-2 py-0.5 rounded-lg bg-emerald-500/20 text-emerald-300 border border-emerald-400/40 font-mono font-bold text-xs hover:bg-emerald-500/30 transition-all cursor-pointer">
                    ${word}
                  </button>
                `;
              }
              return `
                <button type="button" onclick="window.app.toggleClozeBlank('${item.id}', ${currentIdx})" class="inline-flex items-center px-2 py-0.5 rounded-lg bg-sky-500/20 text-sky-300 border border-sky-400/40 hover:bg-sky-500/30 font-mono font-bold text-xs transition-all cursor-pointer">
                  [ 👁️ Revelar ]
                </button>
              `;
            });

            return `
              <div class="bg-slate-900 border border-slate-800 rounded-3xl p-5 sm:p-6 space-y-4 shadow-lg">
                <div class="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 pb-3">
                  <div class="flex items-center gap-2">
                    <span class="text-xs font-black uppercase px-2.5 py-0.5 rounded-md bg-sky-500/10 text-sky-400 border border-sky-500/30">
                      ${item.topicName}
                    </span>
                    <span class="text-xs font-bold text-slate-300">
                      ⚖️ ${item.norma}
                    </span>
                  </div>
                  <span class="text-[11px] font-bold text-amber-400/90 bg-amber-500/10 px-2 py-0.5 rounded-md border border-amber-500/20">
                    ${item.preguntaGuia}
                  </span>
                </div>

                <div class="text-sm sm:text-base text-slate-200 leading-relaxed pt-1">
                  ${renderedHtml}
                </div>

                ${item.explanation ? `
                  <div class="p-3 bg-slate-950 rounded-xl border border-slate-800/80 text-xs text-slate-400 flex items-start gap-2">
                    <span class="text-amber-400 text-sm">💡</span>
                    <div><strong>Matiz Oficial:</strong> ${item.explanation}</div>
                  </div>
                ` : ''}
              </div>
            `;
          }).join('')}
        </div>
      </div>
    `;
  }

  // =========================================================================
  // =========================================================================
  // MÓDULO: INYECTOR JSON & SINCRONIZACIÓN CLOUD-FREE
  // =========================================================================
  injectCustomQuestions() {
    const textarea = document.getElementById('json-injector-input');
    if (!textarea || !textarea.value.trim()) {
      alert('Por favor, pega el contenido JSON en el área de texto.');
      return;
    }
    try {
      const parsed = JSON.parse(textarea.value.trim());
      const rawList = Array.isArray(parsed) ? parsed : [parsed];
      if (rawList.length === 0) {
        alert('El JSON proporcionado está vacío.');
        return;
      }

      const makeHash = (str) => {
        return (str || '').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 80);
      };

      const existingHashes = new Set(this.allQuestions.map(q => makeHash(q.question || q.pregunta)));
      let addedCount = 0;
      let dupCount = 0;

      rawList.forEach((rawQ, i) => {
        const questionText = rawQ.question || rawQ.pregunta;
        const optionsList = rawQ.options || rawQ.opciones;
        const correctVal = rawQ.correct !== undefined ? rawQ.correct : rawQ.correcta;

        if (!questionText || !Array.isArray(optionsList) || optionsList.length < 2 || correctVal === undefined) {
          return;
        }

        const h = makeHash(questionText);
        if (existingHashes.has(h)) {
          dupCount++;
          return;
        }

        const newQ = {
          id: rawQ.id || `custom-${Date.now()}-${i}`,
          topic: rawQ.topic || rawQ.tema || 'Pregunta Personalizada',
          topicId: Number(rawQ.topicId || rawQ.temaId || 1),
          block: (rawQ.topicId || 1) <= 4 ? 'comun' : 'especifico',
          question: questionText,
          options: optionsList,
          correct: Number(correctVal),
          explanation: rawQ.explanation || rawQ.explicacion || 'Sin justificación legal aportada.',
          sourceType: rawQ.sourceType || 'custom',
          lawArticle: rawQ.lawArticle || rawQ.articulo || null,
          lawReference: rawQ.lawReference || rawQ.norma || null
        };

        this.customQuestions.push(newQ);
        existingHashes.add(h);
        addedCount++;
      });

      try {
        localStorage.setItem(STORAGE_KEYS.CUSTOM_QUESTIONS, JSON.stringify(this.customQuestions));
      } catch (e) {}

      this.allQuestions = [...this.questionBank, ...this.customQuestions];
      textarea.value = '';
      alert(`¡Inyección masiva completada!\n• ${addedCount} preguntas añadidas con éxito.\n• ${dupCount} preguntas duplicadas o ignoradas.`);
      this.setTab('importador');
    } catch (err) {
      alert(`Error al analizar el JSON: ${err.message}. Asegúrate de que tenga sintaxis JSON válida.`);
    }
  }

  clearCustomQuestions() {
    if (this.customQuestions.length === 0) {
      alert('No hay preguntas personalizadas registradas.');
      return;
    }
    if (confirm(`¿Estás seguro de que deseas eliminar las ${this.customQuestions.length} preguntas personalizadas inyectadas? Esta acción no se puede deshacer.`)) {
      this.customQuestions = [];
      try {
        localStorage.setItem(STORAGE_KEYS.CUSTOM_QUESTIONS, JSON.stringify([]));
      } catch (e) {}
      this.allQuestions = [...this.questionBank];
      alert('Se han vaciado todas las preguntas personalizadas.');
      this.setTab('importador');
    }
  }

  saveGistConfig(token, gistId) {
    this.gistConfig = {
      token: (token || '').trim(),
      gistId: (gistId || '').trim(),
      lastSync: this.gistConfig?.lastSync || null
    };
    try {
      localStorage.setItem(STORAGE_KEYS.GIST_CONFIG, JSON.stringify(this.gistConfig));
    } catch (e) {}
    alert('Configuración de GitHub Gist guardada correctamente.');
    this.setTab('importador');
  }

  async syncToGist() {
    if (!this.gistConfig || !this.gistConfig.token) {
      alert('Debes configurar un Personal Access Token (PAT) de GitHub con permiso "gist" para sincronizar.');
      return;
    }
    const token = this.gistConfig.token;
    const backupData = {
      app: 'Misión Administración - Opo-Defensa E1',
      version: '2.1.0',
      storageVersion: CURRENT_STORAGE_VERSION,
      exportDate: new Date().toISOString(),
      examHistory: this.examHistory,
      failedQuestionIds: Array.from(this.failedQuestions),
      cardRatings: this.cardRatings,
      planChecklist: this.planChecklist,
      dailyMissions: this.missionsManager?.state || (typeof localStorage !== 'undefined' ? JSON.parse(localStorage.getItem(STORAGE_KEY_MISSIONS) || 'null') : null),
      highlighterEnabled: this.highlighterEnabled,
      cifrasBestScore: this.cifrasBestScore,
      srsVault: this.srsVault,
      customQuestions: this.customQuestions,
      settings: this.settings
    };

    const payload = {
      description: 'Misión Administración Opo-Defensa E1 - Backup de Progreso',
      public: false,
      files: {
        'mision_administracion_progreso.json': {
          content: JSON.stringify(backupData, null, 2)
        }
      }
    };

    const isUpdate = Boolean(this.gistConfig.gistId);
    const url = isUpdate
      ? `https://api.github.com/gists/${this.gistConfig.gistId}`
      : 'https://api.github.com/gists';
    const method = isUpdate ? 'PATCH' : 'POST';

    try {
      const resp = await fetch(url, {
        method,
        headers: {
          'Authorization': `Bearer ${token}`,
          'Accept': 'application/vnd.github+json',
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(payload)
      });

      if (!resp.ok) {
        throw new Error(`GitHub API Error: ${resp.status} ${resp.statusText}`);
      }

      const resJson = await resp.json();
      this.gistConfig.gistId = resJson.id;
      this.gistConfig.lastSync = new Date().toISOString();
      try {
        localStorage.setItem(STORAGE_KEYS.GIST_CONFIG, JSON.stringify(this.gistConfig));
      } catch (e) {}

      if (typeof window !== 'undefined' && typeof CustomEvent !== 'undefined') {
        window.dispatchEvent(new CustomEvent('opo:backup-synced'));
      }

      alert(`¡Sincronización en la nube completada con éxito!\nGist ID: ${resJson.id}\nFecha: ${new Date(this.gistConfig.lastSync).toLocaleString()}`);
      this.setTab('importador');
    } catch (err) {
      alert(`Error al sincronizar con GitHub Gist: ${err.message}`);
    }
  }

  async syncFromGist() {
    if (!this.gistConfig || !this.gistConfig.gistId) {
      alert('Debes indicar un Gist ID válido para descargar.');
      return;
    }
    const token = this.gistConfig.token;
    const gistId = this.gistConfig.gistId;

    try {
      const headers = { 'Accept': 'application/vnd.github+json' };
      if (token) headers['Authorization'] = `Bearer ${token}`;

      const resp = await fetch(`https://api.github.com/gists/${gistId}`, { headers });
      if (!resp.ok) {
        throw new Error(`GitHub API Error: ${resp.status} ${resp.statusText}`);
      }

      const resJson = await resp.json();
      const fileObj = resJson.files && resJson.files['mision_administracion_progreso.json'];
      if (!fileObj || !fileObj.content) {
        throw new Error('No se encontró el archivo mision_administracion_progreso.json en este Gist.');
      }

      const data = JSON.parse(fileObj.content);
      this.applyImportData(data, true);
      this.gistConfig.lastSync = new Date().toISOString();
      try {
        localStorage.setItem(STORAGE_KEYS.GIST_CONFIG, JSON.stringify(this.gistConfig));
      } catch (e) {}
      this.setTab('importador');
    } catch (err) {
      alert(`Error al descargar desde GitHub Gist: ${err.message}`);
    }
  }

  renderImportador() {
    const customCount = this.customQuestions.length;
    const gistId = this.gistConfig?.gistId || '';
    const hasToken = Boolean(this.gistConfig?.token);
    const lastSyncStr = this.gistConfig?.lastSync
      ? new Date(this.gistConfig.lastSync).toLocaleString('es-ES')
      : 'Nunca sincronizado';

    return `
      <div class="max-w-4xl mx-auto space-y-8 animate-fadeIn pb-16">
        <!-- CABECERA -->
        <div class="text-center space-y-2 mb-6">
          <div class="inline-flex items-center gap-1.5 px-3.5 py-1 rounded-full text-xs font-bold uppercase bg-emerald-500/10 text-emerald-400 border border-emerald-500/30 mb-1">
            ⚡ Autonomía Total &bull; Cloud-Free & GitHub Gist
          </div>
          <h1 class="text-3xl sm:text-4xl font-black text-white">
            Inyector JSON & Sincronización Multi-Dispositivo
          </h1>
          <p class="text-xs sm:text-sm text-slate-400 max-w-2xl mx-auto">
            Importa baterías masivas de preguntas sin depender de un servidor externo. Sincroniza métricas y Bóveda SRS entre el móvil y el ordenador con GitHub Gist API o archivos JSON locales.
          </p>
        </div>

        <!-- SECCIÓN 1: INYECTOR MASIVO DE PREGUNTAS JSON -->
        <div class="bg-slate-900 border border-slate-800 rounded-3xl p-6 sm:p-8 space-y-4 shadow-xl">
          <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <h2 class="text-lg font-bold text-white flex items-center gap-2">
              <span>📥</span> Inyector Masivo de Preguntas JSON
            </h2>
            <span class="text-xs px-2.5 py-1 rounded-lg font-mono font-bold ${customCount > 0 ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30' : 'bg-slate-800 text-slate-400'}">
              ${customCount} preguntas inyectadas activas
            </span>
          </div>

          <p class="text-xs text-slate-400">
            Pega una matriz de objetos JSON con preguntas. El motor valida automáticamente el esquema y descarta duplicados mediante hash de enunciado:
          </p>

          <textarea
            id="json-injector-input"
            rows="6"
            placeholder='[
  {
    "question": "¿Cuál es el valor superior del art. 1.1 CE?",
    "options": ["Pluralismo político", "Pluralismo sindical", "Seguridad", "Jerarquía"],
    "correct": 0,
    "explanation": "El art. 1.1 cita libertad, justicia, igualdad y pluralismo político.",
    "topic": "Tema 1: Constitución",
    "topicId": 1
  }
]'
            class="w-full bg-slate-950 border border-slate-800 rounded-2xl p-4 text-xs font-mono text-slate-200 focus:outline-none focus:border-sky-500 placeholder-slate-600 transition-colors"
          ></textarea>

          <div class="flex flex-wrap items-center justify-between gap-3 pt-2">
            <button
              onclick="window.app.injectCustomQuestions()"
              class="px-5 py-2.5 bg-sky-500 hover:bg-sky-400 text-slate-950 font-extrabold rounded-xl text-xs sm:text-sm shadow transition-all active:scale-95">
              📥 Inyectar al Banco de Preguntas
            </button>
            ${customCount > 0 ? `
              <button
                onclick="window.app.clearCustomQuestions()"
                class="px-4 py-2 bg-slate-800 hover:bg-rose-500/20 text-slate-400 hover:text-rose-400 border border-slate-700 font-bold rounded-xl text-xs transition-all">
                🧹 Vaciar Personalizadas (${customCount})
              </button>
            ` : ''}
          </div>
        </div>

        <!-- SECCIÓN 2: COPIA DE SEGURIDAD LOCAL (1 CLIC) -->
        <div class="bg-slate-900 border border-slate-800 rounded-3xl p-6 sm:p-8 space-y-4 shadow-xl">
          <h2 class="text-lg font-bold text-white flex items-center gap-2">
            <span>💾</span> Copia de Seguridad Local (JSON 1 Clic)
          </h2>
          <p class="text-xs text-slate-400">
            Exporta o restaura en 1 clic tu historial completo, cuaderno de falladas, baraja Leitner, Bóveda SRS y preguntas personalizadas en un único archivo JSON:
          </p>

          <div class="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2">
            <button
              onclick="window.app.exportProgress()"
              class="p-4 bg-slate-950 hover:bg-slate-800/80 border border-slate-800 hover:border-slate-700 rounded-2xl text-left transition-all flex items-center gap-3">
              <span class="text-2xl">⬇️</span>
              <div>
                <div class="font-bold text-white text-xs sm:text-sm">Descargar Copia JSON</div>
                <div class="text-[11px] text-slate-500 mt-0.5">Genera fichero .json con todo tu avance</div>
              </div>
            </button>

            <label class="p-4 bg-slate-950 hover:bg-slate-800/80 border border-slate-800 hover:border-slate-700 rounded-2xl text-left transition-all flex items-center gap-3 cursor-pointer">
              <span class="text-2xl">📂</span>
              <div>
                <div class="font-bold text-white text-xs sm:text-sm">Restaurar Copia JSON</div>
                <div class="text-[11px] text-slate-500 mt-0.5">Carga archivo y migra datos sin pérdida</div>
              </div>
              <input
                type="file"
                accept=".json,application/json,text/plain"
                class="hidden"
                onchange="window.app.importProgress(event)"
              />
            </label>
          </div>

          <!-- ALTERNATIVA: PEGAR TEXTO JSON DIRECTO -->
          <details class="group bg-slate-950/60 border border-slate-800/80 rounded-2xl p-4 transition-all">
            <summary class="text-xs font-bold text-slate-400 group-hover:text-sky-300 cursor-pointer flex items-center justify-between">
              <span>📋 ¿Problemas al seleccionar el archivo? Restaurar pegando el texto JSON</span>
              <span class="text-slate-500 text-xs">▼</span>
            </summary>
            <div class="pt-3 space-y-3">
              <textarea
                id="json-paste-backup-input"
                rows="4"
                placeholder='Pega aquí el contenido de texto del archivo de copia de seguridad .json...'
                class="w-full bg-slate-900 border border-slate-800 rounded-xl p-3 text-xs font-mono text-slate-200 focus:outline-none focus:border-sky-500 placeholder-slate-600"
              ></textarea>
              <button
                onclick="window.app.restoreFromPastedJson(document.getElementById('json-paste-backup-input').value)"
                class="px-4 py-2 bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-extrabold rounded-xl text-xs transition-all active:scale-95">
                Restaurar Progreso desde Texto Pegado
              </button>
            </div>
          </details>
        </div>

        <!-- SECCIÓN 3: SINCRONIZACIÓN PRIVADA EN GITHUB GIST -->
        <div class="bg-slate-900 border border-slate-800 rounded-3xl p-6 sm:p-8 space-y-4 shadow-xl">
          <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <h2 class="text-lg font-bold text-white flex items-center gap-2">
              <span>☁️</span> Sincronización Privada (GitHub Gist API)
            </h2>
            <span class="text-[11px] font-mono text-slate-400 bg-slate-950 px-2.5 py-1 rounded-lg border border-slate-800">
              Última sinc: ${lastSyncStr}
            </span>
          </div>

          <p class="text-xs text-slate-400 leading-relaxed">
            Permite estudiar en el móvil en tiempos muertos y continuar en el ordenador sin perder métricas ni depender de un servidor externo de pago. Utiliza un <a href="https://github.com/settings/tokens" target="_blank" class="text-sky-400 underline font-bold">Personal Access Token (PAT)</a> de GitHub con permiso <code>gist</code>.
          </p>

          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
            <div>
              <label class="block text-[11px] font-bold text-slate-400 uppercase mb-1">
                GitHub Token (PAT con scope "gist")
              </label>
              <input
                id="gist-token-input"
                type="password"
                placeholder="${hasToken ? '••••••••••••••••••••' : 'ghp_xxxxxxxxxxxx'}"
                class="w-full bg-slate-950 border border-slate-800 rounded-xl px-3.5 py-2 text-xs text-white focus:outline-none focus:border-sky-500 font-mono"
              />
            </div>
            <div>
              <label class="block text-[11px] font-bold text-slate-400 uppercase mb-1">
                Gist ID (opcional: dejar vacío para crear nuevo)
              </label>
              <input
                id="gist-id-input"
                type="text"
                value="${gistId}"
                placeholder="Id de tu Gist privado"
                class="w-full bg-slate-950 border border-slate-800 rounded-xl px-3.5 py-2 text-xs text-white focus:outline-none focus:border-sky-500 font-mono"
              />
            </div>
          </div>

          <div class="flex flex-wrap items-center justify-between gap-3 pt-2">
            <button
              onclick="window.app.saveGistConfig(document.getElementById('gist-token-input').value, document.getElementById('gist-id-input').value)"
              class="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-white font-bold rounded-xl text-xs transition-all">
              💾 Guardar Credenciales
            </button>

            <div class="flex items-center gap-2">
              <button
                onclick="window.app.syncToGist()"
                class="px-4 py-2 bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-extrabold rounded-xl text-xs shadow transition-all active:scale-95">
                ☁️ Subir a Gist
              </button>
              <button
                onclick="window.app.syncFromGist()"
                class="px-4 py-2 bg-sky-500 hover:bg-sky-400 text-slate-950 font-extrabold rounded-xl text-xs shadow transition-all active:scale-95">
                ⬇️ Descargar de Gist
              </button>
            </div>
          </div>
        </div>
      </div>
    `;
  }

  // =========================================================================
  // =========================================================================
  // MÓDULO 4: FLASHCARDS (SISTEMA LEITNER CON RE-INSERCIÓN Y ATAJOS)
  // =========================================================================
  initFlashcardSession() {
    const cards = this.getFilteredFlashcards();
    this.flashcardState.sessionDeck = [...cards];
    this.flashcardState.currentIndex = 0;
    this.flashcardState.isFlipped = false;
    this.flashcardState.reviewedCount = 0;
    this.flashcardState.reinsertedCount = 0;
  }

  getFilteredFlashcards() {
    let list = this.flashcardState.category === 'all'
      ? [...this.flashcards]
      : this.flashcards.filter(c => c.category === this.flashcardState.category);

    if (this.flashcardState.statusFilter === 'fallada') {
      list = list.filter(c => this.cardRatings[c.id] === 'fallada');
    } else if (this.flashcardState.statusFilter === 'duda') {
      list = list.filter(c => this.cardRatings[c.id] === 'duda');
    } else if (this.flashcardState.statusFilter === 'por_dominar') {
      list = list.filter(c => this.cardRatings[c.id] !== 'facil');
    } else if (this.flashcardState.statusFilter === 'facil') {
      list = list.filter(c => this.cardRatings[c.id] === 'facil');
    }

    return list;
  }

  setFlashcardCategory(cat) {
    this.flashcardState.category = cat;
    this.initFlashcardSession();
    this.setTab('flashcards');
  }

  setFlashcardStatusFilter(status) {
    this.flashcardState.statusFilter = status;
    this.initFlashcardSession();
    this.setTab('flashcards');
  }

  renderFlashcards() {
    const categories = ['all', ...new Set(this.flashcards.map(c => c.category))];

    // Conteo global de cajas Leitner
    const totalCards = this.flashcards.length;
    const falladasCount = this.flashcards.filter(c => this.cardRatings[c.id] === 'fallada').length;
    const dudasCount = this.flashcards.filter(c => this.cardRatings[c.id] === 'duda').length;
    const facilesCount = this.flashcards.filter(c => this.cardRatings[c.id] === 'facil').length;
    const porDominarCount = this.flashcards.filter(c => this.cardRatings[c.id] !== 'facil').length;

    const deck = this.flashcardState.sessionDeck;
    const totalInDeck = deck ? deck.length : 0;
    const isCompleted = totalInDeck > 0 && this.flashcardState.currentIndex >= totalInDeck;

    return `
      <div class="max-w-2xl mx-auto space-y-6 animate-fadeIn pb-16">
        <div class="text-center space-y-2">
          <h1 class="text-2xl sm:text-3xl font-black text-white flex items-center justify-center gap-2">
            <span>🗂️</span> Sistema Leitner de Flashcards
          </h1>
          <p class="text-xs sm:text-sm text-slate-400">
            Repetición espaciada: las tarjetas marcadas como <strong>Falladas</strong> se reinsertan al final de la baraja hasta que las consolides como <strong>Fáciles</strong>.
          </p>
        </div>

        <!-- CAJAS LEITNER: ESTADO GLOBAL DE APRENDIZAJE -->
        <div class="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div onclick="window.app.setFlashcardStatusFilter('fallada')" class="cursor-pointer bg-slate-900 border ${this.flashcardState.statusFilter === 'fallada' ? 'border-rose-500 bg-rose-950/20' : 'border-slate-800'} hover:border-rose-500/50 rounded-2xl p-3 text-center transition-all shadow-sm">
            <div class="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Caja 1 &bull; Falladas</div>
            <div class="text-xl font-black text-rose-400 mt-0.5">${falladasCount}</div>
          </div>
          <div onclick="window.app.setFlashcardStatusFilter('duda')" class="cursor-pointer bg-slate-900 border ${this.flashcardState.statusFilter === 'duda' ? 'border-amber-500 bg-amber-950/20' : 'border-slate-800'} hover:border-amber-500/50 rounded-2xl p-3 text-center transition-all shadow-sm">
            <div class="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Caja 2 &bull; Con Duda</div>
            <div class="text-xl font-black text-amber-400 mt-0.5">${dudasCount}</div>
          </div>
          <div onclick="window.app.setFlashcardStatusFilter('facil')" class="cursor-pointer bg-slate-900 border ${this.flashcardState.statusFilter === 'facil' ? 'border-emerald-500 bg-emerald-950/20' : 'border-slate-800'} hover:border-emerald-500/50 rounded-2xl p-3 text-center transition-all shadow-sm">
            <div class="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Caja 3 &bull; Dominadas</div>
            <div class="text-xl font-black text-emerald-400 mt-0.5">${facilesCount}</div>
          </div>
          <div onclick="window.app.setFlashcardStatusFilter('por_dominar')" class="cursor-pointer bg-slate-900 border ${this.flashcardState.statusFilter === 'por_dominar' ? 'border-sky-500 bg-sky-950/20' : 'border-slate-800'} hover:border-sky-500/50 rounded-2xl p-3 text-center transition-all shadow-sm">
            <div class="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Por Dominar</div>
            <div class="text-xl font-black text-sky-400 mt-0.5">${porDominarCount}</div>
          </div>
        </div>

        <!-- SELECTOR DE FILTRO POR ESTADO LEITNER -->
        <div class="space-y-2">
          <div class="text-[10px] font-extrabold uppercase text-slate-400 text-center tracking-wider">Filtrar por Estado de Aprendizaje</div>
          <div class="flex flex-wrap justify-center gap-2">
            <button onclick="window.app.setFlashcardStatusFilter('all')" class="px-3 py-1.5 rounded-xl text-xs font-bold transition-all ${this.flashcardState.statusFilter === 'all' ? 'bg-sky-500 text-slate-950 shadow' : 'bg-slate-900 border border-slate-800 text-slate-400 hover:text-white'}">
              Todas (${totalCards})
            </button>
            <button onclick="window.app.setFlashcardStatusFilter('fallada')" class="px-3 py-1.5 rounded-xl text-xs font-bold transition-all ${this.flashcardState.statusFilter === 'fallada' ? 'bg-rose-500 text-white shadow' : 'bg-slate-900 border border-slate-800 text-rose-400 hover:text-white'}">
              ❌ Solo Falladas (${falladasCount})
            </button>
            <button onclick="window.app.setFlashcardStatusFilter('duda')" class="px-3 py-1.5 rounded-xl text-xs font-bold transition-all ${this.flashcardState.statusFilter === 'duda' ? 'bg-amber-500 text-slate-950 shadow' : 'bg-slate-900 border border-slate-800 text-amber-400 hover:text-white'}">
              🤔 Solo Dudosas (${dudasCount})
            </button>
            <button onclick="window.app.setFlashcardStatusFilter('por_dominar')" class="px-3 py-1.5 rounded-xl text-xs font-bold transition-all ${this.flashcardState.statusFilter === 'por_dominar' ? 'bg-indigo-500 text-white shadow' : 'bg-slate-900 border border-slate-800 text-indigo-400 hover:text-white'}">
              🎯 Por Dominar (${porDominarCount})
            </button>
            <button onclick="window.app.setFlashcardStatusFilter('facil')" class="px-3 py-1.5 rounded-xl text-xs font-bold transition-all ${this.flashcardState.statusFilter === 'facil' ? 'bg-emerald-500 text-slate-950 shadow' : 'bg-slate-900 border border-slate-800 text-emerald-400 hover:text-white'}">
              ✅ Dominadas (${facilesCount})
            </button>
          </div>
        </div>

        <!-- SELECTOR DE CATEGORÍA -->
        <div class="flex flex-wrap justify-center gap-1.5 pt-1">
          ${categories.map(cat => `
            <button onclick="window.app.setFlashcardCategory('${cat}')" class="px-2.5 py-1 rounded-lg text-[11px] font-bold transition-all ${this.flashcardState.category === cat ? 'bg-slate-200 text-slate-950 font-black shadow' : 'bg-slate-950 border border-slate-800 text-slate-400 hover:text-white'}">
              ${cat === 'all' ? 'Todos los Temas' : cat}
            </button>
          `).join('')}
        </div>

        <!-- PANTALLA SEGÚN ESTADO DE LA BARAJA -->
        ${isCompleted ? `
          <!-- SESIÓN LEITNER COMPLETADA -->
          <div class="bg-gradient-to-b from-slate-900 to-slate-950 border border-emerald-500/40 rounded-3xl p-8 text-center space-y-5 shadow-2xl animate-fadeIn my-6">
            <div class="text-5xl">🎉</div>
            <h2 class="text-2xl sm:text-3xl font-black text-white">¡Sesión Leitner Completada!</h2>
            <p class="text-xs sm:text-sm text-slate-300 max-w-md mx-auto leading-relaxed">
              Has revisado con éxito todas las tarjetas activas de esta ronda.
              ${this.flashcardState.reinsertedCount > 0 ? `<br><span class="text-amber-400 font-bold">⚡ Se reinsertaron y consolidaron ${this.flashcardState.reinsertedCount} tarjetas que habías fallado previamente.</span>` : '<br><span class="text-emerald-400 font-bold">¡Ronda perfecta sin fallos!</span>'}
            </p>
            <div class="flex flex-wrap justify-center gap-3 pt-3">
              <button onclick="window.app.initFlashcardSession(); window.app.setTab('flashcards');" class="px-5 py-3 bg-sky-500 hover:bg-sky-400 active:scale-95 text-slate-950 font-black rounded-xl text-xs sm:text-sm transition-all shadow">
                🔄 Repetir Esta Baraja
              </button>
              ${porDominarCount > 0 ? `
                <button onclick="window.app.setFlashcardStatusFilter('por_dominar')" class="px-5 py-3 bg-amber-500 hover:bg-amber-400 active:scale-95 text-slate-950 font-black rounded-xl text-xs sm:text-sm transition-all shadow">
                  🎯 Repasar Por Dominar (${porDominarCount})
                </button>
              ` : ''}
              <button onclick="window.app.setFlashcardStatusFilter('all')" class="px-5 py-3 bg-slate-800 hover:bg-slate-700 text-white font-bold rounded-xl text-xs sm:text-sm transition-all border border-slate-700">
                Ver Todas las Tarjetas
              </button>
            </div>
          </div>
        ` : totalInDeck > 0 ? `
          <!-- VISOR DE TARJETA 3D FLIP -->
          ${(() => {
            const card = deck[this.flashcardState.currentIndex];
            if (!card) return '';
            const currentRating = this.cardRatings[card.id];

            return `
              <div class="perspective-1000 my-4">
                <div onclick="window.app.flipCard()" class="cursor-pointer min-h-[270px] sm:min-h-[310px] w-full bg-slate-900 border border-slate-800 hover:border-sky-500/50 rounded-3xl p-6 sm:p-8 flex flex-col justify-between shadow-2xl transition-all duration-300 relative select-none">
                  <div class="flex items-center justify-between text-xs text-slate-400">
                    <span class="font-bold text-sky-400 uppercase tracking-wider">${card.category}</span>
                    <div class="flex items-center gap-2">
                      ${this.flashcardState.reinsertedCount > 0 ? `
                        <span class="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-300 border border-amber-500/30">
                          🔄 ${this.flashcardState.reinsertedCount} reinsertadas
                        </span>
                      ` : ''}
                      <span class="font-mono font-bold">${this.flashcardState.currentIndex + 1} / ${totalInDeck}</span>
                    </div>
                  </div>

                  <!-- CONTENIDO SEGÚN ESTADO DE VOLTEO -->
                  <div class="my-auto py-4 text-center space-y-3">
                    ${!this.flashcardState.isFlipped ? `
                      <div class="text-[11px] font-bold text-slate-500 uppercase tracking-widest">Pregunta / Concepto</div>
                      <div class="text-lg sm:text-2xl font-black text-white leading-relaxed">
                        ${card.front}
                      </div>
                      <div class="text-xs text-sky-400/90 pt-3 flex items-center justify-center gap-1.5 font-medium">
                        <span>👆 Toca para voltear o pulsa</span>
                        <kbd class="px-1.5 py-0.5 rounded bg-slate-800 border border-slate-700 text-slate-200 font-mono text-[10px]">Espacio</kbd>
                        <span>/</span>
                        <kbd class="px-1.5 py-0.5 rounded bg-slate-800 border border-slate-700 text-slate-200 font-mono text-[10px]">Enter</kbd>
                      </div>
                    ` : `
                      <div class="text-[11px] font-bold text-emerald-400 uppercase tracking-widest">Solución Oficial BOE</div>
                      <div class="text-base sm:text-xl font-bold text-emerald-200 leading-relaxed">
                        ${this.applyMnemonicHighlights(card.back)}
                      </div>
                      <div class="text-xs font-mono text-slate-400 pt-2">
                        ⚖️ ${card.reference}
                      </div>
                    `}
                  </div>

                  <div class="text-center text-[11px] text-slate-500">
                    ${currentRating ? `Estado actual: <strong class="uppercase ${currentRating === 'facil' ? 'text-emerald-400' : currentRating === 'duda' ? 'text-amber-400' : 'text-rose-400'}">${currentRating}</strong>` : 'Sin evaluar aún en esta sesión'}
                  </div>
                </div>
              </div>

              <!-- BOTONES DE AUTOEVALUACIÓN (SISTEMA LEITNER CON ATAJOS) -->
              <div class="grid grid-cols-3 gap-3">
                <button onclick="window.app.rateCard(${card.id}, 'fallada')" class="py-3 px-2 bg-rose-500/10 hover:bg-rose-500/20 active:scale-95 border border-rose-500/30 rounded-2xl text-rose-400 font-extrabold text-xs sm:text-sm transition-all flex flex-col items-center gap-1">
                  <div class="flex items-center gap-1">
                    <span>❌</span>
                    <span>Fallada</span>
                    <kbd class="text-[10px] font-mono px-1.5 py-0.5 rounded bg-rose-950/80 border border-rose-800/80 text-rose-300 ml-1">[1]</kbd>
                  </div>
                  <span class="text-[10px] text-rose-300/80 font-normal">Reinserta al final</span>
                </button>

                <button onclick="window.app.rateCard(${card.id}, 'duda')" class="py-3 px-2 bg-amber-500/10 hover:bg-amber-500/20 active:scale-95 border border-amber-500/30 rounded-2xl text-amber-400 font-extrabold text-xs sm:text-sm transition-all flex flex-col items-center gap-1">
                  <div class="flex items-center gap-1">
                    <span>🤔</span>
                    <span>Con Duda</span>
                    <kbd class="text-[10px] font-mono px-1.5 py-0.5 rounded bg-amber-950/80 border border-amber-800/80 text-amber-300 ml-1">[2]</kbd>
                  </div>
                  <span class="text-[10px] text-amber-300/80 font-normal">Para repasar</span>
                </button>

                <button onclick="window.app.rateCard(${card.id}, 'facil')" class="py-3 px-2 bg-emerald-500/10 hover:bg-emerald-500/20 active:scale-95 border border-emerald-500/30 rounded-2xl text-emerald-400 font-extrabold text-xs sm:text-sm transition-all flex flex-col items-center gap-1">
                  <div class="flex items-center gap-1">
                    <span>✅</span>
                    <span>Fácil</span>
                    <kbd class="text-[10px] font-mono px-1.5 py-0.5 rounded bg-emerald-950/80 border border-emerald-800/80 text-emerald-300 ml-1">[3]</kbd>
                  </div>
                  <span class="text-[10px] text-emerald-300/80 font-normal">Consolidada</span>
                </button>
              </div>

              <!-- CONTROLES DE NAVEGACIÓN MANUAL -->
              <div class="flex items-center justify-between pt-3">
                <button onclick="window.app.prevCard()" ${this.flashcardState.currentIndex === 0 ? 'disabled' : ''} class="px-4 py-2 bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-slate-300 font-bold rounded-xl text-xs flex items-center gap-1.5">
                  <span>&larr; Anterior</span>
                  <kbd class="text-[10px] font-mono px-1 rounded bg-black/40 text-slate-400">[←]</kbd>
                </button>
                <button onclick="window.app.nextCard()" ${this.flashcardState.currentIndex === totalInDeck - 1 ? 'disabled' : ''} class="px-4 py-2 bg-sky-500 hover:bg-sky-400 disabled:opacity-40 text-slate-950 font-extrabold rounded-xl text-xs flex items-center gap-1.5">
                  <span>Siguiente &rarr;</span>
                  <kbd class="text-[10px] font-mono px-1 rounded bg-black/20 text-slate-950">[→]</kbd>
                </button>
              </div>
            `;
          })()}
        ` : `
          <!-- ESTADO VACÍO -->
          <div class="bg-slate-900 border border-slate-800 rounded-3xl p-8 text-center space-y-4 my-6">
            <div class="text-4xl">🔍</div>
            <h3 class="text-lg font-bold text-white">No hay tarjetas con el filtro seleccionado</h3>
            <p class="text-xs text-slate-400 max-w-sm mx-auto">
              No tienes tarjetas en este estado para la categoría elegida. Puedes cambiar de filtro o reiniciar la baraja.
            </p>
            <div class="pt-2">
              <button onclick="window.app.setFlashcardStatusFilter('all')" class="px-4 py-2 bg-sky-500 hover:bg-sky-400 text-slate-950 font-bold rounded-xl text-xs">
                Mostrar Todas las Tarjetas
              </button>
            </div>
          </div>
        `}
      </div>
    `;
  }

  flipCard() {
    this.flashcardState.isFlipped = !this.flashcardState.isFlipped;
    this.setTab('flashcards');
  }

  rateCard(cardId, rating) {
    this.saveCardRating(cardId, rating);
    this.flashcardState.reviewedCount++;

    const deck = this.flashcardState.sessionDeck;
    const currentCard = deck ? deck[this.flashcardState.currentIndex] : null;

    // RE-INSERCIÓN LEITNER: Si la tarjeta es marcada como fallada, se reinserta al final de la baraja activa
    if (rating === 'fallada' && currentCard) {
      deck.push(currentCard);
      this.flashcardState.reinsertedCount++;
    }

    this.flashcardState.currentIndex++;
    this.flashcardState.isFlipped = false;
    this.setTab('flashcards');
  }

  nextCard() {
    if (this.flashcardState.sessionDeck && this.flashcardState.currentIndex < this.flashcardState.sessionDeck.length - 1) {
      this.flashcardState.currentIndex++;
      this.flashcardState.isFlipped = false;
      this.setTab('flashcards');
    }
  }

  prevCard() {
    if (this.flashcardState.currentIndex > 0) {
      this.flashcardState.currentIndex--;
      this.flashcardState.isFlipped = false;
      this.setTab('flashcards');
    }
  }

  // =========================================================================
  // MÓDULO 5: ANALÍTICAS Y CUADRO DE MANDO
  // =========================================================================
  renderAnalytics() {
    const metrics = calculateDashboardMetrics(this.examHistory);
    const totalSimulacros = metrics.totalExams;
    const mediaPuntosOficial = metrics.oficialCount > 0 ? metrics.mediaOficial : null;
    const oficialSimsCount = metrics.oficialCount;
    const otrosSimsCount = metrics.parcialCount;
    const aprobadosOficialCount = metrics.aprobadosOficialCount;
    const pctOficialAprobado = metrics.pctOficialAprobado;

    let totalComunCorrect = 0, totalComunTotal = 0;
    let totalEspCorrect = 0, totalEspTotal = 0;

    const topicStats = {};
    for (let t = 1; t <= 10; t++) {
      topicStats[t] = { correct: 0, wrong: 0, blank: 0, total: 0 };
    }

    this.examHistory.forEach(h => {
      if (h.reviewList) {
        h.reviewList.forEach(r => {
          if (r.question && r.question.block === 'comun') {
            totalComunTotal++;
            if (r.isCorrect) totalComunCorrect++;
          } else if (r.question && r.question.block === 'especifico') {
            totalEspTotal++;
            if (r.isCorrect) totalEspCorrect++;
          }

          const tId = r.question?.topicId;
          if (tId && topicStats[tId]) {
            topicStats[tId].total++;
            if (r.isBlank) topicStats[tId].blank++;
            else if (r.isCorrect) topicStats[tId].correct++;
            else topicStats[tId].wrong++;
          }
        });
      }
    });

    const pctComun = totalComunTotal > 0 ? Math.round((totalComunCorrect / totalComunTotal) * 100) : 0;
    const pctEsp = totalEspTotal > 0 ? Math.round((totalEspCorrect / totalEspTotal) * 100) : 0;

    const topicTitles = {
      1: 'T1: Constitución Española (1978)',
      2: 'T2: Gobierno y AGE (Ley 40/2015)',
      3: 'T3: Personal Laboral CUAGE y TREBEP',
      4: 'T4: Políticas de Igualdad y Discapacidad',
      5: 'T5: Control de Accesos y Seguridad',
      6: 'T6: Paquetería y Valija Oficial',
      7: 'T7: Reprografía y Formatos DIN/ISO',
      8: 'T8: Correspondencia y Burofax Correos',
      9: 'T9: Recados Oficiales y Secretos',
      10: 'T10: Anomalías, Averías y PRL'
    };

    const last5Sims = this.examHistory.slice(0, 5);

    return `
      <div class="max-w-4xl mx-auto space-y-8 animate-fadeIn pb-16">
        <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h1 class="text-2xl sm:text-3xl font-black text-white flex items-center gap-2">
              <span>📊</span> Cuadro de Mando y Analíticas
            </h1>
            <p class="text-xs sm:text-sm text-slate-400">
              Métricas auditadas con separación estricta por modalidad y normalización a base 60.
            </p>
          </div>

          <!-- BOTONES DE EXPORTAR / IMPORTAR BACKUP -->
          <div class="flex items-center gap-2">
            <button onclick="window.app.exportProgress()" class="px-3.5 py-2 bg-slate-800 hover:bg-slate-700 text-white font-bold text-xs rounded-xl border border-slate-700 flex items-center gap-1.5 shadow">
              <span>📥</span> Exportar JSON
            </button>
            <label class="px-3.5 py-2 bg-sky-500 hover:bg-sky-400 text-slate-950 font-extrabold text-xs rounded-xl shadow cursor-pointer flex items-center gap-1.5">
              <span>📤</span> Importar
              <input type="file" accept=".json,application/json,text/plain" onchange="window.app.importProgress(event)" class="hidden">
            </label>
          </div>
        </div>

        <!-- 3 KPIS MAESTROS (MÉTRICAS AISLADAS POR MODALIDAD) -->
        <div class="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div class="bg-slate-900 border border-slate-800 rounded-2xl p-5">
            <div class="text-xs text-slate-400 font-bold uppercase tracking-wider">Simulacros Realizados</div>
            <div class="text-3xl font-black text-white mt-1">${totalSimulacros}</div>
            <div class="text-xs text-sky-400 mt-1">${oficialSimsCount} oficiales &bull; ${otrosSimsCount} parciales</div>
          </div>

          <div class="bg-slate-900 border border-slate-800 rounded-2xl p-5">
            <div class="text-xs text-slate-400 font-bold uppercase tracking-wider">Media Neta Oficial / 60 (-1/3)</div>
            <div class="text-3xl font-black ${mediaPuntosOficial !== null && Number(mediaPuntosOficial) >= 30 ? 'text-emerald-400' : mediaPuntosOficial !== null ? 'text-amber-400' : 'text-slate-500'} mt-1">
              ${mediaPuntosOficial !== null ? `${mediaPuntosOficial} <span class="text-base text-slate-500 font-normal">/ 60</span>` : '—'}
            </div>
            <div class="text-xs text-slate-400 mt-1">${oficialSimsCount > 0 ? 'Corte: 30,00 netos' : 'Sin simulacros oficiales de 60q'}</div>
          </div>

          <div class="bg-slate-900 border border-slate-800 rounded-2xl p-5">
            <div class="text-xs text-slate-400 font-bold uppercase tracking-wider">% Simulacros Oficiales Aprobados</div>
            <div class="text-3xl font-black ${pctOficialAprobado !== null && pctOficialAprobado >= 50 ? 'text-emerald-400' : pctOficialAprobado !== null ? 'text-amber-400' : 'text-slate-500'} mt-1">
              ${pctOficialAprobado !== null ? `${pctOficialAprobado}%` : '—'}
            </div>
            <div class="text-xs text-slate-400 mt-1">
              ${pctOficialAprobado !== null ? `${aprobadosOficialCount} de ${oficialSimsCount} oficiales aprobados` : 'Excluye pruebas cortas de 20/40q'}
            </div>
          </div>
        </div>

        <!-- TENDENCIA ÚLTIMOS 5 SIMULACROS -->
        <div class="bg-slate-900 border border-slate-800 rounded-3xl p-6 sm:p-8 space-y-4">
          <h2 class="text-lg font-bold text-white flex items-center gap-2">
            <span>📈</span> Tendencia de los Últimos 5 Simulacros
          </h2>
          ${last5Sims.length > 0 ? `
            <div class="grid grid-cols-1 sm:grid-cols-5 gap-3">
              ${last5Sims.map((sim, sIdx) => {
                const total = sim.totalGraded || sim.total || 60;
                const base60 = total > 0 ? ((sim.netScore / total) * 60).toFixed(1) : '0.0';
                return `
                  <div class="bg-slate-950/80 p-3.5 rounded-2xl border ${sim.passed ? 'border-emerald-500/40' : 'border-rose-500/30'} flex flex-col justify-between">
                    <div>
                      <div class="flex items-center justify-between text-[11px] font-bold">
                        <span class="text-slate-400">#${last5Sims.length - sIdx}</span>
                        <span class="${sim.passed ? 'text-emerald-400' : 'text-rose-400'} uppercase">${sim.passed ? 'Apto' : 'No Apto'}</span>
                      </div>
                      <div class="text-xl font-black text-white mt-1">${sim.netScore} <span class="text-xs font-normal text-slate-400">/ ${total}</span></div>
                      ${total !== 60 ? `<div class="text-[10px] text-sky-400 font-mono">${base60} / 60 norm.</div>` : ''}
                    </div>
                    <div class="text-[10px] text-slate-500 mt-2 border-t border-slate-800/80 pt-1.5">${sim.mode} &bull; ${sim.date.split(',')[0] || sim.date}</div>
                  </div>
                `;
              }).join('')}
            </div>
          ` : `
            <p class="text-xs text-slate-500 py-3">Aún no has completado ningún simulacro para calcular la tendencia.</p>
          `}
        </div>

        <!-- RADAR / BARRAS DE PRECISIÓN POR BLOQUE -->
        <div class="bg-slate-900 border border-slate-800 rounded-3xl p-6 sm:p-8 space-y-6">
          <h2 class="text-lg font-bold text-white flex items-center gap-2">
            <span>🎯</span> Precisión Discriminada por Bloque de Convocatoria
          </h2>

          <div class="space-y-5">
            <!-- BLOQUE COMÚN -->
            <div>
              <div class="flex justify-between text-xs font-bold mb-1.5">
                <span class="text-indigo-400">Bloque Común (33,3% del examen &bull; Temas 1-4)</span>
                <span class="text-white">${pctComun}% (${totalComunCorrect}/${totalComunTotal})</span>
              </div>
              <div class="w-full bg-slate-950 rounded-full h-3.5 border border-slate-800 overflow-hidden">
                <div class="bg-indigo-500 h-full rounded-full transition-all duration-500" style="width: ${pctComun}%"></div>
              </div>
            </div>

            <!-- BLOQUE ESPECÍFICO -->
            <div>
              <div class="flex justify-between text-xs font-bold mb-1.5">
                <span class="text-emerald-400">Bloque Específico (66,7% del examen &bull; Temas 5-10)</span>
                <span class="text-white">${pctEsp}% (${totalEspCorrect}/${totalEspTotal})</span>
              </div>
              <div class="w-full bg-slate-950 rounded-full h-3.5 border border-slate-800 overflow-hidden">
                <div class="bg-emerald-500 h-full rounded-full transition-all duration-500" style="width: ${pctEsp}%"></div>
              </div>
            </div>
          </div>
        </div>

        <!-- DESGLOSE PORMENORIZADO POR LOS 10 TEMAS -->
        <div class="bg-slate-900 border border-slate-800 rounded-3xl p-6 sm:p-8 space-y-4">
          <h2 class="text-lg font-bold text-white flex items-center gap-2">
            <span>📚</span> Rendimiento Pormenorizado por Temas (1 al 10)
          </h2>
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            ${[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(tId => {
              const stat = topicStats[tId];
              const pct = stat.total > 0 ? Math.round((stat.correct / stat.total) * 100) : 0;
              const hasData = stat.total > 0;
              let badgeColor = 'text-slate-500 bg-slate-800';
              if (hasData) {
                if (pct >= 75) badgeColor = 'text-emerald-300 bg-emerald-500/20 border border-emerald-500/30';
                else if (pct >= 50) badgeColor = 'text-amber-300 bg-amber-500/20 border border-amber-500/30';
                else badgeColor = 'text-rose-300 bg-rose-500/20 border border-rose-500/30';
              }

              return `
                <div class="bg-slate-950/70 p-3.5 rounded-2xl border border-slate-800/80 flex items-center justify-between gap-3">
                  <div class="space-y-0.5 min-w-0">
                    <div class="font-bold text-white truncate">${topicTitles[tId]}</div>
                    <div class="text-[11px] text-slate-400">
                      ${hasData ? `+${stat.correct} aciertos &bull; -${stat.wrong} fallos &bull; ${stat.blank} blancas` : 'Sin preguntas registradas'}
                    </div>
                  </div>
                  <div class="shrink-0 text-right">
                    <span class="px-2 py-1 rounded-lg text-xs font-black ${badgeColor}">
                      ${hasData ? `${pct}%` : 'N/D'}
                    </span>
                  </div>
                </div>
              `;
            }).join('')}
          </div>
        </div>

        <!-- HISTORIAL DE SIMULACROS -->
        <div class="bg-slate-900 border border-slate-800 rounded-3xl p-6 sm:p-8 space-y-4">
          <div class="flex items-center justify-between">
            <h2 class="text-lg font-bold text-white flex items-center gap-2">
              <span>📜</span> Histórico de Pruebas Realizadas
            </h2>
            ${totalSimulacros > 0 ? `
              <button onclick="window.app.clearHistory()" class="text-xs text-rose-400 hover:underline">
                Borrar Historial
              </button>
            ` : ''}
          </div>

          ${totalSimulacros > 0 ? `
            <div class="space-y-2.5">
              ${this.examHistory.map((h, i) => {
                const total = h.totalGraded || h.total || 60;
                const timeStr = h.timeSpent || (h.timeSpentSecs ? `${Math.floor(h.timeSpentSecs / 60)} min ${h.timeSpentSecs % 60} s` : '—');
                return `
                  <div class="bg-slate-950/70 border border-slate-800 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <div class="flex items-center gap-2">
                        <span class="text-xs font-black uppercase px-2 py-0.5 rounded ${h.passed ? 'bg-emerald-500/20 text-emerald-400' : 'bg-rose-500/20 text-rose-400'}">
                          ${h.passed ? 'APROBADO' : 'SUSPENSO'}
                        </span>
                        <span class="text-xs font-bold text-white uppercase">${h.mode}</span>
                        <span class="text-[11px] text-slate-500 font-mono">(${total} preg.)</span>
                      </div>
                      <div class="text-[11px] text-slate-500 mt-1">${h.date} &bull; Tiempo: ${timeStr}</div>
                    </div>

                    <div class="flex items-center gap-4 text-xs font-mono">
                      <span class="text-emerald-400 font-bold">+${h.correct} aciertos</span>
                      <span class="text-rose-400 font-bold">-${h.wrong} fallos</span>
                      <span class="text-slate-400">${h.blank} blanco</span>
                      <span class="text-base font-black ${h.passed ? 'text-emerald-400' : 'text-amber-400'} ml-2">
                        ${h.netScore} pts
                      </span>
                    </div>
                  </div>
                `;
              }).join('')}
            </div>
          ` : `
            <div class="text-center py-8 text-slate-500 text-xs">
              Aún no has completado ningún simulacro. Inicia uno en la pestaña Simulador.
            </div>
          `}
        </div>
      </div>
    `;
  }

  clearHistory() {
    if (confirm('¿Estás seguro de que deseas borrar tu histórico de simulacros?')) {
      this.examHistory = [];
      localStorage.removeItem(STORAGE_KEYS.HISTORY);
      this.setTab('analiticas');
    }
  }

  // =========================================================================
  // MÓDULO 6: PODCAST Y AUDIO-REPASO TÁCTICO (HTML5 + WEB SPEECH DUAL ENGINE)
  // =========================================================================
  setupAudioListeners() {
    this.audioElement.addEventListener('timeupdate', () => {
      this.podcastState.currentTime = this.audioElement.currentTime;
      this.podcastState.duration = this.audioElement.duration || 0;
      this.updateAudioProgressUI();
    });
    this.audioElement.addEventListener('ended', () => {
      this.onAudioTrackEnded();
    });
    this.audioElement.addEventListener('play', () => {
      this.podcastState.isPlaying = true;
      this.updateAudioPlayButtonUI();
      this.updateMiniPlayer();
    });
    this.audioElement.addEventListener('pause', () => {
      this.podcastState.isPlaying = false;
      this.updateAudioPlayButtonUI();
      this.updateMiniPlayer();
    });
    this.audioElement.addEventListener('error', (e) => {
      console.warn('Audio file error or missing, fallback to Web Speech available:', e);
    });
  }

  formatTime(seconds) {
    if (!seconds || isNaN(seconds)) return '00:00';
    const mins = Math.floor(seconds / 60);
    const secs = Math.floor(seconds % 60);
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }

  cleanScriptForSpeech(text) {
    if (!text) return '';
    let cleaned = text
      .replace(/<[^>]+>/g, '')
      .replace(/[#*`_~]/g, '');

    const expansions = [
      [/\barts?\.\s*/gi, 'artículo '],
      [/\barts\.\s*/gi, 'artículos '],
      [/\bn[ºo]\.?\s*/gi, 'número '],
      [/\bCE\b/g, 'Constitución Española'],
      [/\bAGE\b/g, 'A-G-E'],
      [/\bBOE\b/g, 'B-O-E'],
      [/\bCUAGE\b/g, 'Convenio Único'],
      [/\bTRLET\b/g, 'Estatuto de los Trabajadores'],
      [/\bLO\s*3\/2007\b/gi, 'Ley Orgánica tres de dos mil siete'],
      [/\bLO\s*1\/2004\b/gi, 'Ley Orgánica una de dos mil cuatro'],
      [/\b3\/5\b/g, 'tres quintos'],
      [/\b2\/3\b/g, 'dos tercios'],
      [/\b1\/10\b/g, 'una décima parte'],
      [/\b1\s*m²\b/gi, 'un metro cuadrado'],
      [/\b2\s*m²\b/gi, 'dos metros cuadrados'],
      [/\b10\s*m³\b/gi, 'diez metros cúbicos'],
      [/\b80\s*g\/m²\b/gi, 'ochenta gramos por metro cuadrado'],
      [/\b17\s*ºC\b/gi, 'diecisiete grados centígrados'],
      [/\b27\s*ºC\b/gi, 'veintisiete grados centígrados'],
      [/\bDNI\b/g, 'D-N-I'],
      [/\bTIE\b/g, 'T-I-E'],
      [/\bNRBQ\b/g, 'N-R-B-Q'],
      [/\bCO2\b/g, 'C-O-dos'],
      [/\bRGPD\b/g, 'Reglamento General de Protección de Datos'],
      [/\bDIN\s*A(\d)\b/gi, 'DIN A $1']
    ];

    for (const [regex, replacement] of expansions) {
      cleaned = cleaned.replace(regex, replacement);
    }

    return cleaned.replace(/\s+/g, ' ').trim();
  }

  getTrackAudioSrc(track, voiceType = this.podcastState.voiceType) {
    if (!track) return '';
    if (voiceType === 'elvira') {
      return track.audioSrc.replace('.mp3', '_elvira.mp3');
    }
    return track.audioSrc;
  }

  setPodcastVoice(voiceType) {
    this.podcastState.voiceType = voiceType;
    const track = this.podcasts.find(t => t.id === this.podcastState.currentTrackId) || this.podcasts[0];
    const wasPlaying = this.podcastState.isPlaying;
    const currentTime = this.podcastState.currentTime;

    if (this.podcastState.engine === 'mp3') {
      this.audioElement.src = this.getTrackAudioSrc(track, voiceType);
      this.audioElement.currentTime = currentTime;
      this.audioElement.playbackRate = this.podcastState.playbackRate;
      if (wasPlaying) {
        this.audioElement.play().catch(e => console.warn('Error al cambiar voz de audio:', e));
      }
    } else if (this.podcastState.engine === 'speech') {
      if (wasPlaying) {
        this.playSpeech();
      }
    }

    if (this.activeTab === 'podcast') {
      const mainContainer = document.getElementById('app-main-content');
      if (mainContainer) mainContainer.innerHTML = this.renderPodcastView();
    }
    this.updateMiniPlayer();
  }

  playSpeech() {
    if (!('speechSynthesis' in window)) {
      alert('Tu navegador no cuenta con soporte nativo para Síntesis de Voz Web.');
      return;
    }
    window.speechSynthesis.cancel();
    const track = this.podcasts.find(t => t.id === this.podcastState.currentTrackId) || this.podcasts[0];
    const textToSpeak = this.cleanScriptForSpeech(track.script);
    const utterance = new SpeechSynthesisUtterance(textToSpeak);
    utterance.lang = 'es-ES';
    utterance.rate = this.podcastState.playbackRate;

    const voices = window.speechSynthesis.getVoices();
    let preferredVoice = null;
    if (this.podcastState.voiceType === 'elvira') {
      preferredVoice = voices.find(v => v.lang.startsWith('es') && (v.name.includes('Elvira') || v.name.includes('Monica') || v.name.includes('Helena') || v.name.includes('Laura') || v.name.toLowerCase().includes('female')));
    } else {
      preferredVoice = voices.find(v => v.lang.startsWith('es') && (v.name.includes('Alvaro') || v.name.includes('Pablo') || v.name.includes('Jorge') || v.name.toLowerCase().includes('male')));
    }
    if (!preferredVoice) {
      preferredVoice = voices.find(v => v.lang.startsWith('es') || v.lang.includes('es'));
    }
    if (preferredVoice) utterance.voice = preferredVoice;

    utterance.onstart = () => {
      this.podcastState.isPlaying = true;
      this.updateAudioPlayButtonUI();
      this.updateMiniPlayer();
    };
    utterance.onend = () => {
      this.onAudioTrackEnded();
    };
    utterance.onerror = () => {
      this.podcastState.isPlaying = false;
      this.updateAudioPlayButtonUI();
      this.updateMiniPlayer();
    };

    this.speechUtterance = utterance;
    window.speechSynthesis.speak(utterance);
    this.podcastState.isPlaying = true;
    this.updateAudioPlayButtonUI();
    this.updateMiniPlayer();
  }

  pauseSpeech() {
    if ('speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    this.podcastState.isPlaying = false;
    this.updateAudioPlayButtonUI();
    this.updateMiniPlayer();
  }

  togglePlayPodcast() {
    if (this.podcastState.engine === 'mp3') {
      const track = this.podcasts.find(t => t.id === this.podcastState.currentTrackId) || this.podcasts[0];
      const targetSrc = this.getTrackAudioSrc(track, this.podcastState.voiceType);
      if (!this.audioElement.src || !this.audioElement.src.includes(targetSrc.replace('./', ''))) {
        this.audioElement.src = targetSrc;
      }

      if (this.podcastState.isPlaying) {
        this.audioElement.pause();
      } else {
        this.audioElement.playbackRate = this.podcastState.playbackRate;
        this.audioElement.play().catch(err => {
          console.warn('HTML5 Audio falló o archivo local no presente; activando Voz Neuronal Web Speech:', err);
          this.toggleAudioEngine('speech');
          this.playSpeech();
        });
      }
    } else {
      if (this.podcastState.isPlaying) {
        this.pauseSpeech();
      } else {
        this.playSpeech();
      }
    }
  }

  playTrack(trackId) {
    this.podcastState.currentTrackId = trackId;
    const track = this.podcasts.find(t => t.id === trackId) || this.podcasts[0];

    if (this.podcastState.engine === 'mp3') {
      this.audioElement.src = this.getTrackAudioSrc(track, this.podcastState.voiceType);
      this.audioElement.playbackRate = this.podcastState.playbackRate;
      this.audioElement.currentTime = 0;
      this.audioElement.play().catch(() => {
        this.toggleAudioEngine('speech');
        this.playSpeech();
      });
    } else {
      this.playSpeech();
    }

    if (this.activeTab === 'podcast') {
      const mainContainer = document.getElementById('app-main-content');
      if (mainContainer) mainContainer.innerHTML = this.renderPodcastView();
    }
    this.updateMiniPlayer();
  }

  seekAudio(deltaSeconds) {
    if (this.podcastState.engine === 'mp3') {
      this.audioElement.currentTime = Math.max(0, Math.min(this.audioElement.duration || 3600, this.audioElement.currentTime + deltaSeconds));
    } else {
      this.playSpeech();
    }
  }

  handleProgressBarClick(event) {
    if (this.podcastState.engine === 'mp3' && this.podcastState.duration > 0) {
      const bar = event.currentTarget;
      const rect = bar.getBoundingClientRect();
      const clickX = event.clientX - rect.left;
      const pct = Math.max(0, Math.min(1, clickX / rect.width));
      this.audioElement.currentTime = pct * this.podcastState.duration;
    }
  }

  setAudioPlaybackRate(rate) {
    this.podcastState.playbackRate = rate;
    this.audioElement.playbackRate = rate;
    if (this.podcastState.engine === 'speech' && this.podcastState.isPlaying) {
      this.playSpeech();
    } else if (this.activeTab === 'podcast') {
      const mainContainer = document.getElementById('app-main-content');
      if (mainContainer) mainContainer.innerHTML = this.renderPodcastView();
    }
  }

  toggleAudioEngine(forceEngine) {
    const wasPlaying = this.podcastState.isPlaying;
    if (this.podcastState.engine === 'speech') {
      this.pauseSpeech();
    } else {
      this.audioElement.pause();
    }

    this.podcastState.engine = forceEngine || (this.podcastState.engine === 'mp3' ? 'speech' : 'mp3');

    if (wasPlaying) {
      if (this.podcastState.engine === 'speech') {
        this.playSpeech();
      } else {
        const track = this.podcasts.find(t => t.id === this.podcastState.currentTrackId) || this.podcasts[0];
        this.audioElement.src = track.audioSrc;
        this.audioElement.play().catch(() => this.playSpeech());
      }
    }

    if (this.activeTab === 'podcast') {
      const mainContainer = document.getElementById('app-main-content');
      if (mainContainer) mainContainer.innerHTML = this.renderPodcastView();
    }
    this.updateMiniPlayer();
  }

  toggleTranscriptCollapse() {
    this.podcastState.transcriptCollapsed = !this.podcastState.transcriptCollapsed;
    if (this.activeTab === 'podcast') {
      const mainContainer = document.getElementById('app-main-content');
      if (mainContainer) mainContainer.innerHTML = this.renderPodcastView();
    }
  }

  onAudioTrackEnded() {
    this.podcastState.isPlaying = false;
    this.podcastState.currentTime = 0;
    this.updateAudioPlayButtonUI();
    this.updateMiniPlayer();
    if (this.podcastState.currentTrackId < 10) {
      this.playTrack(this.podcastState.currentTrackId + 1);
    }
  }

  updateAudioProgressUI() {
    const curTimeEl = document.getElementById('podcast-current-time');
    const durEl = document.getElementById('podcast-duration');
    const barEl = document.getElementById('podcast-progress-bar');
    if (curTimeEl) curTimeEl.textContent = this.formatTime(this.podcastState.currentTime);
    if (durEl && this.podcastState.duration > 0) durEl.textContent = this.formatTime(this.podcastState.duration);
    if (barEl && this.podcastState.duration > 0) {
      barEl.style.width = `${(this.podcastState.currentTime / this.podcastState.duration) * 100}%`;
    }
  }

  updateAudioPlayButtonUI() {
    const btn = document.getElementById('podcast-play-btn');
    if (btn) {
      btn.innerHTML = `
        <span class="text-xl">${this.podcastState.isPlaying ? '⏸️' : '▶️'}</span>
        <span>${this.podcastState.isPlaying ? 'Pausar' : 'Reproducir'}</span>
      `;
    }
    const miniBtn = document.getElementById('mini-player-play-btn');
    if (miniBtn) {
      miniBtn.textContent = this.podcastState.isPlaying ? '⏸️' : '▶️';
    }
  }

  updateMiniPlayer() {
    const container = document.getElementById('podcast-mini-player');
    if (!container) return;

    if (this.activeTab === 'podcast' || (!this.podcastState.isPlaying && this.podcastState.currentTime === 0)) {
      container.innerHTML = '';
      return;
    }

    const currentTrack = this.podcasts.find(t => t.id === this.podcastState.currentTrackId) || this.podcasts[0];

    container.innerHTML = `
      <div class="fixed bottom-16 xl:bottom-4 right-4 left-4 xl:left-auto xl:w-96 z-40 bg-slate-900/95 backdrop-blur-md border border-sky-500/40 rounded-2xl p-3 shadow-2xl flex items-center justify-between gap-3 animate-fadeIn">
        <div class="flex items-center gap-3 overflow-hidden cursor-pointer flex-1" onclick="window.app.setTab('podcast')">
          <div class="w-10 h-10 rounded-xl bg-gradient-to-tr from-sky-500 to-indigo-600 flex items-center justify-center text-lg text-white shrink-0 ${this.podcastState.isPlaying ? 'animate-pulse' : ''}">
            🎧
          </div>
          <div class="overflow-hidden min-w-0">
            <div class="text-[10px] font-bold text-sky-400 uppercase truncate">Audio-Repaso Táctico</div>
            <div class="text-xs font-bold text-white truncate">${currentTrack.title}</div>
            <div class="text-[10px] text-slate-400 font-mono">${this.formatTime(this.podcastState.currentTime)} / ${currentTrack.duration}</div>
          </div>
        </div>
        <div class="flex items-center gap-2 shrink-0">
          <button onclick="window.app.togglePlayPodcast()" id="mini-player-play-btn" class="w-9 h-9 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 flex items-center justify-center font-bold text-sm shadow">
            ${this.podcastState.isPlaying ? '⏸️' : '▶️'}
          </button>
          <button onclick="window.app.setTab('podcast')" class="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-[10px] font-bold border border-slate-700">
            Ver ↗
          </button>
        </div>
      </div>
    `;
  }

  selectTopicAndOpenStudy(topicId) {
    this.selectedTopicId = topicId;
    this.studySubTab = 'temas';
    this.setTab('estudio');
  }

  renderPodcastView() {
    const currentTrack = this.podcasts.find(t => t.id === this.podcastState.currentTrackId) || this.podcasts[0];
    const isPlaying = this.podcastState.isPlaying;
    const rate = this.podcastState.playbackRate;
    const isSpeech = this.podcastState.engine === 'speech';

    return `
      <div class="max-w-5xl mx-auto space-y-8 animate-fadeIn pb-16">
        <!-- HEADER DEL MÓDULO -->
        <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-800">
          <div>
            <div class="flex items-center gap-2">
              <span class="px-2.5 py-0.5 rounded-full text-xs font-black uppercase bg-sky-500/10 text-sky-400 border border-sky-500/20">
                10 Pistas Locutadas &bull; Convocatoria 2026
              </span>
              <span class="text-xs text-slate-400">&bull; 100% Offline-Ready</span>
            </div>
            <h1 class="text-2xl sm:text-4xl font-black text-white mt-1 flex items-center gap-2">
              <span>🎧</span> Podcast & Audio-Repaso Táctico
            </h1>
            <p class="text-xs sm:text-sm text-slate-400">
              Locución de alta retención para los 10 temas oficiales (33% Común / 67% Específico) con guion dinámico mnemotécnico.
            </p>
          </div>

          <!-- SELECTOR DE VOZ NEURONAL HD Y MOTOR -->
          <div class="flex flex-wrap items-center gap-2">
            <!-- SELECTOR DE VOZ (ÁLVARO / ELVIRA) -->
            <div class="inline-flex items-center p-1 bg-slate-900 border border-slate-800 rounded-2xl">
              <button onclick="window.app.setPodcastVoice('alvaro')" class="px-3 py-1.5 rounded-xl text-xs font-bold transition-all ${this.podcastState.voiceType === 'alvaro' ? 'bg-sky-500 text-slate-950 font-black shadow' : 'text-slate-400 hover:text-white'}">
                <span>👨</span> Álvaro (Táctica)
              </button>
              <button onclick="window.app.setPodcastVoice('elvira')" class="px-3 py-1.5 rounded-xl text-xs font-bold transition-all ${this.podcastState.voiceType === 'elvira' ? 'bg-sky-500 text-slate-950 font-black shadow' : 'text-slate-400 hover:text-white'}">
                <span>👩</span> Elvira (Pedagógica)
              </button>
            </div>

            <!-- SELECTOR DE MOTOR DE AUDIO (DUAL ENGINE) -->
            <div class="inline-flex items-center p-1 bg-slate-900 border border-slate-800 rounded-2xl">
              <button onclick="window.app.toggleAudioEngine('mp3')" class="px-3 py-1.5 rounded-xl text-xs font-bold transition-all ${!isSpeech ? 'bg-emerald-500 text-slate-950 font-black shadow' : 'text-slate-400 hover:text-white'}">
                <span>📻</span> MP3 Estudio HD
              </button>
              <button onclick="window.app.toggleAudioEngine('speech')" class="px-3 py-1.5 rounded-xl text-xs font-bold transition-all ${isSpeech ? 'bg-emerald-500 text-slate-950 font-black shadow' : 'text-slate-400 hover:text-white'}">
                <span>🗣️</span> Voz Sintética Web
              </button>
            </div>
          </div>
        </div>

        <!-- REPRODUCTOR PRINCIPAL HERO CARD -->
        <div class="bg-gradient-to-br from-slate-900 via-slate-900 to-sky-950 border border-sky-500/30 rounded-3xl p-6 sm:p-10 shadow-2xl space-y-6">
          <div class="flex flex-col md:flex-row md:items-center justify-between gap-6">
            <div class="space-y-2">
              <div class="flex flex-wrap items-center gap-2">
                <span class="px-3 py-1 rounded-lg text-xs font-black uppercase ${currentTrack.topicId <= 4 ? 'bg-indigo-500/20 text-indigo-300 border border-indigo-500/30' : 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'}">
                  ${currentTrack.topicId <= 4 ? 'Bloque Común (33%)' : 'Bloque Específico (67%)'}
                </span>
                <span class="text-xs text-slate-400 font-mono">Pista #${currentTrack.id} de 10</span>
                <span class="px-2.5 py-0.5 rounded-md text-[10px] font-black tracking-wide bg-sky-500/10 text-sky-400 border border-sky-500/20">
                  ✨ ${this.podcastState.voiceType === 'elvira' ? 'Locutora Elvira Neural (HD)' : 'Locutor Álvaro Neural (HD)'}
                </span>
              </div>
              <h2 class="text-xl sm:text-3xl font-black text-white leading-tight">
                ${currentTrack.title}
              </h2>
              <p class="text-xs sm:text-sm text-slate-300 max-w-2xl leading-relaxed">
                ${currentTrack.summary}
              </p>
            </div>

            <div class="flex flex-col items-center md:items-end justify-center shrink-0">
              <div class="text-xs text-slate-400 font-medium">Duración Estimada</div>
              <div class="text-2xl font-black text-sky-400 font-mono">${currentTrack.duration}</div>
              <button onclick="window.app.selectTopicAndOpenStudy(${currentTrack.topicId})" class="mt-2 text-xs font-bold text-sky-400 hover:text-sky-300 underline flex items-center gap-1">
                <span>📖</span> Ver Tema en Manual &rarr;
              </button>
            </div>
          </div>

          <!-- BARRA DE TIEMPO Y PROGRESO -->
          <div class="space-y-2 pt-2">
            <div class="flex items-center justify-between text-xs font-mono font-bold">
              <span id="podcast-current-time" class="text-sky-400">${this.formatTime(this.podcastState.currentTime)}</span>
              <span id="podcast-duration" class="text-slate-400">${this.formatTime(this.podcastState.duration) || currentTrack.duration}</span>
            </div>
            <div class="relative w-full h-3 bg-slate-950 rounded-full border border-slate-800 overflow-hidden cursor-pointer" onclick="window.app.handleProgressBarClick(event)">
              <div id="podcast-progress-bar" class="h-full bg-gradient-to-r from-sky-500 to-indigo-500 rounded-full transition-all duration-150" style="width: ${this.podcastState.duration > 0 ? (this.podcastState.currentTime / this.podcastState.duration) * 100 : 0}%"></div>
            </div>
          </div>

          <!-- CONTROLES DE REPRODUCCIÓN Y VELOCIDAD -->
          <div class="flex flex-wrap items-center justify-between gap-4 pt-4 border-t border-slate-800/80">
            <!-- SELECTOR DE VELOCIDAD -->
            <div class="flex items-center gap-1 bg-slate-950 p-1 rounded-xl border border-slate-800 text-xs font-bold">
              <span class="px-2 text-slate-500 text-[10px] uppercase">Vel:</span>
              <button onclick="window.app.setAudioPlaybackRate(1.0)" class="px-2.5 py-1 rounded-lg transition-all ${rate === 1.0 ? 'bg-sky-500 text-slate-950 font-black' : 'text-slate-400 hover:text-white'}">
                1.0x
              </button>
              <button onclick="window.app.setAudioPlaybackRate(1.2)" class="px-2.5 py-1 rounded-lg transition-all ${rate === 1.2 ? 'bg-sky-500 text-slate-950 font-black' : 'text-slate-400 hover:text-white'}">
                1.2x
              </button>
              <button onclick="window.app.setAudioPlaybackRate(1.5)" class="px-2.5 py-1 rounded-lg transition-all ${rate === 1.5 ? 'bg-sky-500 text-slate-950 font-black' : 'text-slate-400 hover:text-white'}">
                1.5x
              </button>
            </div>

            <!-- BOTONES CENTRALES DE TRANSPORTE -->
            <div class="flex items-center gap-3">
              <button onclick="window.app.seekAudio(-15)" title="Retroceder 15 segundos" class="w-11 h-11 rounded-2xl bg-slate-800 hover:bg-slate-700 active:scale-95 text-slate-300 flex items-center justify-center font-bold text-sm border border-slate-700 transition-all">
                ⏪ 15s
              </button>
              <button onclick="window.app.togglePlayPodcast()" id="podcast-play-btn" class="px-8 h-14 rounded-2xl bg-sky-500 hover:bg-sky-400 active:scale-95 text-slate-950 font-black text-base flex items-center gap-2.5 shadow-xl shadow-sky-500/25 transition-all">
                <span class="text-xl">${isPlaying ? '⏸️' : '▶️'}</span>
                <span>${isPlaying ? 'Pausar' : 'Reproducir'}</span>
              </button>
              <button onclick="window.app.seekAudio(15)" title="Avanzar 15 segundos" class="w-11 h-11 rounded-2xl bg-slate-800 hover:bg-slate-700 active:scale-95 text-slate-300 flex items-center justify-center font-bold text-sm border border-slate-700 transition-all">
                15s ⏩
              </button>
            </div>

            <!-- ATAJOS DE TECLADO NOTIFICACIÓN -->
            <div class="hidden lg:flex items-center gap-2 text-[11px] text-slate-500 font-mono">
              <span>Atajos:</span>
              <kbd class="px-1.5 py-0.5 rounded bg-slate-950 border border-slate-800 text-slate-400">[Espacio]</kbd> Play/Pause
              <kbd class="px-1.5 py-0.5 rounded bg-slate-950 border border-slate-800 text-slate-400">[←/→]</kbd> ±15s
            </div>
          </div>
        </div>

        <!-- GUION DINÁMICO DE LOCUCIÓN (COLLAPSIBLE TRANSCRIPTION PANEL) -->
        <div class="bg-slate-900 border border-slate-800 rounded-3xl p-6 sm:p-8 space-y-4 shadow-xl">
          <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-800">
            <div class="flex items-center gap-2.5">
              <span class="text-2xl">📄</span>
              <div>
                <h3 class="text-lg font-black text-white">Guion Completo y Transcripción de Estudio</h3>
                <p class="text-xs text-slate-400">Lectura sincronizada con resaltado mnemotécnico de cifras exactas y trampas del BOE</p>
              </div>
            </div>
            <div class="flex items-center gap-2">
              <button onclick="window.app.toggleTranscriptCollapse()" class="px-3.5 py-1.5 rounded-xl text-xs font-bold bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700 transition-all flex items-center gap-1.5">
                <span>${this.podcastState.transcriptCollapsed ? '👁️ Mostrar Guion' : '🙈 Plegar Guion'}</span>
              </button>
            </div>
          </div>

          ${!this.podcastState.transcriptCollapsed ? `
            <div class="prose prose-invert max-w-none text-slate-300 text-sm sm:text-base leading-relaxed bg-slate-950/60 p-6 rounded-2xl border border-slate-800/80 max-h-[500px] overflow-y-auto space-y-4">
              <div class="whitespace-pre-line">
                ${this.applyMnemonicHighlights(currentTrack.script.trim())}
              </div>
            </div>
          ` : `
            <div class="p-4 text-center text-xs text-slate-500 bg-slate-950/40 rounded-xl border border-slate-800">
              Guion de estudio plegado. Pulsa "Mostrar Guion" para seguir la locución con la vista.
            </div>
          `}
        </div>

        <!-- LISTA COMPLETA DE LAS 10 PISTAS (TRACKLIST) -->
        <div class="space-y-4">
          <div class="flex items-center justify-between">
            <h3 class="text-lg font-black text-white flex items-center gap-2">
              <span>📋</span> Programa Completo de Audio (10 Temas Oficiales)
            </h3>
            <span class="text-xs text-slate-400 font-mono">10 Temas Íntegros</span>
          </div>

          <div class="grid grid-cols-1 md:grid-cols-2 gap-3">
            ${this.podcasts.map(track => {
              const isCurrent = track.id === this.podcastState.currentTrackId;
              const isPlayingThis = isCurrent && this.podcastState.isPlaying;

              return `
                <div onclick="window.app.playTrack(${track.id})" class="cursor-pointer bg-slate-900 border ${isCurrent ? 'border-sky-500 bg-sky-950/15 ring-1 ring-sky-500/40' : 'border-slate-800 hover:border-slate-700'} rounded-2xl p-4 transition-all flex items-start justify-between gap-3 shadow-md hover:-translate-y-0.5">
                  <div class="flex items-start gap-3">
                    <div class="w-10 h-10 rounded-xl shrink-0 flex items-center justify-center font-black text-sm transition-all ${isCurrent ? 'bg-sky-500 text-slate-950 shadow-md shadow-sky-500/20' : 'bg-slate-800 text-slate-400'}">
                      ${isPlayingThis ? '⏸️' : isCurrent ? '▶️' : track.id}
                    </div>
                    <div class="space-y-1">
                      <div class="flex items-center gap-2">
                        <span class="text-[10px] font-black uppercase px-2 py-0.5 rounded ${track.topicId <= 4 ? 'bg-indigo-500/20 text-indigo-300' : 'bg-emerald-500/20 text-emerald-300'}">
                          ${track.topicId <= 4 ? 'Común' : 'Específico'}
                        </span>
                        <span class="text-xs font-mono text-slate-400">${track.duration}</span>
                      </div>
                      <h4 class="text-xs sm:text-sm font-bold text-white leading-snug">
                        ${track.title}
                      </h4>
                    </div>
                  </div>
                </div>
              `;
            }).join('')}
          </div>
        </div>
      </div>
    `;
  }

  // =========================================================================
  // MÓDULO 7: ESQUEMAS VISUALES Y MAPAS CONCEPTUALES VECTORIALES
  // =========================================================================
  selectEsquema(id) {
    this.selectedEsquemaId = id;
    this.setTab('esquemas');
  }

  renderEsquemasView() {
    const currentEsquema = this.esquemas.find(e => e.id === this.selectedEsquemaId) || this.esquemas[0];

    return `
      <div class="space-y-8 animate-fadeIn pb-16">
        <!-- HEADER DEL MÓDULO DE ESQUEMAS -->
        <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-800">
          <div>
            <div class="flex items-center gap-2">
              <span class="px-2.5 py-0.5 rounded-full text-xs font-black uppercase bg-indigo-500/10 text-indigo-400 border border-indigo-500/20">
                Fijación Visual Vectorial &bull; Memoria Fotográfica
              </span>
            </div>
            <h1 class="text-2xl sm:text-4xl font-black text-white mt-1 flex items-center gap-2">
              <span>🗺️</span> Esquemas Visuales y Mapas Conceptuales
            </h1>
            <p class="text-xs sm:text-sm text-slate-400">
              Mapas sinópticos e infografías vectoriales SVG/CSS de los puntos más preguntados en el examen de Defensa E1.
            </p>
          </div>

          <div class="flex items-center gap-2">
            <button onclick="window.print()" class="px-3.5 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700 font-bold text-xs rounded-xl flex items-center gap-1.5 transition-all shadow-sm">
              <span>🖨️</span> Imprimir Esquema
            </button>
            <button onclick="window.app.selectTopicAndOpenStudy(${currentEsquema.topicId})" class="px-3.5 py-2 bg-sky-500 hover:bg-sky-400 text-slate-950 font-black text-xs rounded-xl flex items-center gap-1.5 transition-all shadow-sm">
              <span>📖</span> Ver Tema ${currentEsquema.topicId}
            </button>
          </div>
        </div>

        <!-- SELECTOR DE ESQUEMAS -->
        <div class="grid grid-cols-2 md:grid-cols-4 gap-3">
          ${this.esquemas.map(esq => {
            const isSelected = esq.id === this.selectedEsquemaId;
            return `
              <button onclick="window.app.selectEsquema('${esq.id}')" class="p-4 rounded-2xl border text-left transition-all ${isSelected ? 'bg-sky-500/15 border-sky-500 ring-2 ring-sky-500/30' : 'bg-slate-900 border-slate-800 hover:border-slate-700'}">
                <span class="text-[10px] font-black uppercase px-2 py-0.5 rounded bg-slate-800 text-sky-400">
                  ${esq.badge}
                </span>
                <h4 class="text-xs sm:text-sm font-bold text-white mt-2 leading-tight">
                  ${esq.title}
                </h4>
              </button>
            `;
          }).join('')}
        </div>

        <!-- CONTENEDOR PRINCIPAL DEL ESQUEMA SELECCIONADO -->
        <div class="bg-slate-900 border border-slate-800 rounded-3xl p-6 sm:p-8 shadow-2xl space-y-6">
          <div class="space-y-2 border-b border-slate-800 pb-4">
            <div class="flex items-center gap-2">
              <span class="text-xs font-black uppercase px-2.5 py-1 rounded-lg bg-sky-500/10 text-sky-400 border border-sky-500/20">
                ${currentEsquema.badge}
              </span>
              <span class="text-xs text-slate-400">Infografía Vectorial Oficial</span>
            </div>
            <h2 class="text-xl sm:text-3xl font-black text-white">
              ${currentEsquema.title}
            </h2>
            <p class="text-xs sm:text-sm text-slate-300">
              ${currentEsquema.subtitle}
            </p>
          </div>

          <!-- RENDERIZADO VECTORIAL DEL ESQUEMA -->
          <div class="bg-slate-950 rounded-2xl border border-slate-800/80 p-2 sm:p-4">
            ${currentEsquema.renderSvg()}
          </div>

          <!-- DESGLOSE PEDAGÓGICO Y CLAVES DE RETENCIÓN -->
          <div class="bg-slate-950/80 border border-slate-800 rounded-2xl p-5 sm:p-6 space-y-3">
            <h3 class="text-sm font-black text-amber-400 uppercase tracking-wider flex items-center gap-2">
              <span>⭐</span> Puntos Calientes de Examen en este Esquema
            </h3>
            <p class="text-xs sm:text-sm text-slate-300 leading-relaxed">
              ${this.applyMnemonicHighlights(currentEsquema.description)}
            </p>
          </div>
        </div>
      </div>
    `;
  }

  // =========================================================================
  // MÓDULO 8: DOSSIERS E IMPRESIÓN OFICIAL (@media print / PDF)
  // =========================================================================
  openPrintModal() {
    const container = document.getElementById('print-modal-container');
    if (!container) return;

    container.innerHTML = `
      <div class="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4">
        <div class="bg-slate-900 border border-slate-800 rounded-3xl p-6 sm:p-8 max-w-2xl w-full shadow-2xl space-y-6 animate-fadeIn">
          <div class="flex items-center justify-between pb-3 border-b border-slate-800">
            <div class="flex items-center gap-2.5">
              <span class="text-2xl">🖨️</span>
              <div>
                <h3 class="text-lg font-black text-white">Modo Imprimir / Dossiers Oficiales (PDF)</h3>
                <p class="text-xs text-slate-400">Documentos formateados para papel A4 sin elementos web</p>
              </div>
            </div>
            <button onclick="window.app.closePrintModal()" class="w-8 h-8 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-400 hover:text-white flex items-center justify-center font-bold">
              ✕
            </button>
          </div>

          <p class="text-xs text-slate-300">
            Selecciona el tipo de dossier que deseas imprimir o guardar en PDF con tu navegador (elige "Guardar como PDF" y tamaño A4):
          </p>

          <div class="space-y-3">
            <!-- DOSSIER 1: MANUAL COMPLETO -->
            <div onclick="window.app.printDossier('manual')" class="cursor-pointer bg-slate-950 hover:bg-slate-800/80 border border-slate-800 hover:border-sky-500/50 rounded-2xl p-4 transition-all flex items-start gap-4">
              <div class="w-10 h-10 rounded-xl bg-sky-500/10 text-sky-400 flex items-center justify-center text-xl shrink-0">
                📖
              </div>
              <div class="space-y-1">
                <div class="text-xs font-black text-white">Dossier 1: Manual Completo de Estudio (10 Temas Íntegros)</div>
                <p class="text-xs text-slate-400">
                  Todo el temario desarrollado de la convocatoria con epígrafes, tablas de medidas DIN, pesos de correspondencia, citas del BOE y saltos de página por tema.
                </p>
              </div>
            </div>

            <!-- DOSSIER 2: FICHA DE ULTRA-PRECISIÓN -->
            <div onclick="window.app.printDossier('cifras')" class="cursor-pointer bg-slate-950 hover:bg-slate-800/80 border border-slate-800 hover:border-amber-500/50 rounded-2xl p-4 transition-all flex items-start gap-4">
              <div class="w-10 h-10 rounded-xl bg-amber-500/10 text-amber-400 flex items-center justify-center text-xl shrink-0">
                ⭐
              </div>
              <div class="space-y-1">
                <div class="text-xs font-black text-white">Dossier 2: Ficha de Ultra-Precisión (50 Cifras Sagradas + Trampas)</div>
                <p class="text-xs text-slate-400">
                  Tabla de alta densidad con los 50 plazos, mayorías, temperaturas y dimensiones clave + catálogo de trampas lingüísticas para el repaso de última hora.
                </p>
              </div>
            </div>

            <!-- DOSSIER 3: CUADERNILLO OFICIAL DE EXAMEN -->
            <div onclick="window.app.printDossier('examen')" class="cursor-pointer bg-slate-950 hover:bg-slate-800/80 border border-slate-800 hover:border-emerald-500/50 rounded-2xl p-4 transition-all flex items-start gap-4">
              <div class="w-10 h-10 rounded-xl bg-emerald-500/10 text-emerald-400 flex items-center justify-center text-xl shrink-0">
                📝
              </div>
              <div class="space-y-1">
                <div class="text-xs font-black text-white">Dossier 3: Cuadernillo de Examen Oficial en Papel (60 + 6 Reserva)</div>
                <p class="text-xs text-slate-400">
                  Formato real de examen para entrenamiento con bolígrafo: Cuestionario oficial, Hoja de Respuestas en cuadrícula y Plantilla de Soluciones razonadas al dorso.
                </p>
              </div>
            </div>
          </div>

          <div class="pt-2 flex justify-end">
            <button onclick="window.app.closePrintModal()" class="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 font-bold text-xs rounded-xl">
              Cerrar
            </button>
          </div>
        </div>
      </div>
    `;
    container.classList.remove('hidden');
  }

  closePrintModal() {
    const container = document.getElementById('print-modal-container');
    if (container) {
      container.classList.add('hidden');
      container.innerHTML = '';
    }
  }

  printDossier(type) {
    let dossierHtml = '';
    if (type === 'manual') {
      dossierHtml = this.generateManualDossierHtml();
    } else if (type === 'cifras') {
      dossierHtml = this.generateCifrasDossierHtml();
    } else if (type === 'examen') {
      dossierHtml = this.generateExamDossierHtml();
    }

    const printOutput = document.getElementById('print-output');
    if (printOutput) {
      printOutput.innerHTML = dossierHtml;
      this.closePrintModal();
      window.print();
    }
  }

  generateManualDossierHtml() {
    return `
      <div class="p-8 max-w-4xl mx-auto space-y-8">
        <div class="border-b-2 border-black pb-4 text-center space-y-1">
          <div class="text-xs font-bold tracking-widest uppercase">MINISTERIO DE DEFENSA &bull; SUBSECRETARÍA DE DEFENSA</div>
          <h1 class="text-2xl font-black uppercase">MANUAL TÉCNICO OFICIAL DE ESTUDIO</h1>
          <div class="text-sm font-semibold">Grupo Profesional E1 &bull; Especialidad: Servicios Administrativos (IV CUAGE)</div>
          <div class="text-xs text-gray-600 font-mono">Conforme a Resolución 430/38310/2026 &bull; Programa Íntegro de 10 Temas</div>
        </div>

        <div class="space-y-12">
          ${this.syllabus.map(topic => `
            <div class="space-y-4 page-break">
              <div class="border-b border-gray-400 pb-2">
                <div class="text-xs font-bold uppercase text-gray-600">${topic.icon} ${topic.weight} &bull; TEMA ${topic.id}</div>
                <h2 class="text-xl font-bold text-black">${topic.title}</h2>
                <div class="text-xs font-mono text-gray-700 mt-0.5">Referencia legal: ${topic.lawRef}</div>
              </div>

              <div class="space-y-6 text-sm text-gray-900 leading-relaxed">
                ${topic.sections.map(sec => `
                  <div class="space-y-2 avoid-break">
                    <h3 class="text-base font-bold text-black border-b border-gray-300 pb-1">${sec.title}</h3>
                    <div class="text-justify">${sec.content}</div>
                    ${sec.quote ? `
                      <div class="border-l-4 border-gray-500 pl-3 italic text-xs my-2">
                        "${sec.quote}" &mdash; <strong>${sec.quoteSource}</strong>
                      </div>
                    ` : ''}
                    ${sec.alert ? `
                      <div class="border border-black p-2 rounded text-xs bg-gray-100 my-2">
                        <strong>⚠️ ${sec.alert.title}:</strong> ${sec.alert.desc}
                      </div>
                    ` : ''}
                  </div>
                `).join('')}
              </div>

              ${topic.keyFigures && topic.keyFigures.length > 0 ? `
                <div class="mt-4 pt-3 border-t border-gray-300 avoid-break">
                  <h4 class="text-xs font-bold uppercase mb-2">Cifras y Plazos Clave del Tema</h4>
                  <table class="data-table text-xs">
                    <thead>
                      <tr>
                        <th style="width: 50%;">Concepto / Trámite</th>
                        <th style="width: 50%;">Cifra o Plazo Oficial</th>
                      </tr>
                    </thead>
                    <tbody>
                      ${topic.keyFigures.map(kf => `
                        <tr>
                          <td><strong>${kf.term}</strong></td>
                          <td>${kf.value}</td>
                        </tr>
                      `).join('')}
                    </tbody>
                  </table>
                </div>
              ` : ''}

              ${topic.examTraps && topic.examTraps.length > 0 ? `
                <div class="mt-3 avoid-break">
                  <h4 class="text-xs font-bold uppercase mb-1">Trampas Recurrentes del Tribunal</h4>
                  <ul class="list-disc pl-5 text-xs space-y-1">
                    ${topic.examTraps.map(trap => `<li>${trap}</li>`).join('')}
                  </ul>
                </div>
              ` : ''}
            </div>
          `).join('')}
        </div>
      </div>
    `;
  }

  generateCifrasDossierHtml() {
    return `
      <div class="p-8 max-w-4xl mx-auto space-y-6">
        <div class="border-b-2 border-black pb-4 text-center space-y-1">
          <div class="text-xs font-bold tracking-widest uppercase">MINISTERIO DE DEFENSA &bull; GRUPO PROFESIONAL E1</div>
          <h1 class="text-2xl font-black uppercase">FICHA DE ULTRA-PRECISIÓN BOE</h1>
          <div class="text-sm font-semibold">Las 50 Cifras Sagradas y Control de Trampas del Tribunal</div>
          <div class="text-xs text-gray-600 font-mono">Plazos, Mayorías, Dimensiones DIN 476, Pesos de Correos y Condiciones Ambientales PRL</div>
        </div>

        <div class="space-y-4">
          <h2 class="text-base font-bold uppercase border-b border-black pb-1">1. Tabla Maestra de las 50 Cifras Sagradas</h2>
          <table class="data-table text-xs">
            <thead>
              <tr>
                <th style="width: 8%;">#</th>
                <th style="width: 22%;">Tema</th>
                <th style="width: 25%;">Cifra Oficial</th>
                <th style="width: 45%;">Concepto y Referencia Legal</th>
              </tr>
            </thead>
            <tbody>
              ${this.cifras.map(c => `
                <tr class="avoid-break">
                  <td class="font-bold">${c.id}</td>
                  <td>${c.tema}</td>
                  <td class="font-bold">${c.cifra}</td>
                  <td>
                    <div><strong>${c.concepto}</strong></div>
                    <div class="text-gray-600 text-[10px]">${c.detalle}</div>
                  </td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>

        <div class="page-break"></div>

        <div class="space-y-4 pt-4">
          <h2 class="text-base font-bold uppercase border-b border-black pb-1">2. Catálogo Oficial de Trampas Lingüísticas y Funcionales</h2>
          <table class="data-table text-xs">
            <thead>
              <tr>
                <th style="width: 8%;">#</th>
                <th style="width: 22%;">Tema</th>
                <th style="width: 35%;">Trampa Frecuente del Tribunal</th>
                <th style="width: 35%;">Regla Técnica / Salvedad Legal</th>
              </tr>
            </thead>
            <tbody>
              ${this.trampas.map(t => `
                <tr class="avoid-break">
                  <td class="font-bold">${t.id}</td>
                  <td>${t.tema}</td>
                  <td class="text-red-700 font-semibold">${t.trampa}</td>
                  <td class="text-green-800 font-medium">${t.solucion}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;
  }

  generateExamDossierHtml() {
    const comunQ = this.questionBank.filter(q => q.topicId <= 4);
    const espQ = this.questionBank.filter(q => q.topicId >= 5);

    const selectedComun = comunQ.slice(0, 20);
    const selectedEsp = espQ.slice(0, 40);
    const reserveComun = comunQ.slice(20, 22);
    const reserveEsp = espQ.slice(40, 44);

    const mainQuestions = [...selectedComun, ...selectedEsp];
    const reserveQuestions = [...reserveComun, ...reserveEsp];
    const allQuestions = [...mainQuestions, ...reserveQuestions];

    return `
      <div class="p-8 max-w-4xl mx-auto space-y-6">
        <!-- PORTADA E INSTRUCCIONES OFICIALES -->
        <div class="border-2 border-black p-6 rounded-lg text-center space-y-4">
          <div class="text-xs font-bold tracking-widest uppercase text-gray-700">SUBSECRETARÍA DE DEFENSA &bull; CONVOCATORIA 2026</div>
          <h1 class="text-2xl font-black uppercase tracking-tight">CUADERNILLO OFICIAL DE EXAMEN</h1>
          <div class="text-base font-bold">GRUPO PROFESIONAL E1 &bull; SERVICIOS ADMINISTRATIVOS (IV CUAGE)</div>
          <div class="text-xs font-mono text-gray-600">Resolución 430/38310/2026 (BOE 07/07/2026)</div>

          <div class="border-t border-b border-gray-400 py-3 text-left text-xs space-y-1.5 my-4">
            <div class="font-bold uppercase text-center mb-1">INSTRUCCIONES PARA EL OPOSITOR</div>
            <p>&bull; <strong>Tiempo disponible:</strong> 60 minutos ininterrumpidos.</p>
            <p>&bull; <strong>Estructura:</strong> 60 preguntas ordinarias (1 a 60) + 6 preguntas de reserva (R1 a R6).</p>
            <p>&bull; <strong>Distribución oficial:</strong> 20 preguntas Bloque Común + 40 preguntas Bloque Específico.</p>
            <p>&bull; <strong>Baremo de calificación:</strong> Cada acierto suma <strong>+1,00 punto</strong>. Cada fallo penaliza <strong>-0,33 puntos</strong> (-1/3). Las preguntas no contestadas no puntúan ni penalizan (0,00).</p>
            <p>&bull; <strong>Corte de aprobado:</strong> Mínimo <strong>30,00 puntos netos</strong> (50% de la puntuación máxima).</p>
          </div>

          <!-- HOJA OFICIAL DE RESPUESTAS EN CUADRÍCULA -->
          <div class="pt-2 avoid-break">
            <h2 class="text-sm font-black uppercase mb-3">HOJA OFICIAL DE RESPUESTAS (RELLENAR A BOLÍGRAFO)</h2>
            <div class="grid grid-cols-4 gap-2 text-[10px] font-mono border border-gray-400 p-3 rounded">
              ${allQuestions.map((q, idx) => {
                const isReserve = idx >= 60;
                const label = isReserve ? `R${idx - 59}` : `${idx + 1}`;
                return `
                  <div class="flex items-center justify-between border-b border-gray-200 py-1">
                    <span class="font-bold text-gray-700 w-6">${label}.</span>
                    <span class="text-gray-500">[A]&nbsp;[B]&nbsp;[C]&nbsp;[D]</span>
                  </div>
                `;
              }).join('')}
            </div>
          </div>
        </div>

        <div class="page-break"></div>

        <!-- CUESTIONARIO DE PREGUNTAS -->
        <div class="space-y-6">
          <div class="border-b-2 border-black pb-2 flex justify-between items-center">
            <span class="font-bold text-sm uppercase">CUESTIONARIO DE PREGUNTAS ORDINARIAS (1 A 60)</span>
            <span class="text-xs font-mono">60 Minutos &bull; -0,33</span>
          </div>

          <div class="space-y-4 text-xs">
            ${mainQuestions.map((q, idx) => `
              <div class="avoid-break border-b border-gray-200 pb-3 space-y-1.5">
                <div class="font-bold text-sm">
                  ${idx + 1}. ${this.escapeHtml(q.question)}
                </div>
                <div class="grid grid-cols-1 sm:grid-cols-2 gap-1 pl-4 pt-1">
                  ${q.options.map((opt, oIdx) => `
                    <div><strong>${['A', 'B', 'C', 'D'][oIdx]})</strong> ${this.escapeHtml(opt)}</div>
                  `).join('')}
                </div>
              </div>
            `).join('')}
          </div>

          <div class="page-break"></div>

          <!-- PREGUNTAS DE RESERVA -->
          <div class="border-b-2 border-black pb-2 flex justify-between items-center pt-4">
            <span class="font-bold text-sm uppercase">PREGUNTAS DE RESERVA (R1 A R6)</span>
            <span class="text-xs font-mono">2 Comunes + 4 Específicas</span>
          </div>

          <div class="space-y-4 text-xs">
            ${reserveQuestions.map((q, rIdx) => `
              <div class="avoid-break border-b border-gray-200 pb-3 space-y-1.5">
                <div class="font-bold text-sm">
                  R${rIdx + 1}. ${this.escapeHtml(q.question)}
                </div>
                <div class="grid grid-cols-1 sm:grid-cols-2 gap-1 pl-4 pt-1">
                  ${q.options.map((opt, oIdx) => `
                    <div><strong>${['A', 'B', 'C', 'D'][oIdx]})</strong> ${this.escapeHtml(opt)}</div>
                  `).join('')}
                </div>
              </div>
            `).join('')}
          </div>
        </div>

        <div class="page-break"></div>

        <!-- PLANTILLA Y SOLUCIONARIO RAZONADO -->
        <div class="space-y-6 pt-4">
          <div class="border-b-2 border-black pb-2 text-center">
            <h2 class="text-lg font-black uppercase">PLANTILLA OFICIAL Y SOLUCIONARIO RAZONADO</h2>
            <div class="text-xs text-gray-600">Fundamentación jurídica y referencias normativas del BOE</div>
          </div>

          <table class="data-table text-xs">
            <thead>
              <tr>
                <th style="width: 10%;">Pregunta</th>
                <th style="width: 15%;">Opción Correcta</th>
                <th style="width: 25%;">Referencia Legal</th>
                <th style="width: 50%;">Justificación Oficial</th>
              </tr>
            </thead>
            <tbody>
              ${allQuestions.map((q, idx) => {
                const label = idx >= 60 ? `R${idx - 59}` : `${idx + 1}`;
                return `
                  <tr class="avoid-break">
                    <td class="font-bold">${label}</td>
                    <td class="font-bold text-center">[${['A', 'B', 'C', 'D'][q.correct]}]</td>
                    <td>${this.escapeHtml(q.law)} ${q.article ? `&bull; ${this.escapeHtml(q.article)}` : ''}</td>
                    <td>${this.escapeHtml(q.explanation)}</td>
                  </tr>
                `;
              }).join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;
  }

  // =========================================================================
  // UTILIDADES
  // =========================================================================
  shuffleArray(array) {
    const arr = [...array];
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  }
}

// Iniciar aplicación al cargar el DOM
document.addEventListener('DOMContentLoaded', () => {
  window.app = new OpoDefensaApp();
});
