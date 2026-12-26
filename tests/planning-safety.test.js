/**
 * Tests • OUT & pointages, retard enregistré, plannings semaine, import Google Sheet
 */
const { describe, it, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const TODAY = '2026-12-24'; // jeudi, semaine du 21 au 27
let ctx, tree, confirms, alerts, answer, csv, csvOk;

const parts = p => String(p || '').split('/').filter(Boolean);
const get = p => {
  let n = tree;
  for (const k of parts(p)) { if (n == null) return null; n = n[k]; }
  return n === undefined ? null : JSON.parse(JSON.stringify(n));
};
const put = (p, v) => {
  const ks = parts(p);
  let n = tree;
  for (const k of ks.slice(0, -1)) n = n[k] = (n[k] && typeof n[k] === 'object') ? n[k] : {};
  if (v === null) delete n[ks.at(-1)]; else n[ks.at(-1)] = v;
};
const ref = (p = '') => ({
  once: async () => ({ val: () => get(p) }),
  update: async o => Object.keys(o).forEach(k => put(`${p}/${k}`, o[k])),
  set: async v => put(p, v),
  remove: async () => { if (get(p) !== null) put(p, null); }
});

beforeEach(() => {
  tree = {}; confirms = []; alerts = []; answer = true; csv = ''; csvOk = true;
  ctx = {
    console: { log() {}, warn() {}, error() {} }, setTimeout: () => 0, clearTimeout() {}, Intl,
    role: 'gerant',
    document: { getElementById: id => id === 'datePicker' ? { value: TODAY } : null },
    firebase: { initializeApp() {}, auth: () => ({ currentUser: null }), database: () => ({ ref }) },
    localStorage: { getItem: () => null, setItem() {} },
    confirm: m => { confirms.push(m); return answer; },
    alert: m => alerts.push(m),
    fetch: async () => ({ ok: csvOk, status: csvOk ? 200 : 500, text: async () => csv }),
    presencesCache: {}, punchesCache: {}, rootPunchesCache: {}, motifsCache: {}, latestDataCache: {}
  };
  vm.createContext(ctx);
  for (const f of ['config', 'schedules', 'services']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'js', f + '.js'), 'utf8'), ctx);
  }
  ctx.EQUIPE = vm.runInContext('DEFAULT_EQUIPE', ctx);
  ctx.getMarocDate = () => TODAY;
});

const H = 'HATTAF_MOHAMED';
const seedLate = () => {
  tree = {
    presences: { [TODAY]: { [H]: { hP: '07:00', hA: '07:25', retard: true, retardMin: 25 } } },
    punches: { [TODAY]: { [H]: { hA: '07:25', retard: true, retardMin: 25 } } }
  };
  ctx.presencesCache = get(`presences/${TODAY}`);
  ctx.punchesCache = get(`punches/${TODAY}`);
  ctx.latestDataCache = { [H]: { hP: '07:00', hA: '07:25' } };
};

describe('OUT et heure prévue', () => {
  it('OUT efface aussi l\'arrivée dans punches et dans l\'ancien nœud racine', async () => {
    seedLate();
    tree[TODAY] = { [H]: { hA: '07:25' } };
    ctx.rootPunchesCache = get(TODAY);
    await ctx.upd(H, 'off', true);
    assert.equal(get(`presences/${TODAY}/${H}`).off, true);
    assert.equal(get(`presences/${TODAY}/${H}`).hA, undefined);
    assert.equal(get(`punches/${TODAY}/${H}`), null);
    assert.equal(get(`${TODAY}/${H}/hA`), null);
  });

  it('OUT réactivé nettoie le drapeau on=false', async () => {
    tree = { presences: { [TODAY]: { [H]: { off: true, on: false } } } };
    ctx.presencesCache = get(`presences/${TODAY}`);
    await ctx.upd(H, 'off', false);
    assert.equal(get(`presences/${TODAY}/${H}`).off, false);
    assert.equal(get(`presences/${TODAY}/${H}`).on, undefined);
  });

  it('changer hP met à jour le retard enregistré', async () => {
    seedLate();
    await ctx.upd(H, 'hP', '07:30');
    for (const n of ['presences', 'punches']) {
      assert.equal(get(`${n}/${TODAY}/${H}`).retard, false);
      assert.equal(get(`${n}/${TODAY}/${H}`).retardMin, 0);
    }
    await ctx.upd(H, 'hP', '07:15');
    assert.equal(get(`punches/${TODAY}/${H}`).retardMin, 10);
  });
});

