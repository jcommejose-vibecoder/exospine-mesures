// app.js — LE COMPORTEMENT DE LA PAGE
//
// Deux espaces, choisis à l'accueil :
//   PATIENT       preparation → patient → dos → profil → analyse → controle → envoi
//                 Le patient voit seulement si ses photos sont exploitables, puis télécharge
//                 un fichier dossier (.exospine) à envoyer au professionnel.
//   PROFESSIONNEL ouvrir → dossier
//                 Le professionnel ouvre ce fichier : mesures, photos annotées, alertes,
//                 téléchargement du CSV et des photos, nouvelle analyse avec d'autres réglages.
//
// Parties : 0. outils · 1. navigation · 2. moteur · 3. affichages communs
//           4. patient (identité, photos, analyse, contrôle, envoi, démonstration)
//           5. professionnel (ouverture du dossier, affichage, téléchargements, relance)

import { preparerMoteur, analyserPhotos } from "./moteur.js?v=6";
import { preparerPhoto } from "./photos.js?v=6";
import { construireConsignes } from "./consignes.js?v=6";
import { nettoyer, telechargerCsv } from "./export-csv.js?v=6";
import { creerZip, lireZip, telecharger } from "./dossier.js?v=6";

// ===========================================================================
// 0. Outils
// ===========================================================================
const el = (id) => document.getElementById(id);
const fr = (x, decimales = 1) => x.toLocaleString("fr-FR", { minimumFractionDigits: decimales, maximumFractionDigits: decimales });
const sur = (texte) => String(texte).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const deux = (n) => String(n).padStart(2, "0");
const dateIso = (d = new Date()) => `${d.getFullYear()}-${deux(d.getMonth() + 1)}-${deux(d.getDate())}`;
const nomBase = (nom, prenom, date) => `${nettoyer(nom)}_${nettoyer(prenom)}_${date}`;

// ===========================================================================
// 1. Navigation entre écrans
// ===========================================================================
const PARCOURS_PATIENT = ["preparation", "patient", "dos", "profil", "analyse", "controle", "envoi"];
// Écran précédent pour le bouton « Retour » (l'analyse en cours n'a pas de retour)
const PRECEDENT = { preparation: "accueil", patient: "preparation", dos: "patient", profil: "dos",
                    controle: "profil", envoi: "controle", ouvrir: "accueil", dossier: "ouvrir" };
let ecranActuel = "accueil";

function aller(nom) {
  for (const section of document.querySelectorAll(".ecran")) section.hidden = section.dataset.ecran !== nom;
  ecranActuel = nom;
  const rang = PARCOURS_PATIENT.indexOf(nom);
  el("avancement").hidden = nom === "accueil";
  el("avancement-texte").textContent = rang >= 0 ? `Étape ${rang + 1} sur ${PARCOURS_PATIENT.length}` : "Espace professionnel";
  el("barre").parentElement.hidden = rang < 0;
  el("barre").style.width = `${((rang + 1) / PARCOURS_PATIENT.length) * 100}%`;
  el("retour").hidden = !PRECEDENT[nom];
  if (rang >= 0) chargerMoteur();        // le moteur se charge pendant que le patient se prépare
  window.scrollTo({ top: 0 });
}

// Tous les boutons qui portent data-aller="écran" mènent à cet écran
document.addEventListener("click", (e) => {
  const bouton = e.target.closest("[data-aller]");
  if (bouton && !bouton.disabled) aller(bouton.dataset.aller);
});
el("retour").addEventListener("click", () => { if (PRECEDENT[ecranActuel]) aller(PRECEDENT[ecranActuel]); });

// ===========================================================================
// 2. Moteur de mesure (chargé une seule fois, à la première demande)
// ===========================================================================
let moteurPret = null;
function chargerMoteur(surEtape = () => {}) {
  if (!moteurPret) {
    moteurPret = preparerMoteur(surEtape);
    moteurPret.catch(() => { moteurPret = null; });   // on réessaiera à la prochaine demande
  }
  return moteurPret;
}

async function analyser(octetsDos, octetsProfil, reglages, surEtape) {
  surEtape("Chargement du moteur de mesure…");
  await chargerMoteur(surEtape);
  // On envoie une COPIE des octets : l'original reste disponible pour une nouvelle analyse
  const r = await analyserPhotos(octetsDos.slice(0), octetsProfil.slice(0), reglages, surEtape);
  if (r.erreur) throw new Error(r.erreur);
  return r;
}

const lireNombre = (id) => {
  const x = parseFloat(String(el(id).value).replace(",", "."));
  return Number.isFinite(x) && x > 0 ? x : null;
};

