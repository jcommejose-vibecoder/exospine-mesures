// app.js — LE COMPORTEMENT DE LA PAGE
//
// Étape 6 : le parcours de l'opérateur en 8 écrans.
//   accueil → preparation → patient → dos → profil → analyse → verification → export
//
// Le fichier est découpé en parties :
//   0. outils          1. navigation entre écrans     2. moteur (chargé dès l'accueil)
//   3. patient         4. photos                      5. analyse
//   6. affichage des résultats (contrôle, consignes, images, mesures)
//   7. export CSV et nouveau patient                  8. mode démonstration

import { preparerMoteur, analyserPhotos } from "./moteur.js?v=3";
import { preparerPhoto } from "./photos.js?v=3";
import { construireConsignes } from "./consignes.js?v=3";
import { nettoyer, nomDuFichier, telechargerCsv } from "./export-csv.js?v=3";

// ===========================================================================
// 0. Outils
// ===========================================================================
const el = (id) => document.getElementById(id);
const fr = (x, decimales = 1) => x.toLocaleString("fr-FR", { minimumFractionDigits: decimales, maximumFractionDigits: decimales });
const sur = (texte) => String(texte).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

// ===========================================================================
// 1. Navigation entre écrans
// ===========================================================================
const ECRANS = ["accueil", "preparation", "patient", "dos", "profil", "analyse", "verification", "export"];
// Écran précédent pour le bouton « Retour » (l'analyse en cours n'a pas de retour)
const PRECEDENT = { preparation: "accueil", patient: "preparation", dos: "patient", profil: "dos",
                    verification: "profil", export: "verification" };
let ecranActuel = "accueil";

function aller(nom) {
  for (const section of document.querySelectorAll(".ecran")) section.hidden = section.dataset.ecran !== nom;
  ecranActuel = nom;
  const rang = ECRANS.indexOf(nom);                // 0 = accueil
  el("avancement").hidden = rang === 0;
  el("avancement-texte").textContent = `Étape ${rang} sur ${ECRANS.length - 1}`;
  el("barre").style.width = `${(rang / (ECRANS.length - 1)) * 100}%`;
  el("retour").hidden = !PRECEDENT[nom];
  window.scrollTo({ top: 0 });
}

// Tous les boutons qui portent data-aller="écran" mènent à cet écran
document.addEventListener("click", (e) => {
  const bouton = e.target.closest("[data-aller]");
  if (bouton && !bouton.disabled) aller(bouton.dataset.aller);
});
el("retour").addEventListener("click", () => { if (PRECEDENT[ecranActuel]) aller(PRECEDENT[ecranActuel]); });

// ===========================================================================
// 2. Moteur : chargé dès l'ouverture de la page, pendant que l'opérateur prépare le patient
// ===========================================================================
let moteurPret = null;
function chargerMoteur() {
  el("etat-moteur").textContent = "⏳ Préparation du moteur de mesure…";
  moteurPret = preparerMoteur((texte) => { el("etat-moteur").textContent = "⏳ " + texte; })
    .then((duree) => { el("etat-moteur").textContent = `✔ Moteur de mesure prêt (${fr(duree)} s).`; return duree; })
    .catch((e) => { el("etat-moteur").textContent = "❌ Le moteur n'a pas pu être chargé : " + e.message; moteurPret = null; throw e; });
  moteurPret.catch(() => {});      // l'erreur est affichée ; on réessaiera au moment de l'analyse
}
chargerMoteur();

// ===========================================================================
// 3. Patient
// ===========================================================================
function identiteValide() {
  return nettoyer(el("nom").value) !== "" && nettoyer(el("prenom").value) !== "";
}
function majPatient() {
  el("valider-patient").disabled = !identiteValide();
  majNomFichier();
}
el("nom").addEventListener("input", majPatient);
el("prenom").addEventListener("input", majPatient);

// ===========================================================================
// 4. Photos
// ===========================================================================
const photos = { dos: null, profil: null };   // { octets, apercu, nom, format, largeur, hauteur }
let attendu = null;                            // valeurs du CSV de Lisa (mode démonstration seulement)

