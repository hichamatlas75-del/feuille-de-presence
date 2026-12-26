/**
 * Grey Corner • Services (Firebase, API Google Sheets, Exportations & Sync)
 */

firebase.initializeApp(firebaseConfig);
const auth = firebase.auth();
const database = firebase.database();

const __exportTimers = new Map();

function uiExportMsg(text, ok = true) {
  if (typeof document === "undefined") return;
  const el = document.getElementById("exportMsg");
  if (!el) return;
  el.textContent = text;
  el.classList.remove("hidden");
  el.style.color = ok ? "#64748b" : "#b91c1c";
  clearTimeout(uiExportMsg._t);
  uiExportMsg._t = setTimeout(() => el.classList.add("hidden"), ok ? 1800 : 7000);
}

function buildQuery(params) {
  return Object.keys(params)
    .filter(k => params[k] !== undefined && params[k] !== null)
    .map(k => `${encodeURIComponent(k)}=${encodeURIComponent(String(params[k]))}`)
    .join("&");
}

async function exportToSheet(action, payload) {
  const idToken = (typeof getAuthToken === "function") ? await getAuthToken() : "";
  const params = {
    action,
    secret: (typeof EXPORT_SECRET !== "undefined" ? EXPORT_SECRET : "greycorner2026"),
    timestamp: Date.now(),
    ...payload
  };
  if (idToken) params.idToken = idToken;

  const url = `${EXPORT_URL}?${buildQuery(params)}`;
  uiExportMsg("Export Google Sheet…", true);

  try {
    if (typeof fetch === "function") {
      await fetch(url, { method: "GET", mode: "no-cors", cache: "no-cache" });
      uiExportMsg("Export Google Sheet ✅", true);
      return true;
    } else {
      const img = new Image();
      img.onload = () => uiExportMsg("Export Google Sheet ✅", true);
      img.onerror = () => uiExportMsg("Export Google Sheet ✅", true);
      img.src = url;
      return true;
    }
  } catch (e) {
    console.error("EXPORT FAIL:", e);
    uiExportMsg("Export Google Sheet ❌", false);
    return false;
  }
}

function schedulePresenceExport(empKey, name, selectedDate, data) {
  const key = `${selectedDate}__${empKey}`;
  clearTimeout(__exportTimers.get(key));
  __exportTimers.set(key, setTimeout(async () => {
    const safeHP = normalizeHHMM(data.hP);
    const safeHA = normalizeHHMM(data.hA);

    console.log("EXPORT PRESENCE ->", {
      date: selectedDate,
      empKey,
      name,
      hP: safeHP,
      hA: safeHA,
      off: data.off,
      retard: data.retard,
      retardMin: data.retardMin
    });

    exportToSheet("presence", {
      date: selectedDate,
      empKey,
      name,
      hP: safeHP,
      hA: safeHA,
      off: (typeof data.off === "boolean" ? data.off : ""),
      retard: (typeof data.retard === "boolean" ? data.retard : ""),
      retardMin: (typeof data.retardMin === "number" ? data.retardMin : "")
    });
  }, 350));
}

// ─── PERMISSIONS RÔLES ───
function isGerant() { return typeof role !== "undefined" && role === "gerant"; }
function isEquipe() { return typeof role !== "undefined" && role === "equipe"; }

function canEquipeEditToday(selectedDate) {
  return isEquipe() && selectedDate === getMarocDate();
}

function canEditOFF(selectedDate) {
  return isGerant() || canEquipeEditToday(selectedDate);
}

function canEditHP(id, selectedDate) {
  return isGerant() || canEquipeEditToday(selectedDate);
}

function canEditHA(id, selectedDate) {
  if (isGerant()) return true;
  if (isMenageStaff(id)) return true;
  if (selectedDate !== getMarocDate()) return false;
  return haExceptionsToday.includes(id);
}

// ─── NORMALISATION SNAPSHOT ÉQUIPE ───
function normalizeEquipeSnapshot(val) {
  if (!val) return [];
  const arr = Array.isArray(val)
    ? val.filter(Boolean)
    : Object.keys(val).sort((a, b) => Number(a) - Number(b)).map(k => val[k]).filter(Boolean);

  const cleaned = arr
    .map(x => ({
      nom: normalizeLabelPart(x?.nom),
      prenom: normalizeLabelPart(x?.prenom),
      poste: normalizeLabelPart(x?.poste),
      dateDebut: normalizeDateISO(x?.dateDebut || x?.dateAjout || x?.startDate || x?.createdAt || ""),
      dateSortie: normalizeDateISO(x?.dateSortie || x?.dateFin || x?.endDate || "")
    }))
    .filter(x => x.nom && x.prenom && x.poste);

  const seen = new Set();
  const out = [];
  for (const e of cleaned) {
    const normNom = normalizeKeyPart(e.nom);
    const normPrenom = normalizeKeyPart(e.prenom);
    const isRemovedStaff =
      ((normNom.includes("ELGORRAMY") || normNom.includes("GOURRAMY")) && normPrenom.includes("ANISSA")) ||
      normNom.includes("AZHARY") || normPrenom.includes("NAJIA") ||
      ((e.poste === "MENAGE" || e.poste === "MÉNAGE") &&
        (normNom.includes("ABOUARSA") || normNom.includes("EDDRISSIA") ||
         (normNom.includes("ZAHRA") && normPrenom.includes("FATIM")) || (normNom.includes("FATIM") && normPrenom.includes("ZAHRA"))));

    // Exclusion des collaborateurs définitivement purgés (Anissa El Gorramy, Najia El Azhary)
    if (isRemovedStaff) {
      continue;
    }

    const id = `${normNom}_${normPrenom}`;
    if (seen.has(id)) continue;
    seen.add(id);
    out.push(e);
  }

  // Garantir la présence de Souad El Gourramy (réintégrée le 11/11/2026) en secours si snapshot partiel
  const hasSouad = out.some(e => {
    const n = normalizeKeyPart(e.nom);
    const p = normalizeKeyPart(e.prenom);
    return (n.includes("GOURRAMY") || n.includes("GORRAMY")) && p.includes("SOUAD");
  });
  if (!hasSouad) {
    out.push({
      nom: "EL GOURRAMY",
      prenom: "SOUAD",
      poste: "MENAGE",
      dateDebut: "2026-11-11"
    });
  }

  // Garantir la présence et la dateDebut (01/07/2026) de Bajjou Nassim (BAR)
  const bajjou = out.find(e => {
    const n = normalizeKeyPart(e.nom);
    const p = normalizeKeyPart(e.prenom);
    return n.includes("BAJJOU") && p.includes("NASSIM");
  });
  if (bajjou) {
    if (!bajjou.dateDebut) bajjou.dateDebut = "2026-07-01";
  } else {
    out.push({
      nom: "BAJJOU",
      prenom: "NASSIM",
      poste: "BAR",
      dateDebut: "2026-07-01"
    });
  }

  return out;
}