// ===========================================================================
// 3. Affichages communs aux deux espaces
// ===========================================================================
const PASTILLE = { jaune: "#ffe600", bleu: "#005aff", violet: "#d200ff", rose: "#f01450", cyan: "#00d7e6" };
const pastille = (c) => `<span class="pastille" style="background:${PASTILLE[c]}"></span>`;

// Contrôle du plan de pose (gommettes en trop, voir pont.py)
function afficherControle(zone, lignes, conforme, detail) {
  if (!lignes || !lignes.length) { zone.innerHTML = ""; return; }
  if (conforme) {
    if (!detail) { zone.innerHTML = ""; return; }
    const resume = lignes.map((l) => l.etat === "manquante"
      ? `<span class="controle-manque">${pastille(l.couleur)}${l.trouvees} ${l.couleur} (${l.attendues} attendues)</span>`
      : `${pastille(l.couleur)}${l.trouvees} ${l.couleur}`).join(" · ");
    zone.innerHTML = `<p class="controle-ok">✔ Aucune gommette en trop : ${resume}</p>`;
    return;
  }
  const rangees = lignes.map((l) => `
    <tr class="${l.etat === "ok" ? "" : "ecart"}">
      <td>${pastille(l.couleur)}${l.couleur}</td><td>${l.photo}</td>
      <td>${l.trouvees}</td><td>${l.attendues}</td><td>${l.role}</td>
      <td>${l.etat === "en trop" ? "⚠ en trop" : l.etat === "manquante" ? "manquante" : "ok"}</td>
    </tr>`).join("");
  zone.innerHTML = `
    <div class="controle-ko" role="alert">
      <p class="controle-titre">⚠ Les gommettes ne correspondent pas au kit</p>
      <p>Il y a <strong>des gommettes en trop</strong> : l'une a pu être prise pour une autre,
         <strong>les mesures peuvent être fausses, même sans autre alerte.</strong></p>
      <p>À faire : une seule gommette par repère, aucun autre autocollant ni objet de ces couleurs
         sur le corps ou le fond, puis reprendre les photos.</p>
      <div class="tableau-defile"><table>
        <thead><tr><th>Couleur</th><th>Photo</th><th>Trouvées</th><th>Attendues</th><th>Gommettes du kit</th><th></th></tr></thead>
        <tbody>${rangees}</tbody>
      </table></div>
    </div>`;
}

// Consignes (une fiche par problème, la plus grave en premier)
const ICONE = { bloquant: "⛔", verifier: "⚠", info: "ℹ" };
const NIVEAU = { bloquant: "Photo à reprendre", verifier: "À vérifier", info: "Information" };
function afficherConsignes(zone, alertes, { avecInfos, texteOk }) {
  let fiches = construireConsignes(alertes);
  const aTraiter = fiches.filter((f) => f.niveau !== "info");
  if (!avecInfos) fiches = aTraiter;
  if (!aTraiter.length) fiches.unshift({ niveau: "ok", titre: "Rien à corriger", texte: texteOk, mesures: [], photo: "" });
  zone.innerHTML = fiches.map((f) => `
    <div class="consigne ${f.niveau}">
      <p class="consigne-titre">${f.niveau === "ok" ? "✔" : ICONE[f.niveau]} ${sur(f.titre)}</p>
      ${f.niveau === "ok" ? "" : `<p class="consigne-meta">${NIVEAU[f.niveau]}${f.photo ? " · photo de " + f.photo : ""}${f.mesures.length ? " · mesures concernées : " + f.mesures.join(", ") : ""}</p>`}
      <p>${sur(f.texte)}</p>
    </div>`).join("");
  return {
    bloquants: aTraiter.filter((f) => f.niveau === "bloquant").length,
    aVerifier: aTraiter.filter((f) => f.niveau === "verifier").length,
  };
}

// Images annotées (octets JPEG) -> <img> + lien pour agrandir
let adressesImages = [];
function afficherImage(octets, idImage, idLien) {
  const image = el(idImage), lien = el(idLien);
  if (!octets) { image.removeAttribute("src"); lien.removeAttribute("href"); return; }
  const adresse = URL.createObjectURL(new Blob([octets], { type: "image/jpeg" }));
  adressesImages.push(adresse);
  image.src = adresse;
  lien.href = adresse;
}
function oublierImages() {
  adressesImages.forEach((a) => URL.revokeObjectURL(a));
  adressesImages = [];
}

// ===========================================================================
// 4. ESPACE PATIENT
// ===========================================================================
const photos = { dos: null, profil: null };   // { octets, apercu, nom, format, largeur, hauteur }
let dernier = null;                            // { r, reglages, bloquants, aVerifier } de la dernière analyse