async function choisirPhoto(cote, fichier, estExemple = false) {
  const info = el("info-" + cote);
  info.textContent = "Lecture…";
  try {
    const photo = await preparerPhoto(fichier);
    if (photos[cote]) URL.revokeObjectURL(photos[cote].apercu);
    photos[cote] = photo;
    if (!estExemple) attendu = null;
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
  dernierResultat = null;                       // une photo a changé : il faudra réanalyser
  majNomFichier();
  el("valider-dos").disabled = !photos.dos;
  el("valider-profil").disabled = !(photos.dos && photos.profil);
}

function brancherDepot(cote) {
  const zone = el("depot-" + cote), champ = el("fichier-" + cote);
  champ.addEventListener("change", () => { if (champ.files[0]) choisirPhoto(cote, champ.files[0]); champ.value = ""; });
  zone.addEventListener("dragover", (e) => { e.preventDefault(); zone.classList.add("survol"); });
  zone.addEventListener("dragleave", () => zone.classList.remove("survol"));
  zone.addEventListener("drop", (e) => {
    e.preventDefault();
    zone.classList.remove("survol");
    if (e.dataTransfer.files[0]) choisirPhoto(cote, e.dataTransfer.files[0]);
  });
}
brancherDepot("dos");
brancherDepot("profil");

// ===========================================================================
// 5. Analyse
// ===========================================================================
function lireReglages() {
  const taille = parseFloat(String(el("taille-carte").value).replace(",", "."));
  return {
    tailleCarteCm: Number.isFinite(taille) && taille > 0 ? taille : null,
    coteDos: el("cote-dos").value || null,
  };
}

async function lancerAnalyse() {
  if (!(photos.dos && photos.profil)) return;
  aller("analyse");
  const afficherEtape = (texte) => { el("etat-analyse").textContent = "⏳ " + texte; };
  afficherEtape("Chargement du moteur de mesure…");
  try {
    if (!moteurPret) chargerMoteur();           // le chargement avait échoué : on réessaie
    await moteurPret;
    // On envoie une COPIE des octets : l'original reste disponible pour une nouvelle analyse
    const r = await analyserPhotos(photos.dos.octets.slice(0), photos.profil.octets.slice(0), lireReglages(), afficherEtape);
    if (r.erreur) throw new Error(r.erreur);
    afficherResultats(r);
    aller("verification");
    console.log("RESULTAT_ESSAI", JSON.stringify({ ...r, definitions: undefined, csv: undefined, image_dos: r.image_dos?.length, image_profil: r.image_profil?.length }));
  } catch (e) {
    el("etat-analyse").innerHTML = `❌ Problème : ${sur(e.message)}<br><br><button class="bouton secondaire" data-aller="profil" type="button">Revenir aux photos</button>`;
    console.error("ERREUR_ESSAI", e);
  }
}
el("valider-profil").addEventListener("click", lancerAnalyse);
el("relancer").addEventListener("click", lancerAnalyse);

// ===========================================================================
// 6. Affichage des résultats
// ===========================================================================
let adressesImages = [];
function afficherImage(octets, idImage, idLien) {
  const image = el(idImage), lien = el(idLien);
  if (!octets) { image.removeAttribute("src"); lien.removeAttribute("href"); return; }
  const adresse = URL.createObjectURL(new Blob([octets], { type: "image/jpeg" }));
  adressesImages.push(adresse);
  image.src = adresse;
  lien.href = adresse;
}

// Contrôle du plan de pose (gommettes en trop, voir pont.py)
const PASTILLE = { jaune: "#ffe600", bleu: "#005aff", violet: "#d200ff", rose: "#f01450", cyan: "#00d7e6" };
function afficherControle(lignes, conforme) {
  const zone = el("r-controle");
  if (!lignes || !lignes.length) { zone.innerHTML = ""; return; }
  const pastille = (c) => `<span class="pastille" style="background:${PASTILLE[c]}"></span>`;
  if (conforme) {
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
      <p class="controle-titre">⚠ Les gommettes ne correspondent pas au kit V8</p>
      <p>V8 a trouvé <strong>des gommettes en trop</strong>. Il a pu en prendre une pour une autre :
         <strong>les mesures ci-dessous peuvent être fausses, même sans alerte.</strong></p>
      <p>À faire : vérifier la pose avec le guide (une seule gommette par repère, aucun autre autocollant
         ni objet de ces couleurs sur le corps ou le fond), puis reprendre les photos.</p>
      <table>
        <thead><tr><th>Couleur</th><th>Photo</th><th>Trouvées</th><th>Attendues</th><th>Gommettes du kit</th><th></th></tr></thead>
        <tbody>${rangees}</tbody>
      </table>
    </div>`;
}

// Consignes (une fiche par problème, la plus grave en premier)
const ICONE = { bloquant: "⛔", verifier: "⚠", info: "ℹ" };
const NIVEAU = { bloquant: "Photo à reprendre", verifier: "À vérifier", info: "Information" };
function afficherConsignes(alertes) {
  const fiches = construireConsignes(alertes);
  const aTraiter = fiches.filter((f) => f.niveau !== "info");
  if (!aTraiter.length) {
    fiches.unshift({ niveau: "ok", titre: "Rien à corriger", texte: "Vérifier simplement sur les images que chaque gommette porte son nom et que chaque trait tombe au bon endroit.", source: "Guide de pose", mesures: [], photo: "" });
  }
  el("r-consignes").innerHTML = fiches.map((f) => `
    <div class="consigne ${f.niveau}">
      <p class="consigne-titre">${f.niveau === "ok" ? "✔" : ICONE[f.niveau]} ${sur(f.titre)}</p>
      <p class="consigne-meta">${f.niveau === "ok" ? "" : NIVEAU[f.niveau]}${f.photo ? " · photo de " + f.photo : ""}${f.mesures.length ? " · mesures concernées : " + f.mesures.join(", ") : ""}</p>
      <p>${sur(f.texte)}</p>
      <p class="consigne-source">Source : ${sur(f.source)}</p>
    </div>`).join("");
  return {
    bloquants: aTraiter.filter((f) => f.niveau === "bloquant").length,
    aVerifier: aTraiter.filter((f) => f.niveau === "verifier").length,
  };
}

function afficherResultats(r) {
  // Chiffres techniques
  el("r-analyse").textContent = fr(r.duree_s) + " s";
  el("r-echelle-dos").textContent = r.mm_px_dos ? fr(r.mm_px_dos, 4) + " mm/px" : "carte non trouvée";
  el("r-echelle-profil").textContent = r.mm_px_profil ? fr(r.mm_px_profil, 4) + " mm/px" : "carte non trouvée";

  afficherControle(r.controle_gommettes, r.plan_conforme);

  // Images annotées par V8
  adressesImages.forEach((a) => URL.revokeObjectURL(a));
  adressesImages = [];
  afficherImage(r.image_dos, "img-dos", "lien-dos");
  afficherImage(r.image_profil, "img-profil", "lien-profil");

  // Tableau des 14 mesures (+ colonne « attendu » en mode démonstration)
  document.querySelector(".col-attendu").hidden = !attendu;
  const lignes = [];
  let nbMesures = 0, ecartMax = 0;
  for (const code of Object.keys(r.definitions).sort()) {
    const [nomCao, unite, mini, maxi] = r.definitions[code];
    const v = r.mesures[code];
    let valeur = "—", classe = "manquante";
    if (v !== undefined) {
      valeur = fr(v) + " " + unite;
      nbMesures++;
      classe = v >= mini && v <= maxi ? "" : "hors-plage";
    }
    let colonneAttendu = "";
    if (attendu) {
      const a = attendu[nomCao];
      let txt = a !== undefined ? fr(a) + " " + unite : "—";
      if (v !== undefined && a !== undefined) {
        const ecart = Math.abs(Math.round(v * 10) / 10 - a);
        ecartMax = Math.max(ecartMax, ecart);
        txt += ` (écart ${fr(ecart)})`;
      }
      colonneAttendu = `<td>${txt}</td>`;
    }
    lignes.push(`<tr class="${classe}"><td>${code}</td><td>${nomCao}</td><td>${valeur}</td>${colonneAttendu}</tr>`);
  }
  el("r-mesures").innerHTML = lignes.join("");

  // Consignes, puis messages d'origine de V8
  const points = afficherConsignes(r.alertes);
  el("r-alertes").innerHTML = r.alertes.length
    ? r.alertes.map((a) => `<li class="${a.startsWith("Info") ? "" : "alerte"}">${sur(a)}</li>`).join("")
    : "<li>Aucun message.</li>";

  // Ligne de bilan
  let bilan = `✔ ${nbMesures}/14 mesures, rien à corriger.`;
  if (points.aVerifier) bilan = `⚠ ${nbMesures}/14 mesures, ${points.aVerifier} point(s) à vérifier (voir « À faire »).`;
  if (points.bloquants) bilan = `⛔ ${nbMesures}/14 mesures, photo à reprendre (voir « À faire »).`;
  if (!r.plan_conforme) bilan = `⚠ ${nbMesures}/14 mesures, mais les gommettes ne correspondent pas au kit V8. Résultats à ne pas utiliser.`;
  if (attendu) bilan += ` Écart maximal avec le CSV de Lisa : ${fr(ecartMax)}.`;
  el("etat").textContent = bilan;

  // Préparation de l'export
  dernierResultat = { csv: r.csv, planConforme: r.plan_conforme, bloquants: points.bloquants, aVerifier: points.aVerifier };
  el("contenu-csv").textContent = r.csv;
  majNomFichier();
}

// ===========================================================================
// 7. Export CSV et nouveau patient
// ===========================================================================
let dernierResultat = null;   // { csv, planConforme, bloquants, aVerifier } de la dernière analyse

function majNomFichier() {
  el("nom-fichier").textContent = !dernierResultat
    ? "Aucune analyse à exporter : analyser d'abord les photos."
    : identiteValide()
      ? nomDuFichier(el("nom").value, el("prenom").value)
      : "Renseigner le nom et le prénom du patient (écran « Patient ») pour nommer le fichier.";
  el("telecharger").disabled = !dernierResultat || !identiteValide();
}

el("telecharger").addEventListener("click", () => {
  if (!dernierResultat || !identiteValide()) return;
  let avertissement = "";
  if (!dernierResultat.planConforme) avertissement = "Les gommettes ne correspondent pas au kit V8 : les mesures peuvent être fausses.";
  else if (dernierResultat.bloquants) avertissement = "Une photo est à reprendre : les mesures ne sont pas fiables.";
  else if (dernierResultat.aVerifier) avertissement = `Il reste ${dernierResultat.aVerifier} point(s) à vérifier (voir « À faire »).`;
  if (avertissement && !window.confirm(avertissement + "\n\nExporter quand même ?")) return;
  telechargerCsv(dernierResultat.csv, nomDuFichier(el("nom").value, el("prenom").value));
});

// « Nouveau patient » : efface tout ce qui concerne le patient précédent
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
  adressesImages.forEach((a) => URL.revokeObjectURL(a));
  adressesImages = [];
  for (const id of ["img-dos", "img-profil"]) el(id).removeAttribute("src");
  for (const id of ["lien-dos", "lien-profil"]) el(id).removeAttribute("href");
  for (const id of ["r-controle", "r-consignes", "r-mesures", "r-alertes", "etat"]) el(id).innerHTML = "";
  el("contenu-csv").textContent = "";
  el("taille-carte").value = "8.0";
  el("cote-dos").value = "";
  attendu = null;
  dernierResultat = null;
  el("valider-dos").disabled = true;
  el("valider-profil").disabled = true;
  majPatient();
  aller("patient");
});

// ===========================================================================
// 8. Mode démonstration : photos d'exemple de Lisa, comparées à son CSV
// ===========================================================================
async function lireCsvAttendu(chemin) {
  const texte = await (await fetch(chemin)).text();
  const valeurs = {};
  for (const ligne of texte.trim().split(/\r?\n/).slice(1)) {
    const [nom, valeur] = ligne.split(",");
    valeurs[nom] = parseFloat(valeur);
  }
  return valeurs;
}

el("demo").addEventListener("click", async () => {
  const lire = async (chemin, nom) => new File([await (await fetch(chemin)).blob()], nom, { type: "image/png" });
  el("nom").value = "Exemple";
  el("prenom").value = "Demo";
  majPatient();
  await choisirPhoto("dos", await lire("exemples/photo_dos_exemple.png", "photo_dos_exemple.png"), true);
  await choisirPhoto("profil", await lire("exemples/photo_profil_exemple.png", "photo_profil_exemple.png"), true);
  attendu = await lireCsvAttendu("exemples/mesures_V8_photo_dos_exemple.csv");
  aller("dos");
});

aller("accueil");