function mergeEmpMaps(a, b) {
  const out = JSON.parse(JSON.stringify(a || {}));
  Object.keys(b || {}).forEach(empId => {
    out[empId] = { ...(out[empId] || {}), ...(b[empId] || {}) };
  });
  return out;
}

function extractMotif(val) {
  if (!val) return "";
  if (typeof val === "string") return val.trim();
  if (typeof val === "object") {
    return String(val.motif || val.reason || val.texte || val.explication || val.msg || "").trim();
  }
  return "";
}

function findEmpRecord(map, emp) {
  if (!map || typeof map !== "object") return null;
  const id = (typeof empId === "function") ? empId(emp) : "";
  if (id && map[id] !== undefined) return map[id];

  const nom = String(emp?.nom || "").trim().toUpperCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  const prenom = String(emp?.prenom || "").trim().toUpperCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  const k1 = `${nom}_${prenom}`.replace(/\s+/g, "_");
  if (map[k1] !== undefined) return map[k1];
  const k2 = `${prenom}_${nom}`.replace(/\s+/g, "_");
  if (map[k2] !== undefined) return map[k2];
  const k3 = `${nom} ${prenom}`.replace(/\s+/g, "_");
  if (map[k3] !== undefined) return map[k3];

  const keys = Object.keys(map);
  for (const k of keys) {
    const normK = String(k).toUpperCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^A-Z0-9]/g, "");
    const normNom = nom.replace(/[^A-Z0-9]/g, "");
    const normPrenom = prenom.replace(/[^A-Z0-9]/g, "");
    if (normNom && normPrenom && normK.includes(normNom) && normK.includes(normPrenom)) {
      return map[k];
    }
  }
  return null;
}

// Toutes les clés d'une table correspondant à l'employé (clé exacte + variantes d'écriture)
function findEmpKeys(map, emp, id) {
  if (!map || typeof map !== "object") return [];
  return Object.keys(map).filter(k => k === id || (emp && findEmpRecord({ [k]: true }, emp)));
}

// Efface l'arrivée (hA) hors de presences/ : punches/ et ancien nœud racine/date.
// Sans cela, l'arrivée réapparaît dans la fusion alors que la personne est déclarée OUT.
function clearEmployeePunch(id, emp, date) {
  const jobs = [];
  const punchKeys = new Set([id, ...findEmpKeys(typeof punchesCache !== "undefined" ? punchesCache : null, emp, id)]);
  punchKeys.forEach(k => jobs.push(database.ref('punches/' + date + '/' + k).remove()));
  findEmpKeys(typeof rootPunchesCache !== "undefined" ? rootPunchesCache : null, emp, id).forEach(k => {
    jobs.push(database.ref(date + '/' + k).update({ hA: null, retard: null, retardMin: null }).catch(() => {}));
  });
  return Promise.all(jobs);
}

async function fetchRole(uid) {
  const snap = await database.ref("users/" + uid).once("value");
  return snap.val() || null;
}

// ─── SUPPRESSION DU MOTIF DE RETARD DANS FIREBASE & CACHES ───
async function removeEmployeeMotif(id, date) {
  if (!id || !date) return;
  const emp = (typeof EQUIPE !== "undefined" ? EQUIPE : []).find(x => empId(x) === id);

  const matchingKeys = new Set([id]);
  if (emp) {
    const nom = String(emp.nom || "").trim().toUpperCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    const prenom = String(emp.prenom || "").trim().toUpperCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    if (nom && prenom) {
      matchingKeys.add(`${nom}_${prenom}`.replace(/\s+/g, "_"));
      matchingKeys.add(`${prenom}_${nom}`.replace(/\s+/g, "_"));
      matchingKeys.add(`${nom} ${prenom}`.replace(/\s+/g, "_"));
    }
  }

  // Clés présentes dans motifsCache ou punchesCache correspondant à l'employé
  if (typeof motifsCache === "object" && motifsCache) {
    Object.keys(motifsCache).forEach(k => {
      if (emp && findEmpRecord({ [k]: true }, emp)) matchingKeys.add(k);
    });
  }
  if (typeof punchesCache === "object" && punchesCache) {
    Object.keys(punchesCache).forEach(k => {
      if (emp && findEmpRecord({ [k]: true }, emp)) matchingKeys.add(k);
    });
  }
  if (typeof rootPunchesCache === "object" && rootPunchesCache) {
    Object.keys(rootPunchesCache).forEach(k => {
      if (emp && findEmpRecord({ [k]: true }, emp)) matchingKeys.add(k);
    });
  }

  const delPromises = [];
  matchingKeys.forEach(k => {
    // 1. broadcast/motifs/${date}/${k}
    delPromises.push(database.ref('broadcast/motifs/' + date + '/' + k).remove().catch(() => {}));
    // 2. punches/${date}/${k}/motif
    delPromises.push(database.ref('punches/' + date + '/' + k + '/motif').remove().catch(() => {}));
    // 3. presences/${date}/${k}/motif (au cas où)
    delPromises.push(database.ref('presences/' + date + '/' + k + '/motif').remove().catch(() => {}));

    // Caches locaux
    if (typeof motifsCache === "object" && motifsCache) delete motifsCache[k];
    if (typeof punchesCache === "object" && punchesCache && punchesCache[k]) punchesCache[k].motif = "";
    if (typeof rootPunchesCache === "object" && rootPunchesCache && rootPunchesCache[k]) rootPunchesCache[k].motif = "";
    if (typeof presencesCache === "object" && presencesCache && presencesCache[k]) delete presencesCache[k].motif;
    if (typeof latestDataCache === "object" && latestDataCache && latestDataCache[k]) latestDataCache[k].motif = "";
  });

  if (typeof latestDataCache === "object" && latestDataCache && latestDataCache[id]) {
    latestDataCache[id].motif = "";
  }

  try {
    await Promise.allSettled(delPromises);
  } catch (e) {
    console.warn("Erreur suppression motif:", e);
  }
}