// ---- Identité ----
function identiteValide() {
  return nettoyer(el("nom").value) !== "" && nettoyer(el("prenom").value) !== "";
}
function majPatient() {
  el("valider-patient").disabled = !identiteValide();
  majEnvoi();
}
el("nom").addEventListener("input", majPatient);
el("prenom").addEventListener("input", majPatient);

// ---- Photos ----
async function choisirPhoto(cote, fichier) {
  const info = el("info-" + cote);
  info.textContent = "Lecture…";
  try {
    const photo = await preparerPhoto(fichier);
    if (photos[cote]) URL.revokeObjectURL(photos[cote].apercu);
    photos[cote] = photo;
    el("apercu-" + cote).src = photo.apercu;
    el("apercu-" + cote).hidden = false;
    el("depot-" + cote).classList.add("rempli");
    info.innerHTML = `${sur(photo.nom)}<br>${photo.largeur} × ${photo.hauteur} px`;
  } catch (e) {
    photos[cote] = null;
    el("apercu-" + cote).hidden = true;
    el("depot-" + cote).classList.remove("rempli");
    info.textContent = "❌ " + e.message;
  }
  dernier = null;                               // une photo a changé : il faudra réanalyser
  majEnvoi();
  el("valider-dos").disabled = !photos.dos;
  el("valider-profil").disabled = !(photos.dos && photos.profil);
}

function brancherDepot(zone, champ, surFichier) {
  champ.addEventListener("change", () => { if (champ.files[0]) surFichier(champ.files[0]); champ.value = ""; });
  zone.addEventListener("dragover", (e) => { e.preventDefault(); zone.classList.add("survol"); });
  zone.addEventListener("dragleave", () => zone.classList.remove("survol"));
  zone.addEventListener("drop", (e) => {
    e.preventDefault();
    zone.classList.remove("survol");
    if (e.dataTransfer.files[0]) surFichier(e.dataTransfer.files[0]);
  });
}
for (const cote of ["dos", "profil"]) brancherDepot(el("depot-" + cote), el("fichier-" + cote), (f) => choisirPhoto(cote, f));

// ---- Analyse ----
async function lancerAnalysePatient() {
  if (!(photos.dos && photos.profil)) return;
  aller("analyse");
  const afficherEtape = (texte) => { el("etat-analyse").textContent = texte; };
  try {
    const reglages = { tailleCarteCm: lireNombre("taille-carte"), coteDos: null };
    const r = await analyser(photos.dos.octets, photos.profil.octets, reglages, afficherEtape);
    afficherControlePatient(r, reglages);
    aller("controle");
    console.log("RESULTAT_ESSAI", JSON.stringify({ ...r, definitions: undefined, csv: undefined, image_dos: r.image_dos?.length, image_profil: r.image_profil?.length }));
  } catch (e) {
    el("etat-analyse").innerHTML = `❌ Problème : ${sur(e.message)}<br><br><button class="bouton secondaire" data-aller="profil" type="button">Revenir aux photos</button>`;
    console.error("ERREUR_ESSAI", e);
  }
}
el("valider-profil").addEventListener("click", lancerAnalysePatient);

// ---- Contrôle : les photos sont-elles exploitables ? (sans les mesures) ----
function afficherControlePatient(r, reglages) {
  afficherControle(el("r-controle"), r.controle_gommettes, r.plan_conforme, false);
  const points = afficherConsignes(el("r-consignes"), r.alertes,
    { avecInfos: false, texteOk: "Les photos sont exploitables. Vous pouvez continuer." });
  oublierImages();
  afficherImage(r.image_dos, "img-dos", "lien-dos");
  afficherImage(r.image_profil, "img-profil", "lien-profil");

  let bilan = "✔ Photos exploitables.";
  if (points.aVerifier) bilan = `⚠ ${points.aVerifier} point(s) à vérifier ci-dessous.`;
  if (points.bloquants) bilan = "⛔ Une photo est à reprendre (voir ci-dessous).";
  if (!r.plan_conforme) bilan = "⚠ Les gommettes ne correspondent pas au kit : reprendre les photos.";
  el("etat").textContent = bilan;

  dernier = { r, reglages, bloquants: points.bloquants, aVerifier: points.aVerifier };
  majEnvoi();
}

