// photos.js — LECTURE DES PHOTOS CHOISIES PAR L'OPÉRATEUR
//
// Règle : V8 doit recevoir la photo EXACTEMENT comme s'il l'ouvrait lui-même en Python.
//  - Seul le format PNG est accepté (décision du 09/12/2026, cahier des charges §9) :
//    un PNG est lu au pixel près de la même façon dans le site et dans V8 en Python,
//    ce qui n'est pas le cas du JPG (vérifié à l'étape 7). Le fichier est envoyé tel quel.
//  - JPG et HEIC (formats des téléphones) sont refusés avec un message qui explique
//    comment obtenir un PNG. Tout autre fichier est refusé aussi.

// Reconnaît le format d'après les premiers octets du fichier (plus fiable que l'extension)
function reconnaitreFormat(octets) {
  const o = new Uint8Array(octets.slice(0, 12));
  if (o[0] === 0x89 && o[1] === 0x50 && o[2] === 0x4e && o[3] === 0x47) return "png";
  if (o[0] === 0xff && o[1] === 0xd8) return "jpg";
  const boite = String.fromCharCode(...o.slice(4, 8));      // "ftyp" pour HEIC
  const marque = String.fromCharCode(...o.slice(8, 12));    // "heic", "mif1"…
  if (boite === "ftyp" && /^(heic|heix|hevc|hevx|heim|heis|mif1|msf1)$/.test(marque)) return "heic";
  return null;
}

const COMMENT_CONVERTIR = "Convertissez-la d'abord en PNG (sur Mac : ouvrir la photo avec Aperçu → Fichier → Exporter… → Format : PNG), puis importez le fichier PNG.";

// Prépare une photo (fichier choisi ou déposé).
// Renvoie { octets, apercu, nom, format, largeur, hauteur }
//   octets : ce qui sera envoyé à V8 ; apercu : adresse pour afficher la miniature.
export async function preparerPhoto(fichier) {
  const octets = await fichier.arrayBuffer();
  const format = reconnaitreFormat(octets);
  if (format === "jpg" || format === "heic") {
    throw new Error(`« ${fichier.name} » est une photo ${format.toUpperCase()} : seul le format PNG est accepté. ${COMMENT_CONVERTIR}`);
  }
  if (format !== "png") {
    throw new Error(`« ${fichier.name} » n'est pas une photo PNG.`);
  }
  const apercu = URL.createObjectURL(fichier);
  const { largeur, hauteur } = await dimensions(apercu);
  return { octets, apercu, nom: fichier.name, format, largeur, hauteur };
}

// Largeur et hauteur de l'image telles que le navigateur l'affiche
function dimensions(adresse) {
  return new Promise((reussir) => {
    const img = new Image();
    img.onload = () => reussir({ largeur: img.naturalWidth, hauteur: img.naturalHeight });
    img.onerror = () => reussir({ largeur: 0, hauteur: 0 });
    img.src = adresse;
  });
}
