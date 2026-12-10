import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  DailyMissionsManager,
  SCHEDULE_TEMPLATES,
  STORAGE_KEY_MISSIONS,
  SUBSANACION_LIMIT
} from '../src/modules/missions_engine.js';
import { FINAL_SPRINT_14_PLAN, SPRINT_FINAL_8D_PLAN, getFinalSprintDayByDateKey } from '../src/config/final_sprint_plan.js';

// Mock simple de LocalStorage para pruebas en Node
class MockLocalStorage {
  constructor() {
    this.store = {};
  }
  getItem(key) {
    return this.store[key] !== undefined ? this.store[key] : null;
  }
  setItem(key, value) {
    this.store[key] = String(value);
  }
  removeItem(key) {
    delete this.store[key];
  }
  clear() {
    this.store = {};
  }
}

// Mock de EventTarget para window en pruebas de eventos
class MockWindow {
  constructor() {
    this.listeners = {};
  }
  addEventListener(type, cb) {
    if (!this.listeners[type]) this.listeners[type] = [];
    this.listeners[type].push(cb);
  }
  removeEventListener(type, cb) {
    if (!this.listeners[type]) return;
    this.listeners[type] = this.listeners[type].filter(fn => fn !== cb);
  }
  dispatchEvent(event) {
    const list = this.listeners[event.type] || [];
    list.forEach(fn => fn(event));
    return true;
  }
}

class MockCustomEvent {
  constructor(type, params = {}) {
    this.type = type;
    this.detail = params.detail || {};
  }
}