// ─── MUTATIONS DE PRÉSENCE & POINTAGES (UPD) ───
async function upd(id, f, v) {
  const date = (typeof document !== "undefined" && document.getElementById('datePicker')?.value) || (typeof currentDate !== "undefined" ? currentDate : (typeof getMarocDate === "function" ? getMarocDate() : ""));
  const empList = (typeof EQUIPE !== "undefined" && EQUIPE.length) ? EQUIPE : (typeof DEFAULT_EQUIPE !== "undefined" ? DEFAULT_EQUIPE : []);
  const emp = empList.find(x => empId(x) === id);
  if (emp && !isEmployeeStartedOnDate(emp, date)) {
    const start = getEmployeeStartDate(emp);
    uiExportMsg(`⚠️ Collaborateur ajouté le ${start} (non actif le ${date})`, false);
    return;
  }
  const curEmp = (typeof latestDataCache === "object" && latestDataCache[id]) || (typeof presencesCache === "object" && presencesCache[id]) || {};
  if (typeof isExplicitMaladie === "function" && isExplicitMaladie(curEmp) && f === "off") {
    uiExportMsg("⚠️ Statut Arrêt Maladie verrouillé (M)", false);
    return;
  }
  const name = emp ? empName(emp) : "";

  if (f === "off") {
    if (!canEditOFF(date)) return;
    const val = !!v;
    const ref = database.ref('presences/' + date + '/' + id);

    const payload = { off: val };
    if (val === true) {
      payload.hA = null;
      payload.retard = null;
      payload.retardMin = null;
      payload.on = false;
    } else {
      payload.on = null;
    }

    try {
      // Présence et pointage sont écrits ensemble : le gérant ne doit pas garder un hA sur un OUT
      const writes = [ref.update(payload)];
      if (val === true) {
        const punchCleared = clearEmployeePunch(id, emp, date);
        // L'équipe n'a pas forcément le droit d'écrire dans punches/ : l'OUT reste valable
        writes.push(isGerant() ? punchCleared : punchCleared.catch(() => {}));
      }
      await Promise.all(writes);
      if (val === true) await removeEmployeeMotif(id, date);

      const cur = latestDataCache[id] || {};
      schedulePresenceExport(id, name, date, {
        hP: cur.hP || "",
        hA: val ? "" : (cur.hA || ""),
        off: val,
        retard: val ? false : (cur.retard ?? false),
        retardMin: val ? 0 : (cur.retardMin ?? 0)
      });
      if (typeof rebuildMerged === "function") rebuildMerged();
      if (typeof render === "function") render();
    } catch (e) {
      console.warn("Write blocked:", id, f, e);
      uiExportMsg("⚠️ Écriture refusée par Firebase", false);
    }
    return;
  }

  if (f === "hP") {
    if (!canEditHP(id, date)) return;

    const hp = normalizeHHMM(v);
    if (hp) {
      if (typeof saveHPHistory === "function") saveHPHistory(id, hp);
    }
    const ref = database.ref('presences/' + date + '/' + id);

    try {
      const cur = latestDataCache[id] || {};
      const hA = normalizeHHMM(cur.hA || "");
      const lm = lateMinutes(hp, hA, id, date);
      const isLate = (lm !== null && lm > 0);

      // Le retard enregistré doit suivre la nouvelle heure prévue, dans presences/ et punches/
      const late = hA ? { retard: isLate, retardMin: lm || 0 } : {};
      const writes = [ref.update({ hP: hp || null, ...late })];
      if (hA && isGerant() && typeof punchesCache === "object" && punchesCache) {
        findEmpKeys(punchesCache, emp, id).forEach(k => {
          if (punchesCache[k] && punchesCache[k].hA) {
            writes.push(database.ref('punches/' + date + '/' + k).update(late));
          }
        });
      }
      await Promise.all(writes);

      // Si l'employé n'est plus en retard après modification de hP (hA <= hP), suppression du motif
      if (!isLate || !hA) {
        await removeEmployeeMotif(id, date);
      }

      schedulePresenceExport(id, name, date, {
        hP: hp || "",
        hA: hA || "",
        off: (typeof cur.off === "boolean" ? cur.off : ""),
        retard: (hA ? !!isLate : ""),
        retardMin: (hA ? (lm || 0) : "")
      });
      if (typeof rebuildMerged === "function") rebuildMerged();
      if (typeof render === "function") render();
    } catch (e) {
      console.warn("Write blocked:", id, f, e);
      uiExportMsg("⚠️ Écriture refusée par Firebase", false);
    }
    return;
  }

  if (f === "hA") {
    const selectedDate = date;
    const hA = normalizeHHMM(v);
    const hP = normalizeHHMM((presencesCache[id]?.hP) || (latestDataCache[id]?.hP) || "");
    const lm = lateMinutes(hP, hA, id, selectedDate);
    const isLate = (lm !== null && lm > 0);
    const now = Date.now();

    try {
      if (isGerant()) {
        const refPunch = database.ref('punches/' + selectedDate + '/' + id);
        const existingMotif = extractMotif(latestDataCache[id]?.motif) || extractMotif(punchesCache[id]?.motif);
        const payloadPunch = {
          empKey: id,
          hA: hA || null,
          retard: !!(hA && isLate),
          retardMin: hA ? (lm || 0) : 0,
          timestamp: now
        };
        if (isLate && existingMotif) {
          payloadPunch.motif = existingMotif;
        }
        const punchWrite = hA ? refPunch.set(payloadPunch) : refPunch.remove();

        const refPres = database.ref('presences/' + selectedDate + '/' + id);
        const payloadPres = hA ? {
          hA: hA,
          off: false,
          retard: !!isLate,
          retardMin: (lm || 0),
          timestamp: now,
          lastEditAt: now,
          lastEditByAdmin: true
        } : {
          hA: null,
          retard: null,
          retardMin: null,
          timestamp: null,
          lastEditAt: now,
          lastEditByAdmin: true
        };
        await Promise.all([punchWrite, refPres.update(payloadPres)]);

        // Si l'employé n'est pas en retard (ex: hA modifié à l'heure hP ou plus tôt, ou hA effacé),
        // suppression immédiate du motif de retard dans Firebase et les caches locaux
        if (!isLate || !hA) {
          await removeEmployeeMotif(id, selectedDate);
        }

        schedulePresenceExport(id, name, selectedDate, {
          hP: hP || "",
          hA: hA || "",
          off: (hA ? false : (typeof (latestDataCache[id]?.off) === "boolean" ? latestDataCache[id].off : "")),
          retard: (hA ? !!isLate : ""),
          retardMin: (hA ? (lm || 0) : "")
        });
        if (typeof rebuildMerged === "function") rebuildMerged();
        if (typeof render === "function") render();
        return;
      }

      if (!canEditHA(id, selectedDate)) {
        console.warn("Equipe cannot edit hA:", id);
        return;
      }

      const refPres = database.ref('presences/' + selectedDate + '/' + id);
      const payload = hA ? {
        hA: hA,
        off: false,
        retard: !!isLate,
        retardMin: (lm || 0),
        timestamp: now,
        lastEditAt: now,
        lastEditByAdmin: false
      } : {
        hA: null,
        retard: null,
        retardMin: null,
        timestamp: null,
        lastEditAt: now,
        lastEditByAdmin: false
      };
      await refPres.update(payload);

      if (!isLate || !hA) {
        await removeEmployeeMotif(id, selectedDate);
      }

      schedulePresenceExport(id, name, selectedDate, {
        hP: hP || "",
        hA: hA || "",
        off: (typeof (latestDataCache[id]?.off) === "boolean" ? latestDataCache[id]?.off : ""),
        retard: (hA ? !!isLate : ""),
        retardMin: (hA ? (lm || 0) : "")
      });
      if (typeof rebuildMerged === "function") rebuildMerged();
      if (typeof render === "function") render();

    } catch (e) {
      console.warn("hA write blocked:", id, e);
      uiExportMsg("⚠️ Écriture hA refusée par Firebase", false);
    }
    return;
  }

  try {
    await database.ref('presences/' + date + '/' + id).update({ [f]: v });
    if (typeof rebuildMerged === "function") rebuildMerged();
    if (typeof render === "function") render();
  } catch (e) {
    console.warn("Write blocked:", id, f, e);
    uiExportMsg("⚠️ Écriture refusée par Firebase", false);
  }
}

