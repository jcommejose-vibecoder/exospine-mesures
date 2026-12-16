// worker.js — LA TÂCHE DE FOND
// Ce script tourne « à côté » de la page (Web Worker) : pendant les secondes
// d'analyse, la page reste réactive et peut afficher la progression.
//
// Il reçoit des messages de la page (moteur.js) et lui répond :
//   page -> tâche : { type: "preparer" }                    charger le moteur
//   page -> tâche : { type: "analyser", dos, profil, ... }  lancer V8
//   tâche -> page : { type: "etape", texte }                où on en est
//   tâche -> page : { type: "pret", duree_s }               moteur chargé
//   tâche -> page : { type: "resultat", resultat }          mesures de V8
//   tâche -> page : { type: "erreur", texte }               problème

import { loadPyodide } from "../lib/pyodide/pyodide.mjs";

let pyodide = null;     // le moteur Python, une fois chargé
let pont = null;        // le module pont.py, une fois importé

function dire(type, contenu) {
  self.postMessage({ type, ...contenu });
}

// Charge Pyodide, NumPy, OpenCV et nos 3 fichiers Python, UNE SEULE FOIS :
// si une deuxième demande arrive pendant le chargement, elle attend le même chargement.
let chargement = null;
async function preparer() {
  if (!chargement) chargement = charger();
  try {
    const duree = await chargement;
    dire("pret", { duree_s: duree });
  } catch (e) {
    chargement = null;          // on pourra réessayer
    throw e;
  }
}

async function charger() {
  const debut = performance.now();

  dire("etape", { texte: "Chargement du moteur Python…" });
  pyodide = await loadPyodide({ indexURL: new URL("../lib/pyodide/", import.meta.url).href });

  dire("etape", { texte: "Chargement d'OpenCV et NumPy…" });
  await pyodide.loadPackage(["numpy", "opencv-python"]);

  dire("etape", { texte: "Chargement du moteur de mesure…" });
  for (const fichier of ["V8.py", "rapide.py", "pont.py"]) {
    const reponse = await fetch(new URL("../python/" + fichier, import.meta.url), { cache: "no-cache" });   // toujours la dernière version publiée
    if (!reponse.ok) throw new Error("Fichier introuvable : python/" + fichier);
    pyodide.FS.writeFile("/home/pyodide/" + fichier, await reponse.text());
  }
  pyodide.runPython("import sys; sys.path.insert(0, '/home/pyodide')");
  pont = pyodide.pyimport("pont");
  return (performance.now() - debut) / 1000;
}

// Lance l'analyse d'un patient
async function analyser({ dos, profil, tailleCarteCm = null, coteDos = null }) {
  await preparer();
  dire("etape", { texte: "Analyse des photos…" });
  const resultatPy = pont.analyser(new Uint8Array(dos), new Uint8Array(profil), tailleCarteCm, coteDos);
  const resultat = resultatPy.toJs({ dict_converter: Object.fromEntries });
  resultatPy.destroy();     // libère la mémoire côté Python
  // Les images (octets JPEG) sont transférées à la page sans copie
  const aTransferer = [resultat.image_dos, resultat.image_profil].filter(Boolean).map((im) => im.buffer);
  self.postMessage({ type: "resultat", resultat }, aTransferer);
}

self.onmessage = async (evenement) => {
  try {
    if (evenement.data.type === "preparer") await preparer();
    if (evenement.data.type === "analyser") await analyser(evenement.data);
  } catch (e) {
    dire("erreur", { texte: String(e && e.message ? e.message : e) });
  }
};
