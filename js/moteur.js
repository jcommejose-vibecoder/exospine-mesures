// moteur.js — DIALOGUE ENTRE LA PAGE ET LA TÂCHE DE FOND
// La page n'a pas besoin de connaître Python : elle appelle simplement
//   preparerMoteur(...)  et  analyserPhotos(...)
// et ce fichier s'occupe d'échanger les messages avec worker.js.

const tache = new Worker(new URL("./worker.js?v=3", import.meta.url), { type: "module" });

let suiviEtape = () => {};   // fonction appelée à chaque étape (pour afficher la progression)
let attente = null;          // la demande en cours : { reussir, echouer, attendu }

tache.onmessage = (evenement) => {
  const msg = evenement.data;
  if (msg.type === "etape") { suiviEtape(msg.texte); return; }
  if (!attente) return;
  if (msg.type === "erreur") attente.echouer(new Error(msg.texte));
  else if (msg.type === attente.attendu) attente.reussir(msg);
  else return;
  attente = null;
};

tache.onerror = (e) => {
  if (attente) { attente.echouer(new Error(e.message || "Erreur dans la tâche de fond")); attente = null; }
};

function demander(message, attendu) {
  return new Promise((reussir, echouer) => {
    attente = { reussir, echouer, attendu };
    tache.postMessage(message);
  });
}

// Charge le moteur. Renvoie la durée du chargement en secondes.
export async function preparerMoteur(surEtape = () => {}) {
  suiviEtape = surEtape;
  const reponse = await demander({ type: "preparer" }, "pret");
  return reponse.duree_s;
}

// Analyse deux photos (ArrayBuffer). Renvoie le résultat de pont.analyser().
export async function analyserPhotos(dos, profil, options = {}, surEtape = () => {}) {
  suiviEtape = surEtape;
  const reponse = await demander({ type: "analyser", dos, profil, ...options }, "resultat");
  return reponse.resultat;
}