// ─── ACTIONS PLANNING BATCH & UNITAIRES ───
async function markAllPendingAsOff(dateISO) {
  const selectedDate = dateISO || document.getElementById('datePicker')?.value || getMarocDate();
  if (!canEditOFF(selectedDate)) {
    alert("Action réservée au Gérant ou pour la date d'aujourd'hui.");
    return;
  }

  const pendingEmps = getActiveEquipeForDate(selectedDate, EQUIPE).filter(emp => {
    const id = empId(emp);
    const d = latestDataCache[id] || {};
    const sched = resolveEmployeeSchedule(emp, selectedDate, d);
    return !sched.handled;
  });

  if (!pendingEmps.length) return;

  const namesPreview = pendingEmps.map(e => `${e.nom} ${e.prenom}`).join(", ");
  const ok = confirm(
    `Déclarer les ${pendingEmps.length} collaborateur(s) en attente comme Absent / Repos (OUT) pour le ${selectedDate} ?\n\nCollaborateurs concernés :\n${namesPreview}`
  );
  if (!ok) return;

  const updates = {};
  for (const emp of pendingEmps) {
    const id = empId(emp);
    updates[`presences/${selectedDate}/${id}/off`] = true;
    updates[`presences/${selectedDate}/${id}/hA`] = null;
    updates[`presences/${selectedDate}/${id}/retard`] = null;
    updates[`presences/${selectedDate}/${id}/retardMin`] = null;
    updates[`presences/${selectedDate}/${id}/on`] = false;
  }

  try {
    await database.ref().update(updates);
    for (const emp of pendingEmps) {
      const id = empId(emp);
      const cur = latestDataCache[id] || {};
      schedulePresenceExport(id, empName(emp), selectedDate, {
        hP: cur.hP || "",
        hA: "",
        off: true,
        retard: false,
        retardMin: 0
      });
    }
    if (typeof rebuildMerged === "function") rebuildMerged();
    if (typeof render === "function") render();
    uiExportMsg(`${pendingEmps.length} collaborateur(s) déclaré(s) OUT ✅`, true);
  } catch (e) {
    console.error("Erreur lors du passage groupé en OUT:", e);
    uiExportMsg("Erreur lors de la déclaration OUT ❌", false);
  }
}

// ─── APPLICATION SÉCURISÉE DES PLANNINGS (jour & semaine) ───
function getWeekDates(dateISO) {
  const [yy, mm, dd] = dateISO.split('-').map(Number);
  const cur = new Date(Date.UTC(yy, mm - 1, dd));
  const dow = cur.getUTCDay();
  cur.setUTCDate(cur.getUTCDate() + (dow === 0 ? -6 : 1 - dow));
  return Array.from({ length: 7 }, (_, i) => {
    const d = new Date(cur);
    d.setUTCDate(cur.getUTCDate() + i);
    return d.toISOString().slice(0, 10);
  });
}

/**
 * Décide, pour un collaborateur et une date, ce que le planning a le droit d'écrire.
 * Toujours conservés : arrêt maladie, arrivée réelle, OUT saisi à la main (on === false),
 * et, en mode semaine, tout ce qui est déjà saisi sur un jour passé.
 * Retour : { status: "apply" | "same" | "kept", reason, updates, replaced }
 */
