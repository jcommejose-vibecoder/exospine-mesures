// dossier.js — LE FICHIER DOSSIER QUE LE PATIENT ENVOIE AU PROFESSIONNEL
//
// Un dossier est une archive ZIP (sans compression : les photos sont déjà compressées)
// enregistrée avec l'extension « .exospine », pour que Safari ne la décompresse pas
// tout seul au téléchargement. Elle contient :
//   dossier.json        identité, date, réglages et résultat de l'analyse (sans les images)
//   mesures.csv         le fichier pour Onshape
//   photo_dos.png       photo d'origine          photo_profil.png      photo d'origine
//   dos_annote.jpg      photo annotée            profil_annote.jpg     photo annotée
// Rien n'est envoyé sur Internet : le patient transmet lui-même ce fichier.

// ---------- CRC-32 (somme de contrôle exigée par le format ZIP) ----------
const TABLE = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(octets) {
  let c = 0xffffffff;
  for (let i = 0; i < octets.length; i++) c = TABLE[(c ^ octets[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

const enOctets = (x) => (typeof x === "string" ? new TextEncoder().encode(x) : new Uint8Array(x));

// fichiers : { "nom.ext": string | ArrayBuffer | Uint8Array }  ->  Blob ZIP
export function creerZip(fichiers) {
  const morceaux = [], central = [];
  let position = 0;
  for (const [nom, contenu] of Object.entries(fichiers)) {
    if (contenu == null) continue;
    const n = new TextEncoder().encode(nom), d = enOctets(contenu), crc = crc32(d);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true); local.setUint16(4, 20, true); local.setUint16(6, 0x0800, true);
    local.setUint32(14, crc, true); local.setUint32(18, d.length, true); local.setUint32(22, d.length, true);
    local.setUint16(26, n.length, true);
    const entree = new DataView(new ArrayBuffer(46));
    entree.setUint32(0, 0x02014b50, true); entree.setUint16(4, 20, true); entree.setUint16(6, 20, true);
    entree.setUint16(8, 0x0800, true); entree.setUint32(16, crc, true);
    entree.setUint32(20, d.length, true); entree.setUint32(24, d.length, true);
    entree.setUint16(28, n.length, true); entree.setUint32(42, position, true);
    morceaux.push(local, n, d);
    central.push(entree, n);
    position += 30 + n.length + d.length;
  }
  const tailleCentral = central.reduce((s, x) => s + x.byteLength, 0);
  const fin = new DataView(new ArrayBuffer(22));
  fin.setUint32(0, 0x06054b50, true);
  fin.setUint16(8, central.length / 2, true); fin.setUint16(10, central.length / 2, true);
  fin.setUint32(12, tailleCentral, true); fin.setUint32(16, position, true);
  return new Blob([...morceaux, ...central, fin], { type: "application/zip" });
}

// ArrayBuffer d'un ZIP (non compressé) -> { "nom.ext": Uint8Array }
export function lireZip(tampon) {
  const v = new DataView(tampon), o = new Uint8Array(tampon);
  let fin = -1;
  for (let i = o.length - 22; i >= Math.max(0, o.length - 65558); i--) {
    if (v.getUint32(i, true) === 0x06054b50) { fin = i; break; }
  }
  if (fin < 0) throw new Error("ce fichier n'est pas un dossier Exospine");
  const nombre = v.getUint16(fin + 10, true);
  let p = v.getUint32(fin + 16, true);
  const fichiers = {};
  for (let k = 0; k < nombre; k++) {
    if (v.getUint32(p, true) !== 0x02014b50) throw new Error("dossier abîmé");
    const methode = v.getUint16(p + 10, true), taille = v.getUint32(p + 20, true);
    const ln = v.getUint16(p + 28, true), lx = v.getUint16(p + 30, true), lc = v.getUint16(p + 32, true);
    const debutLocal = v.getUint32(p + 42, true);
    const nom = new TextDecoder().decode(o.subarray(p + 46, p + 46 + ln));
    if (methode !== 0) throw new Error("dossier modifié ou recompressé : demander au patient le fichier d'origine");
    const debut = debutLocal + 30 + v.getUint16(debutLocal + 26, true) + v.getUint16(debutLocal + 28, true);
    fichiers[nom.split("/").pop()] = o.slice(debut, debut + taille);
    p += 46 + ln + lx + lc;
  }
  return fichiers;
}

// Fait télécharger un Blob par le navigateur
export function telecharger(blob, nomFichier) {
  const adresse = URL.createObjectURL(blob);
  const lien = document.createElement("a");
  lien.href = adresse;
  lien.download = nomFichier;
  document.body.appendChild(lien);
  lien.click();
  lien.remove();
  setTimeout(() => URL.revokeObjectURL(adresse), 1000);
}