describe('Planning semaine', () => {
  it('ne modifie rien si l\'utilisateur annule', async () => {
    answer = false;
    await ctx.applyCuisinePlanningForWeek(TODAY);
    assert.equal(confirms.length, 1);
    assert.deepEqual(tree, {});
  });

  it('cuisine : conserve arrivée, OUT manuel, maladie et jours passés', async () => {
    tree = { presences: {
      '2026-12-21': { MOUJAHID_IMANE: { hP: '07:00', hA: '07:02', off: false }, BOURAHMA_ANAS: { hP: '09:00' } },
      '2026-12-25': { MAJDOUB_JIHANE: { off: true, on: false }, IDRISSI_SAAD: { statut: 'MALADIE' }, BOURAHMA_ANAS: { hP: '09:00' } }
    } };
    await ctx.applyCuisinePlanningForWeek(TODAY);
    assert.deepEqual(get('presences/2026-12-21/MOUJAHID_IMANE'), { hP: '07:00', hA: '07:02', off: false });
    assert.equal(get('presences/2026-12-21/BOURAHMA_ANAS').hP, '09:00');
    assert.deepEqual(get('presences/2026-12-25/MAJDOUB_JIHANE'), { off: true, on: false });
    assert.deepEqual(get('presences/2026-12-25/IDRISSI_SAAD'), { statut: 'MALADIE' });
    assert.equal(get('presences/2026-12-25/BOURAHMA_ANAS').hP, '13:00');
  });

  it('ménage : conserve l\'arrivée réelle et ne pointe pas un malade', async () => {
    tree = { presences: { '2026-12-25': { SBAI_HAKIMA: { hP: '06:30', hA: '09:10', off: false }, EZHAR_FOUZIA: { statut: 'MALADIE' } } } };
    await ctx.applyMenagePlanningForWeek(TODAY);
    assert.equal(get('presences/2026-12-25/SBAI_HAKIMA').hA, '09:10');
    assert.deepEqual(get('presences/2026-12-25/EZHAR_FOUZIA'), { statut: 'MALADIE' });
    assert.equal(get('punches/2026-12-25/EZHAR_FOUZIA'), null);
    assert.equal(get('presences/2026-12-26/SBAI_HAKIMA').off, false);
  });

  it('recalcule le retard quand le planning change hP après l\'arrivée et nettoie le motif si plus en retard', async () => {
    tree = {
      presences: { [TODAY]: {
        BOUCHNAK_NAOUAL: { hP: '14:00', hA: '15:10', retard: true, retardMin: 70 },
        BOURAHMA_ANAS: { hP: '14:00', hA: '14:40', retard: true, retardMin: 40, motif: 'Bus' }
      } },
      punches: { [TODAY]: {
        BOUCHNAK_NAOUAL: { hA: '15:10', retard: true, retardMin: 70 },
        BOURAHMA_ANAS: { hA: '14:40', retard: true, retardMin: 40, motif: 'Bus' }
      } },
      broadcast: { motifs: { [TODAY]: { BOURAHMA_ANAS: 'Bus' } } }
    };
    await ctx.applyCuisinePlanningForDate(TODAY);
    assert.equal(get(`presences/${TODAY}/BOUCHNAK_NAOUAL`).retardMin, 10);
    assert.equal(get(`punches/${TODAY}/BOUCHNAK_NAOUAL`).retardMin, 10);
    // Jeudi : ANAS a hP = 15:00 -> hA 14:40 n'est plus en retard, motif nettoyé
    assert.equal(get(`presences/${TODAY}/BOURAHMA_ANAS`).retard, false);
    assert.equal(get(`presences/${TODAY}/BOURAHMA_ANAS`).retardMin, 0);
    assert.equal(get(`broadcast/motifs/${TODAY}/BOURAHMA_ANAS`), null);
    assert.equal(get(`punches/${TODAY}/BOURAHMA_ANAS/motif`), null);
  });
});