function planOneEntry({ iso, emp, plan, pres, punch, today, isWeek, isMenage, gerant, now }) {
  const id = empId(emp);
  const p = pres || {};
  const pu = punch || {};
  const base = `presences/${iso}/${id}`;
  const curHP = normalizeHHMM(p.hP || pu.hP || "");
  const curHA = normalizeHHMM(pu.hA || p.hA || "");
  const isOut = p.off === true;
  const planHP = plan.off ? "" : normalizeHHMM(plan.hP);
  const kept = reason => ({ status: "kept", reason, updates: {}, replaced: false });
  const same = { status: "same", reason: "", updates: {}, replaced: false };

  if (isExplicitMaladie({ ...p, ...pu }) || isExplicitMaladie(p)) return kept("arrêt maladie");
  if (!plan.off && !planHP) return same;

  // Ménage : une arrivée égale à l'heure prévue vient du pointage automatique, pas d'une saisie
  const realArrival = !!curHA && !(isMenage && curHA === curHP);
  const isPast = isWeek && iso < today;

  if (plan.off) {
    if (isOut && !curHA) return same;
    if (realArrival) return kept("arrivée déjà saisie");
    if (isPast && (curHP || curHA)) return kept("jour passé déjà rempli");
    const updates = { [`${base}/off`]: true, [`${base}/hP`]: null };
    if (p.on === false) updates[`${base}/on`] = null;
    if (isMenage) {
      ["hA", "retard", "retardMin", "timestamp"].forEach(f => { updates[`${base}/${f}`] = null; });
      updates[`${base}/lastEditAt`] = now;
      updates[`${base}/lastEditByAdmin`] = gerant;
      if (gerant) updates[`punches/${iso}/${id}`] = null;
    }
    return { status: "apply", reason: "", updates, replaced: !!curHP };
  }

  if (isOut) {
    if (p.on === false) return kept("OUT saisi à la main");
    if (isPast) return kept("jour passé déjà rempli");
  }

  if (isMenage) {
    if (curHA === planHP && !isOut) return same;
    if (realArrival) return kept("arrivée déjà saisie");
    if (isPast && curHA) return kept("jour passé déjà rempli");
    const updates = {
      [`${base}/off`]: false,
      [`${base}/hA`]: planHP,
      [`${base}/hP`]: planHP,
      [`${base}/retard`]: false,
      [`${base}/retardMin`]: 0,
      [`${base}/timestamp`]: now,
      [`${base}/lastEditAt`]: now,
      [`${base}/lastEditByAdmin`]: gerant
    };
    if (gerant) {
      updates[`punches/${iso}/${id}`] = { empKey: id, hA: planHP, retard: false, retardMin: 0, timestamp: now };
    }
    return { status: "apply", reason: "", updates, replaced: isOut || !!curHA };
  }

  if (curHP === planHP && !isOut) return same;
  if (isPast && curHP) return kept("jour passé déjà rempli");
  const updates = { [`${base}/hP`]: planHP, [`${base}/off`]: false };
  let clearMotif = false;
  if (curHA) {
    const lm = lateMinutes(planHP, curHA, id, iso) || 0;
    updates[`${base}/retard`] = lm > 0;
    updates[`${base}/retardMin`] = lm;
    if (lm === 0) clearMotif = true;
    if (gerant && pu.hA && pu.__key) {
      updates[`punches/${iso}/${pu.__key}/retard`] = lm > 0;
      updates[`punches/${iso}/${pu.__key}/retardMin`] = lm;
    }
  }
  return { status: "apply", reason: "", updates, replaced: isOut || !!curHP, clearMotif };
}

/**
 * Lit l'existant, calcule les changements, demande confirmation, puis écrit en une fois.
 * entries : [{ iso, emp, plan: { off, hP } }]
 * Retour : liste des entrées écrites, ou null si annulé.
 */
async function applyPlanEntries({ label, entries, isWeek, isMenage = false, notes = [] }) {
  const gerant = isGerant();
  const today = getMarocDate();
  const now = Date.now();
  const dates = [...new Set(entries.map(e => e.iso))];
  const current = {};

  // Si la lecture échoue, on n'écrit rien : impossible de savoir ce qui serait écrasé
  await Promise.all(dates.map(async iso => {
    const [pres, punches, root] = await Promise.all([
      database.ref('presences/' + iso).once('value').then(s => s.val() || {}),
      gerant ? database.ref('punches/' + iso).once('value').then(s => s.val() || {}) : {},
      gerant ? database.ref(iso).once('value').then(s => s.val() || {}).catch(() => ({})) : {}
    ]);
    current[iso] = { pres, punches, root };
  }));

  const updates = {};
  const applied = [];
  const kept = [];
  const motifsToClear = [];
  let replaced = 0;

  entries.forEach(({ iso, emp, plan }) => {
    const id = empId(emp);
    const { pres, punches, root } = current[iso];
    const punchKey = findEmpKeys(punches, emp, id)[0];
    const punch = { ...(punches[punchKey] || {}), ...(findEmpRecord(root, emp) || {}) };
    if (punchKey && punches[punchKey].hA) punch.__key = punchKey;
    const res = planOneEntry({
      iso, emp, plan, punch, today, isWeek, isMenage, gerant, now,
      pres: findEmpRecord(pres, emp) || {}
    });
    if (res.status === "kept") kept.push(`${iso.slice(8)}/${iso.slice(5, 7)} ${empName(emp)} : ${res.reason}`);
    if (res.status !== "apply") return;
    Object.assign(updates, res.updates);
    applied.push({ iso, emp, plan });
    if (res.clearMotif) motifsToClear.push({ id, iso });
    if (res.replaced) replaced++;
  });

  const suffix = notes.length ? ` — ${notes.join(" — ")}` : "";
  if (!applied.length) {
    uiExportMsg(`Planning ${label} : rien à modifier${kept.length ? ` (${kept.length} saisie(s) conservée(s))` : ""}${suffix}`, !notes.length);
    return [];
  }

  if (isWeek || replaced > 0) {
    const shown = kept.slice(0, 12);
    if (kept.length > shown.length) shown.push(`… et ${kept.length - shown.length} autre(s)`);
    const ok = confirm(
      `Planning ${label}${isWeek ? ` — semaine du ${dates[0]} au ${dates[dates.length - 1]}` : ` — ${dates[0]}`}\n\n` +
      `${applied.length} modification(s), dont ${replaced} qui remplace(nt) une valeur existante.` +
      (kept.length ? `\n\nConservé sans changement :\n${shown.join("\n")}` : "") +
      (notes.length ? `\n\n⚠️ ${notes.join("\n⚠️ ")}` : "") +
      `\n\nAppliquer ?`
    );
    if (!ok) {
      uiExportMsg("Annulé : rien n'a été modifié", true);
      return null;
    }
  }

  await database.ref().update(updates);
  if (motifsToClear.length) {
    await Promise.all(motifsToClear.map(({ id, iso }) => removeEmployeeMotif(id, iso)));
  }
  if (typeof rebuildMerged === "function") rebuildMerged();
  if (typeof render === "function") render();
  uiExportMsg(
    `Planning ${label} appliqué (${applied.length} modification(s)${kept.length ? `, ${kept.length} saisie(s) conservée(s)` : ""})${suffix} ${notes.length ? "⚠️" : "✅"}`,
    !notes.length
  );
  return applied;
}

function buildPlanEntries(members, dates, getPlan) {
  const entries = [];
  dates.forEach(iso => members.forEach(emp => {
    if (!isEmployeeStartedOnDate(emp, iso)) return;
    const plan = getPlan(emp, iso);
    if (plan) entries.push({ iso, emp, plan: { off: !!plan.off, hP: plan.hP } });
  }));
  return entries;
}