// ---- Envoi : fichier dossier pour le professionnel ----
function nomDossier() {
  return `dossier_${nomBase(el("nom").value, el("prenom").value, dateIso())}.exospine`;
}
function majEnvoi() {
  el("nom-fichier").textContent = !dernier
    ? "Aucune analyse : prendre d'abord les deux photos."
    : identiteValide() ? nomDossier() : "Indiquer le nom et le prénom (étape 2) pour nommer le fichier.";
  el("telecharger").disabled = !dernier || !identiteValide();
}

el("telecharger").addEventListener("click", () => {
  if (!dernier || !identiteValide()) return;
  let avertissement = "";
  if (!dernier.r.plan_conforme) avertissement = "Les gommettes ne correspondent pas au kit : les mesures peuvent être fausses.";
  else if (dernier.bloquants) avertissement = "Une photo est à reprendre : les mesures ne seront pas fiables.";
  if (avertissement && !window.confirm(avertissement + "\n\nEnvoyer le fichier quand même ?")) return;
  const { image_dos, image_profil, ...resultat } = dernier.r;
  const info = {
    format: "exospine-dossier", version: 1,
    nom: el("nom").value.trim(), prenom: el("prenom").value.trim(),
    date: dateIso(), reglages: dernier.reglages, resultat,
  };
  telecharger(creerZip({
    "dossier.json": JSON.stringify(info, null, 1),
    "mesures.csv": dernier.r.csv,
    "photo_dos.png": photos.dos.octets,
    "photo_profil.png": photos.profil.octets,
    "dos_annote.jpg": image_dos,
    "profil_annote.jpg": image_profil,
  }), nomDossier());
});

// ---- Recommencer : efface tout ce qui concerne la personne précédente ----
el("nouveau").addEventListener("click", () => {
  el("nom").value = "";
  el("prenom").value = "";
  for (const cote of ["dos", "profil"]) {
    if (photos[cote]) URL.revokeObjectURL(photos[cote].apercu);
    photos[cote] = null;
    el("apercu-" + cote).removeAttribute("src");
    el("apercu-" + cote).hidden = true;
    el("depot-" + cote).classList.remove("rempli");
    el("info-" + cote).textContent = "PNG uniquement";
  }
  oublierImages();
  for (const id of ["img-dos", "img-profil"]) el(id).removeAttribute("src");
  for (const id of ["lien-dos", "lien-profil"]) el(id).removeAttribute("href");
  for (const id of ["r-controle", "r-consignes", "etat"]) el(id).innerHTML = "";
  dernier = null;
  el("valider-dos").disabled = true;
  el("valider-profil").disabled = true;
  majPatient();
  aller("patient");
});

// ---- Démonstration : photos d'exemple ----
el("demo").addEventListener("click", async () => {
  const lire = async (chemin, nom) => new File([await (await fetch(chemin)).blob()], nom, { type: "image/png" });
  el("nom").value = "Exemple";
  el("prenom").value = "Demo";
  majPatient();
  await choisirPhoto("dos", await lire("exemples/photo_dos_exemple.png", "photo_dos_exemple.png"));
  await choisirPhoto("profil", await lire("exemples/photo_profil_exemple.png", "photo_profil_exemple.png"));
  aller("dos");
});

// ===========================================================================
// 5. ESPACE PROFESSIONNEL
// ===========================================================================
let dossier = null;   // { info (contenu de dossier.json), fichiers (contenu de l'archive) }

async function ouvrirDossier(fichier) {
  const info = el("info-dossier");
  info.textContent = "Lecture…";
  try {
    const fichiers = lireZip(await fichier.arrayBuffer());
    if (!fichiers["dossier.json"]) throw new Error("ce fichier n'est pas un dossier Exospine");
    const contenu = JSON.parse(new TextDecoder().decode(fichiers["dossier.json"]));
    if (contenu.format !== "exospine-dossier") throw new Error("ce fichier n'est pas un dossier Exospine");
    dossier = { info: contenu, fichiers };
    info.textContent = fichier.name;
    afficherDossier();
    aller("dossier");
  } catch (e) {
    info.textContent = `❌ « ${fichier.name} » : ${e.message}.`;
  }
}
brancherDepot(el("depot-dossier"), el("fichier-dossier"), ouvrirDossier);

