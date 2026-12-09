// consignes.js — TRANSFORMER LES MESSAGES DE V8 EN CONSIGNES POUR L'OPÉRATEUR
//
// V8 écrit des messages techniques (« Gommette GD5 non détectée. », « M02 impossible :
// GD5, GD6 manquant(s). »…). Ce fichier les regroupe et les traduit en actions
// concrètes : quoi vérifier, quelle photo reprendre.
//
// Règle : aucune consigne n'est inventée. Les textes viennent :
//   - du LISEZMOI de V8 (tableau « En cas de problème »)           -> source "LISEZMOI"
//   - du guide de pose du kit V8 (2_Kit_patient/guide_de_pose.docx) -> source "Guide de pose"
//   - du message de V8 lui-même, reformulé                          -> source "Message de V8"
// Un message que ce fichier ne connaît pas (future version de V8) n'est jamais perdu :
// il est affiché tel quel.
//
// Niveaux : "bloquant" (aucune mesure fiable sans reprendre la photo),
//           "verifier" (certaines mesures manquent ou sont douteuses),
//           "info"     (simple information).

// Où se colle chaque gommette (guide de pose V8, recopié tel quel)
const GOMMETTES = {
  GD1: { couleur: "jaune", photo: "dos", ou: "Tête penchée en avant : la vertèbre la plus saillante à la base du cou (C7)." },
  GD2: { couleur: "jaune", photo: "dos", ou: "Sur la colonne, à la hauteur de la pointe basse des omoplates, bras le long du corps (T7)." },
  GD3: { couleur: "bleu", photo: "dos", ou: "Bord interne de chaque omoplate, un peu au-dessus de GD2." },
  GD4: { couleur: "bleu", photo: "dos", ou: "Bord interne de chaque omoplate, un peu au-dessus de GD2." },
  GD5: { couleur: "bleu", photo: "dos", ou: "Les deux fossettes au-dessus des fesses (épines iliaques postéro-supérieures)." },
  GD6: { couleur: "bleu", photo: "dos", ou: "Les deux fossettes au-dessus des fesses (épines iliaques postéro-supérieures)." },
  GD7: { couleur: "violet", photo: "dos", ou: "Sur le dessus de chaque crête iliaque (l'os de la hanche), 2-3 cm en arrière du point le plus haut." },
  GD8: { couleur: "violet", photo: "dos", ou: "Sur le dessus de chaque crête iliaque (l'os de la hanche), 2-3 cm en arrière du point le plus haut." },
  GD9: { couleur: "jaune", photo: "dos", ou: "Haut du pli fessier, sur l'axe. Facultative : sans elle, seule M13 manque." },
  GP1: { couleur: "rose-rouge", photo: "profil", ou: "Sur le côté du tronc tourné vers le téléphone, à la hauteur de GD2 (T7)." },
  GP2: { couleur: "cyan", photo: "profil", ou: "Sur le côté, à la hauteur des crêtes iliaques (GD7-GD8)." },
};
// V8 cherche ces gommettes PAR PAIRE (gauche/droite) : s'il n'en voit qu'une, il signale les deux.
const PAIRES = { GD3: "GD4", GD4: "GD3", GD5: "GD6", GD6: "GD5", GD7: "GD8", GD8: "GD7" };

// Ordre d'affichage : le plus grave en premier
const ORDRE = { bloquant: 0, verifier: 1, info: 2 };