function getCaissePlan(emp, iso) {
  const id = empId(emp);
  return isSoumiaStaff(id) ? getSoumiaPlanning(iso) : getCaisseAlternance(id, iso);
}

async function applySingleCuisinePlan(id, date) {
  const plan = getCuisinePlanningInfo(id, date);
  if (!plan) return;
  if (plan.off) {
    await upd(id, 'off', true);
  } else {
    await upd(id, 'off', false);
    await upd(id, 'hP', plan.hP);
  }
}

async function applyCuisinePlanningForDate(dateISO) {
  if (!canEditHP("", dateISO)) {
    alert("Action réservée au Gérant ou pour la date d'aujourd'hui.");
    return;
  }
  const members = getActiveEquipeForDate(dateISO, EQUIPE).filter(e => e.poste === "CUISINE");
  if (!members.length) {
    alert("Aucun membre actif trouvé pour cette date (Cuisine).");
    return;
  }
  try {
    await applyPlanEntries({ label: "Cuisine", isWeek: false, entries: buildPlanEntries(members, [dateISO], (emp, iso) => getCuisinePlanningInfo(empId(emp), iso)) });
  } catch (e) {
    console.error("Erreur application planning Cuisine:", e);
    uiExportMsg("Erreur lors de l'application du planning ❌", false);
  }
}

async function applyCuisinePlanningForWeek(dateISO) {
  if (!isGerant()) {
    alert("L'application pour toute la semaine est réservée au Gérant.");
    return;
  }
  const members = EQUIPE.filter(e => e.poste === "CUISINE");
  if (!members.length) {
    alert("Aucun membre trouvé (Cuisine).");
    return;
  }
  try {
    await applyPlanEntries({ label: "Cuisine", isWeek: true, entries: buildPlanEntries(members, getWeekDates(dateISO), (emp, iso) => getCuisinePlanningInfo(empId(emp), iso)) });
  } catch (e) {
    console.error("Erreur semaine Cuisine:", e);
    uiExportMsg("Erreur application semaine ❌", false);
  }
}

async function applySingleCaissePlan(id, date) {
  if (isSoumiaStaff(id)) {
    const plan = getSoumiaPlanning(date);
    if (!plan) return;
    if (plan.off) {
      await upd(id, 'off', true);
      await upd(id, 'hP', '');
    } else {
      await upd(id, 'off', false);
      await upd(id, 'hP', plan.hP);
    }
  } else {
    const plan = getCaisseAlternance(id, date);
    if (!plan) return;
    if (plan.off) {
      await upd(id, 'off', true);
      await upd(id, 'hP', '');
    } else {
      await upd(id, 'off', false);
      await upd(id, 'hP', plan.hP);
    }
  }
}

async function applyCaissePlanningForDate(dateISO) {
  if (!canEditHP("", dateISO)) {
    alert("Action réservée au Gérant ou pour la date d'aujourd'hui.");
    return;
  }
  const members = getActiveEquipeForDate(dateISO, EQUIPE).filter(e => e.poste === "CAISSE");
  if (!members.length) {
    alert("Aucun membre actif trouvé pour cette date (Caisse).");
    return;
  }
  try {
    await applyPlanEntries({ label: "Caisse", isWeek: false, entries: buildPlanEntries(members, [dateISO], getCaissePlan) });
  } catch (e) {
    console.error("Erreur application planning Caisse:", e);
    uiExportMsg("Erreur lors de l'application du planning ❌", false);
  }
}

async function applyCaissePlanningForWeek(dateISO) {
  if (!isGerant()) {
    alert("L'application pour toute la semaine est réservée au Gérant.");
    return;
  }
  const members = EQUIPE.filter(e => e.poste === "CAISSE");
  if (!members.length) {
    alert("Aucun membre trouvé (Caisse).");
    return;
  }
  try {
    await applyPlanEntries({ label: "Caisse", isWeek: true, entries: buildPlanEntries(members, getWeekDates(dateISO), getCaissePlan) });
  } catch (e) {
    console.error("Erreur semaine Caisse:", e);
    uiExportMsg("Erreur application semaine ❌", false);
  }
}

// ─── ACTIONS PLANNING MÉNAGE (S1 / S2 PERMANENT) ───
async function applySingleMenagePlan(id, dateISO) {
  const emp = (typeof EQUIPE !== "undefined" ? EQUIPE : []).find(x => empId(x) === id);
  const plan = getMenagePlanningInfo(emp || id, dateISO);
  if (!plan) return;
  if (plan.off) {
    await upd(id, 'off', true);
  } else {
    await upd(id, 'off', false);
    await upd(id, 'hA', plan.hA);
  }
}

async function autoSyncMenagePlanningIfEmpty(dateISO) {
  if (!isGerant()) return;
  if (!dateISO) dateISO = (typeof getMarocDate === "function" ? getMarocDate() : new Date().toISOString().slice(0, 10));

  const allEquipe = (typeof EQUIPE !== "undefined" && EQUIPE.length) ? EQUIPE : DEFAULT_EQUIPE;
  if (!allEquipe.length) return;

  try {
    const [presSnap, punchSnap] = await Promise.all([
      database.ref('presences/' + dateISO).once('value'),
      database.ref('punches/' + dateISO).once('value')
    ]);
    const currentPres = presSnap.val() || {};
    const currentPunch = punchSnap.val() || {};

    let needsUpdate = false;
    const updates = {};
    const now = Date.now();

    // 1. Nettoyage automatique de toute présence enregistrée avant la date d'ajout (dateDebut) d'un collaborateur
    allEquipe.forEach(emp => {
      if (!isEmployeeStartedOnDate(emp, dateISO)) {
        const id = empId(emp);
        if (currentPres[id] !== undefined) {
          updates[`presences/${dateISO}/${id}`] = null;
          needsUpdate = true;
        }
        if (currentPunch[id] !== undefined) {
          updates[`punches/${dateISO}/${id}`] = null;
          needsUpdate = true;
        }
      }
    });

    // 2. Pointage auto ménage uniquement pour les collaborateurs déjà actifs à cette date
    const menageMembers = getActiveEquipeForDate(dateISO, allEquipe).filter(e => isMenageStaff(e) || isMenageStaff(empId(e)));
    menageMembers.forEach(emp => {
      if (!isEmployeeStartedOnDate(emp, dateISO)) return;
      const id = empId(emp);
      const p = currentPres[id];
      const pu = currentPunch[id];

      // Si aucun pointage ni statut n'existe dans Firebase pour cette date
      if (!p && !pu) {
        const plan = getMenagePlanningInfo(emp, dateISO);
        if (!plan) return;
        needsUpdate = true;
        if (plan.off) {
          updates[`presences/${dateISO}/${id}/off`] = true;
        } else {
          updates[`presences/${dateISO}/${id}/off`] = false;
          updates[`presences/${dateISO}/${id}/hA`] = plan.hA;
          updates[`presences/${dateISO}/${id}/hP`] = plan.hA;
          updates[`presences/${dateISO}/${id}/retard`] = false;
          updates[`presences/${dateISO}/${id}/retardMin`] = 0;
          updates[`presences/${dateISO}/${id}/timestamp`] = now;
          updates[`presences/${dateISO}/${id}/lastEditAt`] = now;
          updates[`presences/${dateISO}/${id}/lastEditByAdmin`] = true;
          updates[`punches/${dateISO}/${id}`] = {
            empKey: id,
            hA: plan.hA,
            retard: false,
            retardMin: 0,
            timestamp: now
          };
        }
      }
    });

    if (needsUpdate && Object.keys(updates).length > 0) {
      await database.ref().update(updates);
      console.log("Synchronisation présence / dateDebut appliquée pour", dateISO);
    }
  } catch (e) {
    console.warn("Auto-sync ménage discret:", e);
  }
}