function afficherDossier() {
  const { info, fichiers } = dossier, r = info.resultat;
  const [a, m, j] = info.date.split("-");
  el("p-date").textContent = `Dossier du ${j}/${m}/${a}`;
  el("p-patient").textContent = `${info.prenom} ${info.nom}`;
  el("p-taille-carte").value = info.reglages?.tailleCarteCm ?? 8.0;
  el("p-cote-dos").value = info.reglages?.coteDos ?? "";

  afficherControle(el("p-controle"), r.controle_gommettes, r.plan_conforme, true);
  const points = afficherConsignes(el("p-consignes"), r.alertes,
    { avecInfos: true, texteOk: "Vérifier simplement sur les photos que chaque gommette porte son nom et que chaque trait tombe au bon endroit." });

  // Les 14 mesures
  let nbMesures = 0;
  el("p-mesures").innerHTML = Object.keys(r.definitions).sort().map((code) => {
    const [nomCao, unite, mini, maxi] = r.definitions[code];
    const v = r.mesures[code];
    if (v === undefined) return `<tr class="manquante"><td>${code}</td><td>${nomCao}</td><td>—</td></tr>`;
    nbMesures++;
    return `<tr class="${v >= mini && v <= maxi ? "" : "hors-plage"}"><td>${code}</td><td>${nomCao}</td><td>${fr(v)} ${unite}</td></tr>`;
  }).join("");

  oublierImages();
  afficherImage(fichiers["dos_annote.jpg"], "p-img-dos", "p-lien-dos");
  afficherImage(fichiers["profil_annote.jpg"], "p-img-profil", "p-lien-profil");

  el("p-echelle-dos").textContent = r.mm_px_dos ? fr(r.mm_px_dos, 4) + " mm/px" : "carte non trouvée";
  el("p-echelle-profil").textContent = r.mm_px_profil ? fr(r.mm_px_profil, 4) + " mm/px" : "carte non trouvée";
  el("p-alertes").innerHTML = r.alertes.length
    ? r.alertes.map((x) => `<li class="${x.startsWith("Info") ? "" : "alerte"}">${sur(x)}</li>`).join("")
    : "<li>Aucun message.</li>";

  let bilan = `✔ ${nbMesures}/14 mesures, rien à corriger.`;
  if (points.aVerifier) bilan = `⚠ ${nbMesures}/14 mesures, ${points.aVerifier} point(s) à vérifier.`;
  if (points.bloquants) bilan = `⛔ ${nbMesures}/14 mesures, une photo est à reprendre.`;
  if (!r.plan_conforme) bilan = `⚠ ${nbMesures}/14 mesures, mais les gommettes ne correspondent pas au kit : résultats à ne pas utiliser.`;
  el("p-etat").textContent = bilan;
  dossier.points = points;
}

el("p-csv").addEventListener("click", () => {
  if (!dossier) return;
  const { info, points } = dossier;
  let avertissement = "";
  if (!info.resultat.plan_conforme) avertissement = "Les gommettes ne correspondent pas au kit : les mesures peuvent être fausses.";
  else if (points.bloquants) avertissement = "Une photo est à reprendre : les mesures ne sont pas fiables.";
  if (avertissement && !window.confirm(avertissement + "\n\nTélécharger quand même ?")) return;
  telechargerCsv(info.resultat.csv, `mesures_${nomBase(info.nom, info.prenom, info.date)}.csv`);
});

el("p-photos").addEventListener("click", () => {
  if (!dossier) return;
  const f = dossier.fichiers;
  telecharger(creerZip({
    "photo_dos.png": f["photo_dos.png"], "photo_profil.png": f["photo_profil.png"],
    "dos_annote.jpg": f["dos_annote.jpg"], "profil_annote.jpg": f["profil_annote.jpg"],
  }), `photos_${nomBase(dossier.info.nom, dossier.info.prenom, dossier.info.date)}.zip`);
});

// Nouvelle analyse des photos d'origine avec d'autres réglages
el("p-relancer").addEventListener("click", async () => {
  if (!dossier) return;
  const f = dossier.fichiers, etat = el("p-etat-relance"), bouton = el("p-relancer");
  if (!f["photo_dos.png"] || !f["photo_profil.png"]) { etat.textContent = "❌ Photos d'origine absentes du dossier."; return; }
  bouton.disabled = true;
  try {
    const reglages = { tailleCarteCm: lireNombre("p-taille-carte"), coteDos: el("p-cote-dos").value || null };
    const r = await analyser(f["photo_dos.png"].buffer, f["photo_profil.png"].buffer, reglages, (t) => { etat.textContent = t; });
    const { image_dos, image_profil, ...resultat } = r;
    dossier.info.resultat = resultat;
    dossier.info.reglages = reglages;
    f["dos_annote.jpg"] = image_dos;
    f["profil_annote.jpg"] = image_profil;
    afficherDossier();
    etat.textContent = "✔ Analyse refaite avec ces réglages. Le CSV et les photos téléchargés en tiendront compte.";
  } catch (e) {
    etat.textContent = "❌ Problème : " + e.message;
  }
  bouton.disabled = false;
});

aller("accueil");
