# -*- coding: utf-8 -*-
"""
rapide.py — ACCÉLÉRATION DE V8 DANS LE NAVIGATEUR (résultat identique)

Le problème
    Dans le navigateur, OpenCV n'a pas les accélérations du processeur.
    Trois opérations utilisées par V8 sur des MASQUES NOIR ET BLANC deviennent
    très lentes : dilate (grossir), erode (amincir) et morphologyEx (enchaîner
    les deux). À l'essai, elles prenaient 51 s sur 62.

L'idée
    Pour un masque noir et blanc, « grossir avec un pinceau en forme d'ellipse »
    revient à se demander, pour chaque pixel : « y a-t-il au moins un pixel blanc
    sous le pinceau ? ». On peut le savoir en COMPTANT les pixels blancs sous le
    pinceau (une convolution, opération que le navigateur fait vite) : si le
    compte est supérieur à 0, le pixel devient blanc.
    « Amincir » = grossir le négatif, puis reprendre le négatif.

La garantie
    Le résultat est IDENTIQUE AU PIXEL PRÈS à OpenCV (vérifié sur 160 cas
    aléatoires et sur V8 complet). Si l'image n'est pas un masque noir et blanc,
    ou si l'appel utilise des options inhabituelles, on appelle simplement la
    fonction d'origine d'OpenCV.

V8.py n'est pas modifié : on remplace les fonctions dans cv2 au moment de
l'utilisation (fonction activer()).
"""

import cv2
import numpy as np

# On garde les fonctions d'origine pour pouvoir y revenir
_orig = {"dilate": cv2.dilate, "erode": cv2.erode, "morphologyEx": cv2.morphologyEx}


def _binaire(m, ker):
    """Vrai si on peut utiliser le calcul rapide : masque 2D noir (0) et blanc (255),
    pinceau symétrique de taille impaire, d'au moins 7 pixels (en dessous,
    OpenCV est déjà rapide)."""
    return (isinstance(m, np.ndarray) and m.dtype == np.uint8 and m.ndim == 2 and ker is not None
            and ker.shape[0] >= 7 and ker.shape[0] % 2 == 1 and ker.shape[1] % 2 == 1
            and np.array_equal(ker, ker[::-1, ::-1]) and not np.any((m != 0) & (m != 255)))


def _dil(m, ker):
    """Grossir : compte des pixels blancs sous le pinceau (hors image = noir)."""
    f = cv2.filter2D((m > 0).astype(np.float32), -1, (ker > 0).astype(np.float32),
                     borderType=cv2.BORDER_CONSTANT)
    return np.where(f > 0.5, 255, 0).astype(np.uint8)


def _ero(m, ker):
    """Amincir = grossir le négatif puis reprendre le négatif
    (hors image = blanc, comme le fait OpenCV pour erode)."""
    return 255 - _dil(255 - m, ker)


def dilate(src, kernel, *a, **k):
    it = k.get("iterations", 1)
    if _binaire(src, kernel) and not a and set(k) <= {"iterations"}:
        for _ in range(it):
            src = _dil(src, kernel)
        return src
    return _orig["dilate"](src, kernel, *a, **k)


def erode(src, kernel, *a, **k):
    it = k.get("iterations", 1)
    if _binaire(src, kernel) and not a and set(k) <= {"iterations"}:
        for _ in range(it):
            src = _ero(src, kernel)
        return src
    return _orig["erode"](src, kernel, *a, **k)


def morphologyEx(src, op, kernel, *a, **k):
    it = k.get("iterations", 1)
    if (_binaire(src, kernel) and not a and set(k) <= {"iterations"}
            and op in (cv2.MORPH_OPEN, cv2.MORPH_CLOSE)):
        if op == cv2.MORPH_OPEN:      # ouverture = amincir puis grossir
            return dilate(erode(src, kernel, iterations=it), kernel, iterations=it)
        return erode(dilate(src, kernel, iterations=it), kernel, iterations=it)   # fermeture
    return _orig["morphologyEx"](src, op, kernel, *a, **k)


def activer():
    """Remplace les 3 fonctions d'OpenCV par leurs versions rapides."""
    cv2.dilate, cv2.erode, cv2.morphologyEx = dilate, erode, morphologyEx


def desactiver():
    """Remet les fonctions d'origine (utile pour les comparaisons)."""
    cv2.dilate, cv2.erode, cv2.morphologyEx = (_orig["dilate"], _orig["erode"], _orig["morphologyEx"])