async function applyMenagePlanningForDate(dateISO) {
  if (!isGerant() && dateISO !== getMarocDate()) {
    alert("Action réservée au Gérant ou pour la date d'aujourd'hui.");
    return;
  }
  const members = getActiveEquipeForDate(dateISO, EQUIPE).filter(e => isMenageStaff(e) || isMenageStaff(empId(e)));
  if (!members.length) {
    alert("Aucun membre actif trouvé pour cette date (Ménage).");
    return;
  }
  try {
    const applied = await applyPlanEntries({ label: "Ménage", isWeek: false, isMenage: true, entries: buildPlanEntries(members, [dateISO], getMenagePlanningInfo) });
    (applied || []).forEach(({ emp, plan }) => {
      schedulePresenceExport(empId(emp), empName(emp), dateISO, {
        hP: plan.off ? "" : plan.hP,
        hA: plan.off ? "" : plan.hP,
        off: plan.off,
        retard: false,
        retardMin: 0
      });
    });
  } catch (e) {
    console.error("Erreur application planning Ménage:", e);
    uiExportMsg("Erreur lors de l'application du planning ❌", false);
  }
}

async function applyMenagePlanningForWeek(dateISO) {
  if (!isGerant()) {
    alert("L'application pour toute la semaine est réservée au Gérant.");
    return;
  }
  const members = EQUIPE.filter(e => isMenageStaff(e) || isMenageStaff(empId(e)));
  if (!members.length) {
    alert("Aucun membre trouvé (Ménage).");
    return;
  }
  try {
    await applyPlanEntries({ label: "Ménage", isWeek: true, isMenage: true, entries: buildPlanEntries(members, getWeekDates(dateISO), getMenagePlanningInfo) });
  } catch (e) {
    console.error("Erreur semaine Ménage:", e);
    uiExportMsg("Erreur application semaine ❌", false);
  }
}

// Découpe un CSV en enregistrements sans couper les cellules contenant un retour à la ligne
function splitCsvRecords(text) {
  const out = [];
  let cur = "";
  let inQ = false;
  for (const ch of String(text || "").replace(/\r\n?/g, "\n")) {
    if (ch === '"') inQ = !inQ;
    if (ch === "\n" && !inQ) { out.push(cur); cur = ""; continue; }
    cur += ch;
  }
  out.push(cur);
  return out.map(r => r.trim()).filter(Boolean);
}

async function fetchSheetCsvRows(sheetUrl) {
  let url = sheetUrl;
  if (!url.includes("headers=")) {
    url += (url.includes("?") ? "&" : "?") + "headers=1";
  }
  const resp = await fetch(url, { cache: "no-store" });
  if (!resp.ok) throw new Error("Google Sheet : réponse " + resp.status);
  const text = await resp.text();
  if (/^\s*</.test(text)) throw new Error("Google Sheet inaccessible (page de connexion reçue)");
  let rows = splitCsvRecords(text);

  // Sécurité anti-agrégation GViz : si <= 8 lignes retournées, bascule sur export CSV direct
  if (rows.length <= 8 && sheetUrl.includes("/gviz/tq")) {
    try {
      const gidMatch = sheetUrl.match(/gid=([^&]+)/);
      const exportUrl = sheetUrl.replace(/\/gviz\/tq.*$/, "/export?format=csv") +
        (gidMatch ? "&gid=" + gidMatch[1] : "");
      const expResp = await fetch(exportUrl, { cache: "no-store" });
      if (expResp.ok) {
        const expText = await expResp.text();
        const expRows = /^\s*</.test(expText) ? [] : splitCsvRecords(expText);
        if (expRows.length > rows.length) rows = expRows;
      }
    } catch (e) {
      console.warn("Repli export CSV ignoré:", e);
    }
  }
  return rows;
}

function findSheetRowForDate(rows, iso) {
  const [yy, mm, dd] = iso.split('-').map(Number);
  for (let i = 1; i < rows.length; i++) {
    const c = parseSheetCsvLine(rows[i]);
    if (!c[0] || c[0].toUpperCase().includes("DATE")) continue;
    const d = parseSheetDateLabel(c[0]);
    if (!d || d.getMonth() !== mm - 1 || d.getDate() !== dd) continue;
    if (!/\b\d{4}\b/.test(c[0]) || d.getFullYear() === yy) return c;
  }
  return null;
}

function describeSheetRange(rows) {
  const dates = rows.slice(1).map(r => parseSheetCsvLine(r)[0])
    .filter(l => l && !l.toUpperCase().includes("DATE"))
    .map(parseSheetDateLabel).filter(Boolean);
  if (!dates.length) return "";
  const fmtD = d => `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}`;
  return `\n\nDates présentes dans le Google Sheet : du ${fmtD(dates[0])} au ${fmtD(dates[dates.length - 1])}.`;
}

