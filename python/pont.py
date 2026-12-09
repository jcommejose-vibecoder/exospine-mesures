# -*- coding: utf-8 -*-
"""
pont.py — LE LIEN ENTRE LA PAGE WEB ET V8

La page envoie les deux photos (sous forme d'octets, comme un fichier).
Ce fichier :
  1. décode les photos en images OpenCV ;
  2. applique les réglages avancés éventuels (taille de la carte, côté du dos) ;
  3. fixe le tirage aléatoire de GrabCut, pour que la même photo donne
     toujours le même résultat ;
  4. lance V8.analyser(), SANS RIEN CHANGER à V8 ;
  5. contrôle que le nombre de gommettes de chaque couleur correspond au kit V8
     (voir « Contrôle du plan de pose » plus bas) ;
  6. produit le CSV avec la fonction d'export de V8 elle-même (V8.export_to_csv),
     pour qu'il soit identique au caractère près à celui de V8 en Python ;
  7. renvoie à la page les mesures, les alertes, l'échelle, le contrôle, le CSV et le temps.
"""

import os
import tempfile
import time
import cv2
import numpy as np

import V8
import rapide

rapide.activer()        # accélération, résultat identique (voir rapide.py)

GRAINE = 12345          # valeur fixe du tirage aléatoire (n'importe quelle valeur fixe convient)


# ==========================================================================
# Contrôle du plan de pose
# --------------------------------------------------------------------------
# V8 reconnaît chaque gommette par sa COULEUR et sa POSITION, en supposant que
# le plan du kit V8 est respecté. Si des gommettes en trop sont présentes (autre
# plan de pose, objet coloré…), V8 peut choisir la mauvaise et donner une mesure
# plausible mais fausse, SANS alerte (constaté le 07/12/2026 sur des photos qui
# suivaient un autre plan).
#
# Le contrôle compte, pour chaque couleur, les gommettes trouvées par la fonction
# de détection de V8 lui-même (V8.trouver_gommettes), pendant son analyse : aucun
# calcul en plus, et exactement le même comptage que V8.
#
# Nombres attendus : kit V8 (guide de pose, LISEZMOI de Lisa).
# ==========================================================================
ATTENDU = {
    # couleur : (photo, minimum, maximum, gommettes du kit)
    "jaune":  ("dos",    2, 3, "GD1, GD2, GD9 (GD9 facultative)"),
    "bleu":   ("dos",    4, 4, "GD3, GD4 (omoplates), GD5, GD6 (fossettes)"),
    "violet": ("dos",    2, 2, "GD7, GD8 (crêtes iliaques)"),
    "rose":   ("profil", 1, 1, "GP1 (hauteur de T7)"),
    "cyan":   ("profil", 1, 1, "GP2 (hauteur des crêtes)"),
}

_comptes = {}                                  # couleur -> nombre trouvé par V8
_trouver_gommettes_v8 = V8.trouver_gommettes   # la fonction d'origine de V8


def _trouver_gommettes_compte(img, couleur, zone_valide, mm_px):
    """Appelle la fonction de V8 telle quelle et note combien de gommettes elle a trouvées."""
    resultat = _trouver_gommettes_v8(img, couleur, zone_valide, mm_px)
    _comptes[couleur] = len(resultat)
    return resultat


V8.trouver_gommettes = _trouver_gommettes_compte   # V8 l'appelle sans s'en apercevoir


def _controle_plan():
    """Compare les nombres trouvés aux nombres du kit V8.
    Renvoie (liste de lignes, plan_conforme). Une couleur non cherchée par V8
    (carte absente) n'est pas contrôlée."""
    lignes, conforme = [], True
    for couleur, (photo, mini, maxi, role) in ATTENDU.items():
        if couleur not in _comptes:
            continue
        n = _comptes[couleur]
        if n > maxi:
            etat = "en trop"          # le cas dangereux : V8 peut choisir la mauvaise
            conforme = False
        elif n < mini:
            etat = "manquante"        # V8 le signale déjà dans ses alertes
        else:
            etat = "ok"
        attendu = str(maxi) if mini == maxi else f"{mini} à {maxi}"
        lignes.append({"photo": photo, "couleur": couleur, "trouvees": n,
                       "attendues": attendu, "role": role, "etat": etat})
    return lignes, conforme


# ==========================================================================
# Analyse
# ==========================================================================
def _decoder(octets):
    """Octets d'un fichier image (JPG, PNG) -> image OpenCV (BGR), comme cv2.imread."""
    if hasattr(octets, "to_bytes"):          # octets venus de JavaScript (Uint8Array)
        octets = octets.to_bytes()
    tableau = np.frombuffer(octets, dtype=np.uint8)
    return cv2.imdecode(tableau, cv2.IMREAD_COLOR)


def analyser(octets_dos, octets_profil, taille_carte_cm=None, cote_dos=None):
    """Analyse un patient. Renvoie un dictionnaire simple, lisible par la page."""
    img_dos = _decoder(octets_dos)
    img_profil = _decoder(octets_profil)
    if img_dos is None or img_profil is None:
        return {"erreur": "Une des photos n'a pas pu être lue (format non reconnu)."}

    # Réglage avancé F14 : côté du dos sur la photo de profil (None = automatique)
    V8.PROFIL_COTE_DOS = cote_dos

    _comptes.clear()
    cv2.setRNGSeed(GRAINE)
    debut = time.time()
    dos, profil, mesures = V8.analyser(img_dos, img_profil, taille_carte_cm)
    duree = time.time() - debut
    controle, plan_conforme = _controle_plan()

    # Images annotées par V8 (gommettes, traits, contour), compressées en JPEG pour
    # l'affichage. Le fichier V8 d'origine les enregistre en PNG : même dessin,
    # seule la compression change (plus légère pour le navigateur).
    images = {}
    for nom, res in (("image_dos", dos), ("image_profil", profil)):
        ok, jpeg = cv2.imencode(".jpg", res["image"], [cv2.IMWRITE_JPEG_QUALITY, 90])
        images[nom] = jpeg.tobytes() if ok else None

    # CSV : écrit par V8.export_to_csv (format Onshape « Name,Value »), puis relu tel quel
    chemin_csv = os.path.join(tempfile.gettempdir(), "mesures_v8.csv")
    V8.export_to_csv(mesures, chemin_csv)
    with open(chemin_csv, "rb") as f:
        csv_texte = f.read().decode("utf-8")

    return {
        **images,
        "csv": csv_texte,
        "duree_s": duree,
        "mm_px_dos": dos["mm_px"],
        "mm_px_profil": profil["mm_px"],
        "taille_dos": [int(img_dos.shape[1]), int(img_dos.shape[0])],
        "taille_profil": [int(img_profil.shape[1]), int(img_profil.shape[0])],
        "mesures": {code: float(v) for code, v in mesures.items()},
        "alertes": list(dos["alertes"]) + list(profil["alertes"]),
        "controle_gommettes": controle,
        "plan_conforme": plan_conforme,
        # Définition des 14 mesures (nom CAO, unité, plage), reprise telle quelle de V8
        "definitions": {code: list(d) for code, d in V8.MESURES.items()},
    }
