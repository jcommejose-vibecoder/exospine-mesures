// export-csv.js — TÉLÉCHARGEMENT DU FICHIER DE MESURES
//
// Le CONTENU du CSV est produit par V8 lui-même (V8.export_to_csv, appelé dans pont.py) :
// il est identique au caractère près à celui de V8 en Python, et s'importe tel quel
// dans Onshape (Variable Studio). Ce fichier-ci ne s'occupe que :
//   - du NOM du fichier : mesures_<Nom>_<Prénom>_<AAAA-MM-JJ>.csv
//     (nom et prénom dans le nom du fichier, jamais dans son contenu) ;
//   - du téléchargement, sans rien envoyer sur Internet.

// « Le Gall-Dupré » -> « Le-Gall-Dupre » : sans accents, sans espaces ni caractères spéciaux
export function nettoyer(texte) {
  return String(texte)
    .normalize("NFD").replace(/[̀-ͯ]/g, "")   // retire les accents
    .replace(/[^A-Za-z0-9-]+/g, "-")                      // tout le reste devient un tiret
    .replace(/-+/g, "-").replace(/^-|-$/g, "");           // pas de tirets en double ni aux bouts
}

// Date du jour au format AAAA-MM-JJ (heure locale)
function dateDuJour() {
  const d = new Date();
  const deux = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${deux(d.getMonth() + 1)}-${deux(d.getDate())}`;
}

export function nomDuFichier(nom, prenom) {
  return `mesures_${nettoyer(nom)}_${nettoyer(prenom)}_${dateDuJour()}.csv`;
}

// Fait télécharger le texte CSV par le navigateur
export function telechargerCsv(texteCsv, nomFichier) {
  const blob = new Blob([texteCsv], { type: "text/csv;charset=utf-8" });
  const adresse = URL.createObjectURL(blob);
  const lien = document.createElement("a");
  lien.href = adresse;
  lien.download = nomFichier;
  document.body.appendChild(lien);
  lien.click();
  lien.remove();
  setTimeout(() => URL.revokeObjectURL(adresse), 1000);
}