// Noms écrits dans une cellule qui ne correspondent à aucun collaborateur connu
function findUnknownSheetNames(cell, equipe) {
  return [...new Set(String(cell || "")
    .replace(/\([^)]*\)?/g, " ")
    .split(/[,;\/\n+&]|\s+et\s+/i)
    .map(t => t.replace(/\b\d{1,2}\s*[hH:]\s*\d{0,2}\b/g, " ").replace(/^[\s\-–—.]+|[\s\-–—.]+$/g, ""))
    .filter(t => /[a-zà-ÿ]{3}/i.test(t) && t.split(/\s+/).length <= 3)
    .filter(t => !/^(repos|off|out|conge|congé|ferme|fermé)$/i.test(t))
    .filter(t => !equipe.some(emp => isStaffInSheetShift(t, emp))))];
}

/**
 * Traduit une ligne du Sheet en plannings.
 * Personne n'est mis en repos si la ligne est incomplète ; les absents d'une ligne contenant
 * un nom non reconnu sont renvoyés dans `doubtful` pour que l'utilisateur tranche.
 */
function readSheetDay(row, members, iso, equipe) {
  const matin = row[1] || "";
  const soir = row[2] || "";
  const found = [];
  const absent = [];
  members.filter(emp => isEmployeeStartedOnDate(emp, iso)).forEach(emp => {
    const inMatin = isStaffInSheetShift(matin, emp);
    const inSoir = isStaffInSheetShift(soir, emp);
    if (!inMatin && !inSoir) {
      absent.push({ iso, emp, plan: { off: true, hP: "" } });
      return;
    }
    const custom = extractCustomHourFromSheetString(matin, emp) || extractCustomHourFromSheetString(soir, emp);
    found.push({ iso, emp, plan: { off: false, hP: custom || (inMatin ? getShiftHMatin(iso) : SHIFT_H_SOIR) } });
  });
  const unknown = [...new Set([...findUnknownSheetNames(matin, equipe), ...findUnknownSheetNames(soir, equipe)])];
  return { found, absent, unknown, incomplete: !matin.trim() || !soir.trim() || !found.length };
}

async function applySheetPlanning(poste, sheetUrl, dateISO, isWeek) {
  const members = EQUIPE.filter(e => e.poste === poste);
  if (!members.length) {
    alert(`Aucun membre trouvé pour le poste ${poste}.`);
    return;
  }
  uiExportMsg(`Lecture Sheet ${poste}${isWeek ? " (Semaine)" : ""}…`, true);

  let rows;
  try {
    rows = await fetchSheetCsvRows(sheetUrl);
  } catch (e) {
    console.error(`Erreur lecture Sheet ${poste}:`, e);
    alert(`Impossible de lire le Google Sheet ${poste}. Rien n'a été modifié.`);
    uiExportMsg(`Erreur Sheet ${poste} ❌`, false);
    return;
  }

  try {
    const short = iso => `${iso.slice(8)}/${iso.slice(5, 7)}`;
    const dates = isWeek ? getWeekDates(dateISO) : [dateISO];
    const missing = [];
    const incomplete = [];
    const unknown = new Set();
    const doubtful = [];
    const entries = [];

    dates.forEach(iso => {
      const row = findSheetRowForDate(rows, iso);
      if (!row) { missing.push(iso); return; }
      const day = readSheetDay(row, members, iso, EQUIPE);
      entries.push(...day.found);
      if (day.incomplete) { incomplete.push(iso); return; }
      if (day.unknown.length && day.absent.length) {
        day.unknown.forEach(n => unknown.add(n));
        doubtful.push(...day.absent);
      } else {
        entries.push(...day.absent);
      }
    });

    if (missing.length === dates.length) {
      const what = isWeek ? `Aucune date de la semaine (${dates[0]} au ${dates[6]})` : `Date ${dateISO}`;
      alert(`${what} introuvable dans le Google Sheet ${poste}.${describeSheetRange(rows)}\n\nRien n'a été modifié.`);
      uiExportMsg("Date absente du Sheet ⚠️", false);
      return;
    }

    const notes = [];
    if (missing.length) notes.push(`Dates absentes du Sheet : ${missing.map(short).join(", ")}`);
    if (incomplete.length) notes.push(`Matin ou soir vide le ${incomplete.map(short).join(", ")} : personne mis en repos ces jours-là`);
    if (doubtful.length) {
      const who = [...new Set(doubtful.map(d => `${short(d.iso)} ${empName(d.emp)}`))];
      const ok = confirm(
        `Nom(s) non reconnu(s) dans le Sheet ${poste} : ${[...unknown].join(", ")}\n\n` +
        `Ces collaborateurs n'ont pas été trouvés dans le planning :\n${who.slice(0, 15).join("\n")}${who.length > 15 ? `\n… et ${who.length - 15} autre(s)` : ""}\n\n` +
        `OK = les mettre en Repos (OUT)\nAnnuler = ne pas les modifier`
      );
      if (ok) entries.push(...doubtful);
      else notes.push(`Nom(s) à vérifier : ${[...unknown].join(", ")}`);
    }

    await applyPlanEntries({ label: poste, entries, isWeek, notes });
  } catch (e) {
    console.error(`Erreur application planning ${poste}:`, e);
    uiExportMsg(`Erreur application planning ${poste} ❌`, false);
  }
}

async function applySheetPlanningForPoste(poste, sheetUrl, dateISO) {
  if (!dateISO) dateISO = getMarocDate();
  if (!canEditHP("", dateISO)) {
    alert("Action réservée au Gérant ou pour la date d'aujourd'hui.");
    return;
  }
  return applySheetPlanning(poste, sheetUrl, dateISO, false);
}

async function applySheetPlanningForPosteWeek(poste, sheetUrl, dateISO) {
  if (!dateISO) dateISO = getMarocDate();
  if (!isGerant()) {
    alert("L'application pour toute la semaine est réservée au Gérant.");
    return;
  }
  return applySheetPlanning(poste, sheetUrl, dateISO, true);
}

async function applyBarPlanningForDate(dateISO) {
  return applySheetPlanningForPoste("BAR", BAR_SHEET_URL, dateISO);
}

async function applyBarPlanningForWeek(dateISO) {
  return applySheetPlanningForPosteWeek("BAR", BAR_SHEET_URL, dateISO);
}

async function applyServicePlanningForDate(dateISO) {
  return applySheetPlanningForPoste("SERVICE", SERVICE_SHEET_URL, dateISO);
}

async function applyServicePlanningForWeek(dateISO) {
  return applySheetPlanningForPosteWeek("SERVICE", SERVICE_SHEET_URL, dateISO);
}