describe('Import Google Sheet', () => {
  const sheet = (matin, soir) => {
    csv = `"Date","Matin","Soir"\n"24/12/2026","${matin}","${soir}"\n`;
    for (let i = 1; i < 10; i++) csv += `"0${i}/11/2026","aziz","youssef"\n`;
  };
  const day = () => get(`presences/${TODAY}`) || {};

  it('lit les cellules contenant un retour à la ligne', async () => {
    sheet('aziz (SAL1)\nyoussef (TER1)', 'mokhtar, zakaria');
    await ctx.applyServicePlanningForDate(TODAY);
    assert.equal(day().HIDARA_YOUSSEF.hP, '06:45');
    assert.equal(day().KTAMI_EL_MOKHTAR.hP, '14:30');
    assert.equal(day().HATTAF_MOHAMED.off, true, 'absent d\'une ligne complète = repos');
  });

  it('cellule vide : personne n\'est mis en repos', async () => {
    sheet('aziz', '');
    await ctx.applyServicePlanningForDate(TODAY);
    assert.deepEqual(Object.keys(day()), ['ALAOUI_LAZIZ']);
    sheet('', '');
    tree = {};
    await ctx.applyServicePlanningForDate(TODAY);
    assert.deepEqual(day(), {});
  });

  it('nom non reconnu : demande avant de mettre les absents en repos', async () => {
    sheet('aziz (SAL1), yousef (TER1)', 'mokhtar, zakaria');
    answer = false;
    await ctx.applyServicePlanningForDate(TODAY);
    assert.match(confirms[0], /yousef/);
    assert.equal(day().HIDARA_YOUSSEF, undefined);
    assert.equal(day().ALAOUI_LAZIZ.hP, '06:45');
  });

  it('format réel (codes de poste, 10H) : aucun faux nom inconnu', async () => {
    sheet('youness (SAL1), aziz (TER2), zakaria (LOG - 10H), youssef (DEB - 10H)', 'ZAKARIA (SAL1), YOUSSEF (LOG )');
    await ctx.applyServicePlanningForDate(TODAY);
    assert.equal(confirms.length, 0);
    assert.equal(day().KAFOUNI_ZAKARIAE.hP, '10:00');
  });

  it('erreur serveur : rien n\'est écrit', async () => {
    csvOk = false;
    await ctx.applyServicePlanningForDate(TODAY);
    assert.deepEqual(tree, {});
    assert.equal(alerts.length, 1);
  });
});

describe('Normalisation équipe (BAJJOU NASSIM)', () => {
  it('garantit la présence et dateDebut=2026-07-01 dans normalizeEquipeSnapshot', () => {
    const fromEmpty = ctx.normalizeEquipeSnapshot([{ nom: 'ALAOUI', prenom: 'LAZIZ', poste: 'SERVICE' }]);
    const added = fromEmpty.find(e => e.nom === 'BAJJOU' && e.prenom === 'NASSIM');
    assert.ok(added);
    assert.equal(added.poste, 'BAR');
    assert.equal(added.dateDebut, '2026-07-01');

    const fromExisting = ctx.normalizeEquipeSnapshot([{ nom: 'BAJJOU', prenom: 'NASSIM', poste: 'BAR' }]);
    const normalized = fromExisting.find(e => e.nom === 'BAJJOU' && e.prenom === 'NASSIM');
    assert.equal(normalized.dateDebut, '2026-07-01');
  });
});