describe('Misiones Diarias y Motor de Persistencia (MissionsEngine)', () => {
  let mockStorage;

  beforeEach(() => {
    mockStorage = new MockLocalStorage();
    globalThis.localStorage = mockStorage;
    globalThis.window = new MockWindow();
    globalThis.CustomEvent = MockCustomEvent;
  });

  afterEach(() => {
    delete globalThis.localStorage;
    delete globalThis.window;
    delete globalThis.CustomEvent;
  });

  it('Genera la plantilla correcta según el día de la semana (Lunes = 1)', () => {
    // 2026-10-12 fue Lunes
    const monday = new Date('2026-10-12T10:00:00Z');
    const manager = new DailyMissionsManager(null, monday);
    const mission = manager.getTodayMission();

    assert.equal(mission.date, '2026-10-12');
    assert.ok(mission.titulo.includes('Lunes'));
    assert.ok(Array.isArray(mission.tareas));
    assert.ok(mission.tareas.length >= 3);
  });

  it('Inyecta la tarea administrativa de confirmación IPS Murcia antes del 19/10/2026', () => {
    const preLimit = new Date('2026-10-15T09:00:00Z');
    const manager = new DailyMissionsManager(null, preLimit);
    const mission = manager.getTodayMission();

    const adminTask = mission.tareas.find(t => t.id === 'admin_ips_murcia');
    assert.ok(adminTask, 'Debe existir la tarea prioritaria de Murcia');
    assert.equal(adminTask.tipo, 'admin');
    assert.ok(adminTask.desc.includes('MURCIA'));
  });

  it('No inyecta la tarea de Murcia si la fecha es posterior al 19/10/2026', () => {
    const postLimit = new Date('2026-10-25T09:00:00Z');
    const manager = new DailyMissionsManager(null, postLimit);
    const mission = manager.getTodayMission();

    const adminTask = mission.tareas.find(t => t.id === 'admin_ips_murcia');
    assert.equal(adminTask, undefined, 'No debe existir la tarea de Murcia tras el 19/10');
  });

  it('No inyecta la tarea de Murcia si ya se confirmó previamente en localStorage', () => {
    mockStorage.setItem('opo_ips_murcia_confirmado', 'true');
    const preLimit = new Date('2026-10-15T09:00:00Z');
    const manager = new DailyMissionsManager(null, preLimit);
    const mission = manager.getTodayMission();

    const adminTask = mission.tareas.find(t => t.id === 'admin_ips_murcia');
    assert.equal(adminTask, undefined);
  });

  it('recordProgress acumula progreso, suma XP y completa la misión con bonus al alcanzar todas las metas', () => {
    // Usamos domingo (tipo srs y backup) post-límite para tener sólo 2 tareas
    const sunday = new Date('2026-10-25T17:00:00Z');
    const manager = new DailyMissionsManager(null, sunday);
    const mission = manager.getTodayMission();

    assert.equal(mission.completada, false);
    const initialXp = manager.state.totalXp;

    // Completar tarea srs
    const srsTask = mission.tareas.find(t => t.tipo === 'srs');
    manager.recordProgress('srs', srsTask.meta);
    assert.equal(srsTask.actual, srsTask.meta);
    assert.equal(mission.completada, false);

    // Completar tarea backup
    const backupTask = mission.tareas.find(t => t.tipo === 'backup');
    manager.recordProgress('backup', backupTask.meta);
    assert.equal(backupTask.actual, backupTask.meta);

    // Ahora la misión debe estar completada y haberse sumado el bonus de +100 XP
    assert.equal(mission.completada, true);
    assert.ok(manager.state.totalXp >= initialXp + 100);
    assert.equal(manager.state.streak, 1);
  });

  it('toggleTaskManual permite marcar y desmarcar una tarea manualmente', () => {
    const monday = new Date('2026-10-26T10:00:00Z');
    const manager = new DailyMissionsManager(null, monday);
    const mission = manager.getTodayMission();
    const task = mission.tareas[0];

    assert.equal(task.actual, 0);

    // Marcar como completada
    manager.toggleTaskManual(task.id);
    assert.equal(task.actual, task.meta);

    // Desmarcar
    manager.toggleTaskManual(task.id);
    assert.equal(task.actual, 0);
  });

  it('Escucha eventos globales CustomEvent del DOM y actualiza las tareas correspondientes', () => {
    const monday = new Date('2026-10-26T10:00:00Z');
    const manager = new DailyMissionsManager(null, monday);
    const mission = manager.getTodayMission();

    const clozeTask = mission.tareas.find(t => t.tipo === 'cloze');
    const simTask = mission.tareas.find(t => t.tipo === 'simulacro');

    assert.equal(clozeTask.actual, 0);
    assert.equal(simTask.actual, 0);

    // Disparar evento de literalidad
    window.dispatchEvent(new CustomEvent('opo:cloze-completed', { detail: { count: 3 } }));
    assert.equal(clozeTask.actual, 3);

    // Disparar evento de test terminado en modo oficial
    window.dispatchEvent(new CustomEvent('opo:test-finished', { detail: { mode: 'oficial', questionsCount: 66 } }));
    assert.equal(simTask.actual, 1);
  });

  it('Gestiona racha continua entre días consecutivos', () => {
    const day1 = new Date('2026-10-25T10:00:00Z');
    const manager1 = new DailyMissionsManager(null, day1);
    manager1.updateStreak('2026-10-25');
    assert.equal(manager1.state.streak, 1);

    // Guardar estado y pasar al día 2
    mockStorage.setItem(STORAGE_KEY_MISSIONS, JSON.stringify(manager1.state));

    const day2 = new Date('2026-10-26T10:00:00Z');
    const manager2 = new DailyMissionsManager(null, day2);
    manager2.updateStreak('2026-10-26');
    assert.equal(manager2.state.streak, 2);
  });

  it('Plan Final 14 Días (05/12 -> 19/12) cubre los 15 hitos y actualiza misiones del 05/12 y 06/12', () => {
    assert.equal(FINAL_SPRINT_14_PLAN.length, 15, 'Debe cubrir del 5 al 19 de diciembre (15 días)');
    assert.equal(FINAL_SPRINT_14_PLAN[0].dateKey, '2026-12-05');
    assert.equal(FINAL_SPRINT_14_PLAN[14].dateKey, '2026-12-19');

    // Simular un estado previo con misión genérica a 0 del 05/12 (como un backup importado antes del despliegue)
    mockStorage.setItem(STORAGE_KEY_MISSIONS, JSON.stringify({
      streak: 1,
      lastCompletedDate: '2026-11-06',
      totalXp: 9000,
      notificationsEnabled: false,
      notifiedTimestamps: {},
      history: {
        '2026-12-05': {
          date: '2026-12-05',
          titulo: 'Sábado genérico',
          tareas: [{ id: 'sim_sat', tipo: 'simulacro', meta: 1, actual: 0, desc: 'Vieja' }],
          completada: false
        }
      }
    }));

    const dec5 = new Date('2026-12-05T19:00:00+01:00');
    const manager5 = new DailyMissionsManager(null, dec5);
    const mission5 = manager5.getTodayMission();

    assert.equal(mission5.isFinalSprintPlan, true, 'Debe actualizar la misión sin empezar del 05/12 al Plan Final');
    assert.ok(mission5.titulo.includes('Inédito'), 'La misión del 05/12 debe enfocarse en el Simulacro Inédito');

    // Probar disparo de evento en modo 'inedito'
    window.dispatchEvent(new CustomEvent('opo:test-finished', { detail: { mode: 'inedito', questionsCount: 66 } }));
    const simTask = mission5.tareas.find(t => t.tipo === 'simulacro');
    assert.equal(simTask.actual, 1, 'El modo inédito debe completar la tarea de simulacro');

    // Probar día 06/12 (Cirugía Tema 2) y evento 'tema:2'
    const dec6 = new Date('2026-12-06T10:00:00+01:00');
    const manager6 = new DailyMissionsManager(null, dec6);
    const mission6 = manager6.getTodayMission();
    assert.ok(mission6.titulo.includes('Tema 2'));

    window.dispatchEvent(new CustomEvent('opo:test-finished', { detail: { mode: 'tema:2', questionsCount: 34 } }));
    const t2Task = mission6.tareas.find(t => t.tipo === 'tema_test');
    assert.equal(t2Task.actual, 1, 'El modo tema:2 debe completar la tarea de Tema 2 del día 06/12');
  });

  it('Sprint Final 8D (11/12 -> 18/12) cubre los 8 días y registra progreso para fugas, temas combinados y día 1', () => {
    assert.equal(SPRINT_FINAL_8D_PLAN.length, 8);
    assert.equal(SPRINT_FINAL_8D_PLAN[0].dateKey, '2026-12-11');
    assert.equal(SPRINT_FINAL_8D_PLAN[7].dateKey, '2026-12-18');
    assert.equal(SPRINT_FINAL_8D_PLAN[0].testAction.mode, 'tema:2:30');
    assert.equal(SPRINT_FINAL_8D_PLAN[1].testAction.mode, 'temas:2,8:40');
    assert.equal(SPRINT_FINAL_8D_PLAN[2].testAction.mode, 'especifico');
    assert.equal(SPRINT_FINAL_8D_PLAN[3].testAction.mode, 'tema:3:30');
    assert.equal(SPRINT_FINAL_8D_PLAN[4].testAction.mode, 'temas:1,4:30');

    const dec11 = new Date('2026-12-11T10:00:00+01:00');
    const manager11 = new DailyMissionsManager(null, dec11);
    const mission11 = manager11.getTodayMission();
    assert.equal(mission11.isSprint8D, true);
    assert.ok(mission11.titulo.includes('Rescate T2'));

    window.dispatchEvent(new CustomEvent('opo:test-finished', { detail: { mode: 'tema:2:30', questionsCount: 30 } }));
    const t2Task11 = mission11.tareas.find(t => t.tipo === 'tema_test');
    assert.equal(t2Task11.actual, 1, 'El modo tema:2:30 debe completar el test del Día 1 del Sprint 8D');
  });
});