export function construireConsignes(alertes) {
  const fiches = new Map();      // une fiche par problème (clé), pour regrouper les messages
  const ajouter = (cle, modele, message, mesures = []) => {
    if (!fiches.has(cle)) fiches.set(cle, { ...modele, messages: [], mesures: new Set() });
    const f = fiches.get(cle);
    f.messages.push(message);
    mesures.forEach((m) => f.mesures.add(m));
  };
  let m;

  for (const msg of alertes) {
    // --- Carte A1 absente ---------------------------------------------------
    if ((m = msg.match(/^Pas de carte A1 sur la photo de (\w+)/))) {
      const photo = m[1].toLowerCase();
      const secours = msg.includes("échelle du dos réutilisée");
      ajouter("carte-" + photo, {
        niveau: secours ? "verifier" : "bloquant", photo,
        titre: `Carte A1 introuvable sur la photo de ${photo}`,
        texte: "La carte doit être entière, nette, sans reflet, et assez grande sur la photo. " +
               "Elle se place à côté de la personne, dans son plan." +
               (secours ? " En attendant, V8 a réutilisé l'échelle de la photo de dos, sans corriger la verticale : mieux vaut reprendre la photo." : ""),
        source: "LISEZMOI · Guide de pose",
      }, msg);
    }
    // --- Silhouette vide (fond) ---------------------------------------------
    else if ((m = msg.match(/^Silhouette (\w+) quasi vide/))) {
      const photo = m[1].toLowerCase();
      ajouter("silhouette-" + photo, {
        niveau: "bloquant", photo,
        titre: `Le corps se distingue mal du fond (photo de ${photo})`,
        texte: "Prendre la photo devant un fond uni : mur gris ou blanc, ou tissu vert. " +
               "Rien d'autre que la personne et la carte devant le fond. Lumière douce et uniforme.",
        source: "Guide de pose",
      }, msg);
    }
    // --- Gommette non détectée ----------------------------------------------
    else if ((m = msg.match(/^Gommette (G[DP]\d) non détectée/))) {
      const g = m[1], info = GOMMETTES[g] || {};
      const paire = PAIRES[g];
      const cle = "gommette-" + (paire ? [g, paire].sort().join("-") : g);
      const noms = paire ? [g, paire].sort().join(" / ") : g;
      ajouter(cle, {
        niveau: "verifier", photo: info.photo || "",
        titre: `Gommette${paire ? "s" : ""} ${noms} non trouvée${paire ? "s" : ""} (${info.couleur || "?"})`,
        texte: "Vérifier qu'elle est visible et bien collée ; éviter les ombres fortes." +
               (info.ou ? ` Emplacement : ${info.ou}` : "") +
               (paire ? " V8 cherche ces gommettes par paire : les deux doivent être visibles." : "") +
               (g.startsWith("GP") ? " Les gommettes de profil se collent après la photo de dos." : ""),
        source: "LISEZMOI · Guide de pose",
      }, msg);
    }
    // --- Mesures impossibles à cause de gommettes manquantes ------------------
    else if ((m = msg.match(/^(M\d\d) impossible : (.+) manquant\(s\)\./))) {
      const gommettes = m[2].split(", ");
      // on rattache la mesure à la fiche de la gommette manquante
      for (const g of gommettes) {
        const paire = PAIRES[g];
        const cle = "gommette-" + (paire ? [g, paire].sort().join("-") : g);
        if (fiches.has(cle)) fiches.get(cle).mesures.add(m[1]);
        else ajouter("mesures-sans-gommette", {
          niveau: "verifier", photo: "dos", titre: "Mesures impossibles", texte: msg, source: "Message de V8",
        }, msg, [m[1]]);
      }
    }
    // --- Bras collés --------------------------------------------------------
    else if (/^M07 trop large|^M08\/M09 douteuses/.test(msg)) {
      ajouter("bras", {
        niveau: "verifier", photo: "dos",
        titre: "Bras ou mains contre le tronc ou les hanches",
        texte: "Les bras touchent le tronc ou les hanches : écarter les bras et reprendre la photo. " +
               "Sur la photo de dos, bras écartés d'environ 30°, qui ne touchent ni le tronc ni les hanches.",
        source: "LISEZMOI · Guide de pose",
      }, msg, msg.startsWith("M07") ? ["M07"] : ["M08", "M09"]);
    }
    // --- Cadrage -------------------------------------------------------------
    else if ((m = msg.match(/^(M0[789]) : (la silhouette touche le bord|photo coupée)/))) {
      ajouter("cadrage-dos", {
        niveau: "verifier", photo: "dos",
        titre: "Le corps est coupé par le bord de la photo de dos",
        texte: "Le corps doit être entier sur la photo, avec de la marge sous le bassin " +
               "(V8 regarde jusqu'à 25 cm sous les crêtes). Téléphone à environ 3 m, à hauteur du bassin ; " +
               "zoom léger plutôt que se rapprocher.",
        source: "Message de V8 · Guide de pose",
      }, msg, [m[1]]);
    }
    else if (/^M12 impossible : bord arrière introuvable/.test(msg)) {
      ajouter("cadrage-profil", {
        niveau: "verifier", photo: "profil",
        titre: "Le bas du dos n'est pas visible sur la photo de profil",
        texte: "V8 doit voir le bord du dos de 4 à 10 cm sous GP2 : le corps doit être entier sur la photo, " +
               "et les bras ne doivent cacher ni le ventre ni le dos.",
        source: "Message de V8 · Guide de pose",
      }, msg, ["M12"]);
    }
    // --- Gommettes de profil inversées ---------------------------------------
    else if (/^GP1 \(T7\) est plus bas que GP2/.test(msg)) {
      ajouter("profil-inverse", {
        niveau: "verifier", photo: "profil",
        titre: "Gommettes de profil inversées ?",
        texte: `GP1 (rose-rouge) : ${GOMMETTES.GP1.ou} GP2 (cyan) : ${GOMMETTES.GP2.ou}`,
        source: "Guide de pose",
      }, msg, ["M10", "M11", "M12", "M14"]);
    }
    // --- Mesures de profil impossibles (GP1 / GP2 manquant ou silhouette) -----
    else if ((m = msg.match(/^(M1\d(?:, M1\d)*) impossibles? : (GP\d) manquant/))) {
      const g = m[2], mesures = m[1].split(", ");
      if (fiches.has("gommette-" + g)) mesures.forEach((x) => fiches.get("gommette-" + g).mesures.add(x));
      else ajouter("profil-" + g, {
        niveau: "verifier", photo: "profil",
        titre: `Mesures de profil impossibles (${mesures.join(", ")})`,
        texte: `${g} est absente ou le corps se distingue mal du fond. Emplacement de ${g} : ${GOMMETTES[g].ou}`,
        source: "Message de V8 · Guide de pose",
      }, msg, mesures);
    }
    // --- Valeur hors plage ---------------------------------------------------
    else if ((m = msg.match(/^(M\d\d) \(.+\) = .+ HORS PLAGE/))) {
      ajouter("hors-plage", {
        niveau: "verifier", photo: "",
        titre: "Valeurs inhabituelles (hors plage)",
        texte: "Vérifier l'image annotée : chaque trait doit tomber au bon endroit. " +
               "Contrôler aussi la taille de la carte : le carré noir doit mesurer 8,0 cm à la règle " +
               "(sinon, saisir la valeur mesurée dans « Réglages avancés »).",
        source: "LISEZMOI · Guide de pose",
      }, msg, [m[1]]);
    }
    // --- Côté du dos sur le profil (information) ------------------------------
    else if ((m = msg.match(/^Info : dos détecté à (\w+)/))) {
      ajouter("cote-dos", {
        niveau: "info", photo: "profil",
        titre: `Sur la photo de profil, V8 a trouvé le dos à ${m[1]}`,
        texte: "Si c'est faux, choisir le bon côté dans « Réglages avancés » (Côté du dos) puis relancer l'analyse.",
        source: "LISEZMOI",
      }, msg);
    }
    // --- Ambiguïtés d'identification des gommettes du dos ---------------------
    else if (/^Crêtes \(violet\) absentes|^Une seule gommette jaune au-dessus des EIPS/.test(msg)) {
      ajouter("ambiguite", {
        niveau: "verifier", photo: "dos",
        titre: "Gommettes du dos difficiles à identifier",
        texte: "V8 a dû deviner quelle gommette est laquelle. Vérifier sur l'image annotée que chaque nom " +
               "(GD1, GD2…) est sur la bonne gommette, et que toutes les gommettes du guide de pose sont collées et visibles.",
        source: "Message de V8 · Guide de pose",
      }, msg);
    }
    // --- Message inconnu : on l'affiche tel quel -------------------------------
    else {
      ajouter("inconnu-" + msg, {
        niveau: "verifier", photo: "", titre: "Message de V8", texte: msg, source: "Message de V8",
      }, msg);
    }
  }

  return [...fiches.values()]
    .map((f) => ({ ...f, mesures: [...f.mesures].sort() }))
    .sort((a, b) => ORDRE[a.niveau] - ORDRE[b.niveau]);
}
