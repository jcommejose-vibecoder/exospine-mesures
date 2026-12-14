#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
V8.py - Analyse posturale EXOSPINE (pôle Vision) - version 8.1
==============================================================
Calcule les 14 mesures du corps (M01 à M14) utilisées par la CAO, à partir
de deux photos : une de DOS et une de PROFIL, chacune avec la carte ArUco A1.

Utilisation :
    python V8.py photo_dos.jpg photo_profil.jpg [dossier_sortie]

Sorties : mesures_V8_<photo>.csv (import Onshape Variable Studio),
          resultat_DOS_V8.png et resultat_PROFIL_V8.png (images annotées).

Gommettes :
    DOS    : GD1, GD2, GD9 jaunes (rachis, de haut en bas)
             GD3, GD4 bleues (omoplates)  /  GD5, GD6 bleues (EIPS)
             GD7, GD8 violettes (crêtes iliaques)
             -> les impaires sont à GAUCHE sur la photo.
    PROFIL : GP1 rose-rouge (hauteur T7)  /  GP2 cyan (hauteur de la crête)

Historique : V1-V5 (mai 2026), V6 (juin, 9 paires de couleurs, ArUco),
V7 (juin, vraies photos du mannequin), V8 (déc., 14 mesures CAO :
gommettes cherchées couleur par couleur, silhouette, verticale ArUco),
V8.1 (déc. : contrôle des gommettes en trop par rapport au kit, alerte
nommant les mesures concernées ; problème constaté par J. Corre le 07/12).
Auteur : Lisa Marino-Malaval - Centrale Lille, projet G1/G2 EXOSPINE.
"""

import cv2
import numpy as np
import math
import csv
import os
import sys

VERSION = "8.1"

# ==========================================
# 0. PARAMÈTRES
# ==========================================
ARUCO_DICT_NAME        = cv2.aruco.DICT_4X4_50
ARUCO_MARKER_LENGTH_CM = 8.0    # côté du CARRÉ NOIR de la carte A1, mesuré à la règle (kit V8 : 80 mm)

GOMMETTE_DIAM_MM = (8.0, 45.0)  # diamètre min / max plausible d'une gommette

# Couleurs : plages de teinte H (OpenCV 0-180), saturation et valeur minimales
COULEURS = {
    "jaune":  dict(h=[(18, 38)],             s_min=110, v_min=90),   # GD1, GD2, GD9
    "bleu":   dict(h=[(86, 132)],            s_min=60,  v_min=50),   # GD3-GD6
    "violet": dict(h=[(133, 168)],           s_min=50,  v_min=60),   # GD7, GD8
    "rose":   dict(h=[(160, 180), (0, 6)],   s_min=130, v_min=70),   # GP1
    "cyan":   dict(h=[(78, 104)],            s_min=60,  v_min=70),   # GP2
}

# Silhouette : écart de couleur minimal au fond (Lab, la luminance est
# sous-pondérée pour ignorer les ombres portées sur le fond gris)
SIL_DELTA_MIN = 12.0
SIL_POIDS_L   = 0.35
SIL_GRABCUT   = True    # affinage des bords (ombres sur la peau) ; False = plus rapide
BANDE_MM      = 5.0    # médiane des lignes à ± 5 mm (M07, appliqué partout)

# Correction de perspective par la carte (homographie) : rattrape une photo
# prise un peu de biais. False = simple rotation.
CORRIGER_PERSPECTIVE = True

# Profil : côté où se trouve le DOS sur la photo de profil.
# None = détection automatique (fesses), sinon "droite" ou "gauche".
PROFIL_COTE_DOS = None

# Kit V8 : nombre MAXIMUM de gommettes de chaque couleur sur chaque photo, et
# mesures qui en dépendent. Au-delà, V8 pourrait en prendre une pour une autre
# et donner une mesure plausible mais fausse : il le signale (V8.1).
KIT = {
    "jaune":  dict(photo="dos",    maxi=3, gommettes="GD1, GD2, GD9", mesures=["M01", "M02", "M07", "M13"]),
    "bleu":   dict(photo="dos",    maxi=4, gommettes="GD3 à GD6",     mesures=["M02", "M03", "M04", "M05", "M06", "M13"]),
    "violet": dict(photo="dos",    maxi=2, gommettes="GD7, GD8",      mesures=["M05", "M06", "M08", "M09"]),
    "rose":   dict(photo="profil", maxi=1, gommettes="GP1",           mesures=["M10", "M14"]),
    "cyan":   dict(photo="profil", maxi=1, gommettes="GP2",           mesures=["M11", "M12", "M14"]),
}

# Code -> (nom Onshape, unité, min, max) d'après le récapitulatif du PDF
MESURES = {
    "M01": ("M1",            "mm",  100, 260),
    "M02": ("M_dos",         "mm",  250, 500),
    "M03": ("M2",            "mm",   40, 110),
    "M04": ("M_epis",        "mm",   60, 140),
    "M05": ("M_crete",       "mm",   20, 110),
    "M06": ("M_pente",       "deg",   5,  45),
    "M07": ("M_tronc",       "mm",  220, 450),
    "M08": ("M_largeur",     "mm",  220, 450),
    "M09": ("cone_cote",     "deg", -10,  30),
    "M10": ("M_prof_thorax", "mm",  150, 350),
    "M11": ("M_profondeur",  "mm",  150, 380),
    "M12": ("M_angle",       "deg",   0,  40),
    "M13": ("M_sacrum",      "mm",   40, 140),
    "M14": ("M_dx_dos",      "mm",  -30, 100),
}


# ==========================================
# 1. CARTE A1 (ArUco) : ÉCHELLE + VERTICALE
# ==========================================
def _detect_aruco(img):
    if hasattr(cv2.aruco, "ArucoDetector"):
        d = cv2.aruco.getPredefinedDictionary(ARUCO_DICT_NAME)
        det = cv2.aruco.ArucoDetector(d, cv2.aruco.DetectorParameters())
        corners, ids, _ = det.detectMarkers(img)
    else:
        d = cv2.aruco.Dictionary_get(ARUCO_DICT_NAME)
        corners, ids, _ = cv2.aruco.detectMarkers(img, d, parameters=cv2.aruco.DetectorParameters_create())
    if ids is None or len(corners) == 0:
        return None
    return corners[0].reshape(4, 2).astype(np.float64)


def _marker_angle_deg(c):
    """Inclinaison du marqueur (ramenée dans ]-45°, 45°])."""
    angs = []
    for i in range(4):
        v = c[(i + 1) % 4] - c[i]
        a = math.degrees(math.atan2(v[1], v[0]))
        a = (a + 45) % 90 - 45
        angs.append(a)
    return float(np.median(angs))


def _affiner_coins(img, c):
    """Coins du carré noir au sous-pixel : chaque bord est recalé sur toute sa
    longueur (40 profils perpendiculaires, transition noir/blanc à 50 %), puis
    les coins sont les intersections des 4 droites. Plus précis qu'un coin seul."""
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY) if img.ndim == 3 else img
    g = cv2.GaussianBlur(gray, (0, 0), 0.8).astype(np.float32)
    side = float(np.mean([np.linalg.norm(c[i] - c[(i + 1) % 4]) for i in range(4)]))
    if side < 20:
        return c
    ctr = c.mean(axis=0)
    half = max(3.0, side / 25.0)
    lignes = []
    for i in range(4):
        p, q = c[i], c[(i + 1) % 4]
        t = (q - p) / np.linalg.norm(q - p)
        n = np.array([-t[1], t[0]])
        if np.dot((p + q) / 2 - ctr, n) < 0:           # normale vers l'extérieur (vers le blanc)
            n = -n
        pts = []
        for u in np.linspace(0.12, 0.88, 40):
            m = p + u * (q - p)
            ss = np.arange(-half, half + 0.01, 0.25)
            xs, ys = (m[0] + ss * n[0]).astype(np.float32), (m[1] + ss * n[1]).astype(np.float32)
            prof = cv2.remap(g, xs.reshape(1, -1), ys.reshape(1, -1), cv2.INTER_LINEAR).ravel()
            lo, hi = np.percentile(prof, 10), np.percentile(prof, 90)
            if hi - lo < 25:
                continue
            seuil = (lo + hi) / 2
            k = np.flatnonzero((prof[:-1] < seuil) & (prof[1:] >= seuil))
            if k.size != 1:
                continue
            k = k[0]
            f = (seuil - prof[k]) / (prof[k + 1] - prof[k] + 1e-6)
            sk = ss[k] + f * 0.25
            pts.append(m + sk * n)
        if len(pts) < 10:
            return c
        vx, vy, x0, y0 = cv2.fitLine(np.array(pts, np.float32), cv2.DIST_HUBER, 0, 0.01, 0.01).ravel()
        lignes.append((np.array([x0, y0]), np.array([vx, vy])))
    out = np.zeros_like(c)
    for i in range(4):                       # coin i = intersection du bord i-1 et du bord i
        (p1, d1), (p2, d2) = lignes[(i - 1) % 4], lignes[i]
        A = np.array([d1, -d2]).T
        if abs(np.linalg.det(A)) < 1e-6:
            return c
        s_ = np.linalg.solve(A, p2 - p1)
        out[i] = p1 + s_[0] * d1
    return out if np.all(np.linalg.norm(out - c, axis=1) < max(3.0, side / 15)) else c


def _corriger_perspective(img, c):
    """Envoie les 4 coins de la carte sur un carré parfait, droit : corrige la
    rotation ET la perspective (photo prise un peu de biais). Le plan de la
    carte est supposé être celui du corps."""
    side = float(np.mean([np.linalg.norm(c[i] - c[(i + 1) % 4]) for i in range(4)]))
    ctr = c.mean(axis=0)
    # ordre des coins ArUco : haut-gauche, haut-droit, bas-droit, bas-gauche (dans le repère du marqueur)
    k = int(round(_angle_brut(c) / 90.0)) % 4
    carre = np.array([[-1, -1], [1, -1], [1, 1], [-1, 1]], np.float64) * side / 2
    carre = np.roll(carre, -k, axis=0) + ctr
    if np.max(np.linalg.norm(c - carre, axis=1)) < 0.35:      # déjà droite et de face
        return img, c
    Hm = cv2.getPerspectiveTransform(c.astype(np.float32), carre.astype(np.float32))
    H, W = img.shape[:2]
    bords = cv2.perspectiveTransform(np.array([[[0, 0]], [[W, 0]], [[W, H]], [[0, H]]], np.float32), Hm).reshape(4, 2)
    x0, y0 = bords.min(axis=0); x1, y1 = bords.max(axis=0)
    if (x1 - x0) * (y1 - y0) > 4 * W * H:          # déformation aberrante : on n'y touche pas
        return img, c
    T = np.array([[1, 0, -x0], [0, 1, -y0], [0, 0, 1]], np.float64)
    Hm = T @ Hm
    bg = np.median(np.concatenate([img[:10].reshape(-1, 3), img[:, :10].reshape(-1, 3)]), axis=0)
    out = cv2.warpPerspective(img, Hm, (int(np.ceil(x1 - x0)), int(np.ceil(y1 - y0))), flags=cv2.INTER_LINEAR,
                              borderMode=cv2.BORDER_CONSTANT, borderValue=tuple(float(v) for v in bg))
    c2 = cv2.perspectiveTransform(c.reshape(-1, 1, 2).astype(np.float32), Hm).reshape(4, 2).astype(np.float64)
    return out, c2


def _angle_brut(c):
    v = c[1] - c[0]
    return math.degrees(math.atan2(v[1], v[0]))


def redresser_avec_aruco(img, taille_carte_cm=None):
    """Fait pivoter l'image pour que la carte A1 soit droite (verticale vraie).
    Retourne (image_redressée, mm_par_px, rect_carte, angle) ou (img, None, None, 0)."""
    taille_carte_cm = taille_carte_cm or ARUCO_MARKER_LENGTH_CM
    c = _detect_aruco(img)
    if c is None:
        return img, None, None, 0.0
    angle = _marker_angle_deg(c)
    if CORRIGER_PERSPECTIVE:
        c = _affiner_coins(img, c)
        img, c = _corriger_perspective(img, c)
    elif abs(angle) > 0.2:
        H, W = img.shape[:2]
        M = cv2.getRotationMatrix2D((W / 2, H / 2), angle, 1.0)
        cos, sin = abs(M[0, 0]), abs(M[0, 1])
        nW, nH = int(H * sin + W * cos), int(H * cos + W * sin)
        M[0, 2] += nW / 2 - W / 2
        M[1, 2] += nH / 2 - H / 2
        bg = np.median(np.concatenate([img[:10].reshape(-1, 3), img[:, :10].reshape(-1, 3)]), axis=0)
        img = cv2.warpAffine(img, M, (nW, nH), flags=cv2.INTER_LINEAR,
                             borderMode=cv2.BORDER_CONSTANT, borderValue=tuple(float(v) for v in bg))
        c2 = _detect_aruco(img)
        if c2 is not None:
            c = c2
        else:
            c = cv2.transform(c.reshape(-1, 1, 2), M).reshape(4, 2)
    c = _affiner_coins(img, c)
    side_px = float(np.mean([np.linalg.norm(c[i] - c[(i + 1) % 4]) for i in range(4)]))
    if side_px <= 0:
        return img, None, None, angle
    # zone de la carte (carré noir + marge blanche + étiquette) à ignorer
    x0, y0 = c.min(axis=0); x1, y1 = c.max(axis=0)
    m = 0.35 * side_px                      # marge blanche ; l'étiquette est en dessous
    rect = (int(x0 - m), int(y0 - m), int(x1 + m), int(y1 + 0.8 * side_px))
    return img, taille_carte_cm * 10.0 / side_px, rect, angle


# ==========================================
# 2. SILHOUETTE
# ==========================================
_CARTE_DIST = None     # écart au fond de chaque pixel (sert à placer les bords au sous-pixel)


def segmenter_silhouette(img, rect_carte):
    """Masque binaire (uint8 0/255) du corps : écart de couleur au fond,
    plus grande composante connexe, trous bouchés."""
    H, W = img.shape[:2]
    lab = cv2.cvtColor(cv2.GaussianBlur(img, (0, 0), 2), cv2.COLOR_BGR2LAB).astype(np.float32)
    b = max(5, int(0.03 * min(H, W)))
    border = np.concatenate([lab[:b].reshape(-1, 3), lab[:, :b].reshape(-1, 3), lab[:, -b:].reshape(-1, 3)])
    bg = np.median(border, axis=0)

    def dist(x):
        d = x - bg
        return np.sqrt((SIL_POIDS_L * d[..., 0]) ** 2 + d[..., 1] ** 2 + d[..., 2] ** 2)

    # seuil robuste : 90e percentile (un objet ou la carte au bord de la photo ne le fausse pas)
    thr = max(SIL_DELTA_MIN, float(np.percentile(dist(border), 90)) + 6.0)
    global _CARTE_DIST
    _CARTE_DIST = dist(lab)
    mask = (_CARTE_DIST > thr).astype(np.uint8) * 255
    if rect_carte is not None:
        x0, y0, x1, y1 = rect_carte
        mask[max(0, y0):max(0, y1), max(0, x0):max(0, x1)] = 0

    k = max(3, (min(H, W) // 150) | 1)
    ker = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (k, k))
    mask = cv2.morphologyEx(mask, cv2.MORPH_OPEN, ker)
    mask = cv2.morphologyEx(mask, cv2.MORPH_CLOSE, ker, iterations=2)

    n, lbl, stats, _ = cv2.connectedComponentsWithStats(mask, 8)
    if n <= 1:
        return mask
    big = 1 + int(np.argmax(stats[1:, cv2.CC_STAT_AREA]))
    mask = np.where(lbl == big, 255, 0).astype(np.uint8)

    if SIL_GRABCUT:
        mask = _affiner_grabcut(img, mask, rect_carte)
    return _boucher_trous(mask)


def _boucher_trous(mask):
    """Bouche les trous (gommettes, textes, reflets à l'intérieur du corps)."""
    H, W = mask.shape
    pad = cv2.copyMakeBorder(mask, 1, 1, 1, 1, cv2.BORDER_CONSTANT, value=0)
    ff = pad.copy()
    cv2.floodFill(ff, np.zeros((H + 4, W + 4), np.uint8), (0, 0), 255)
    holes = cv2.bitwise_not(ff)[1:-1, 1:-1]
    return cv2.bitwise_or(mask, holes)


def _affiner_grabcut(img, mask, rect_carte, max_side=900):
    """Affine les bords (zones d'ombre sur la peau) par GrabCut, initialisé
    avec le masque couleur : intérieur sûr, bande incertaine, fond sûr."""
    H, W = mask.shape
    f = min(1.0, max_side / float(max(H, W)))
    small = cv2.resize(img, None, fx=f, fy=f, interpolation=cv2.INTER_AREA)
    m = cv2.resize(_boucher_trous(mask), (small.shape[1], small.shape[0]), interpolation=cv2.INTER_NEAREST)
    r = max(3, int(0.02 * max(small.shape[:2])))
    ker = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (2 * r + 1, 2 * r + 1))
    sure_fg = cv2.erode(m, ker)
    maybe = cv2.dilate(m, ker)
    gc = np.full(m.shape, cv2.GC_BGD, np.uint8)
    gc[maybe > 0] = cv2.GC_PR_BGD
    gc[m > 0] = cv2.GC_PR_FGD
    gc[sure_fg > 0] = cv2.GC_FGD
    if rect_carte is not None:
        x0, y0, x1, y1 = [int(v * f) for v in rect_carte]
        gc[max(0, y0):max(0, y1), max(0, x0):max(0, x1)] = cv2.GC_BGD
    try:
        bgd, fgd = np.zeros((1, 65), np.float64), np.zeros((1, 65), np.float64)
        cv2.grabCut(small, gc, None, bgd, fgd, 4, cv2.GC_INIT_WITH_MASK)
    except cv2.error:
        return mask
    out = np.where((gc == cv2.GC_FGD) | (gc == cv2.GC_PR_FGD), 255, 0).astype(np.uint8)
    out = cv2.resize(out, (W, H), interpolation=cv2.INTER_LINEAR)
    out = np.where(out > 127, 255, 0).astype(np.uint8)
    n, lbl, stats, _ = cv2.connectedComponentsWithStats(out, 8)
    if n > 1:
        big = 1 + int(np.argmax(stats[1:, cv2.CC_STAT_AREA]))
        out = np.where(lbl == big, 255, 0).astype(np.uint8)
    return out


def _bord_fin(drow, x, sens):
    """Position sous-pixel d'un bord : là où l'écart au fond passe à mi-chemin
    entre la peau (côté intérieur) et le fond (côté extérieur). sens = -1 pour le
    bord gauche, +1 pour le bord droit. Renvoie None si c'est impossible."""
    n = drow.size
    xi = [x - sens * k for k in range(3, 10)]          # dans le corps
    xo = [x + sens * k for k in range(3, 10)]          # dans le fond
    if min(xi + xo) < 0 or max(xi + xo) >= n:
        return None
    d_in, d_out = float(np.median(drow[xi])), float(np.median(drow[xo]))
    if d_in - d_out < 8:
        return None
    L = (d_in + d_out) / 2
    for k in range(-3, 4):                               # du corps vers le fond
        a, b = x + sens * k, x + sens * (k + 1)
        if 0 <= a < n and 0 <= b < n and drow[a] >= L > drow[b]:
            t = (drow[a] - L) / (drow[a] - drow[b])
            # bord du pixel a : demi-pixel vers l'extérieur de son centre
            return float(a + sens * (t))
    return None


def bords_ligne(mask, y, x0, demi_bande):
    """Bords gauche/droit de la silhouette sur la ligne y, en partant de x0
    vers l'extérieur, placés au sous-pixel. Médiane sur les lignes y ± demi_bande.
    Retourne (x_gauche, x_droite, coupé_par_le_cadre) ou None."""
    H, W = mask.shape
    xls, xrs, coupe = [], [], False
    x0 = int(np.clip(x0, 0, W - 1))
    dist_ok = _CARTE_DIST is not None and _CARTE_DIST.shape == mask.shape
    for r in range(max(0, int(y) - demi_bande), min(H, int(y) + demi_bande + 1)):
        row = mask[r] > 0
        xs = x0
        if not row[xs]:
            idx = np.flatnonzero(row)
            if idx.size == 0:
                continue
            xs = int(idx[np.argmin(np.abs(idx - x0))])
        lb = np.flatnonzero(~row[:xs])
        rb = np.flatnonzero(~row[xs:])
        xl = int(lb[-1]) + 1 if lb.size else 0
        xr = xs + int(rb[0]) - 1 if rb.size else W - 1
        coupe |= (xl == 0 or xr == W - 1)
        # un bord « entier » est entre deux pixels (± 0,5) ; un bord affiné est déjà exact
        bl = _bord_fin(_CARTE_DIST[r], xl, -1) if dist_ok else None
        br = _bord_fin(_CARTE_DIST[r], xr, +1) if dist_ok else None
        xls.append(bl if bl is not None else xl - 0.5)
        xrs.append(br if br is not None else xr + 0.5)
    if not xls:
        return None
    return float(np.median(xls)), float(np.median(xrs)), coupe


# ==========================================
# 3. GOMMETTES
# ==========================================
def trouver_gommettes(img, couleur, zone_valide, mm_px):
    """Blobs ronds d'une couleur donnée, dans la zone valide.
    Retourne [((x, y), aire), ...] triés par aire décroissante."""
    spec = COULEURS[couleur]
    hsv = cv2.cvtColor(cv2.GaussianBlur(img, (5, 5), 0), cv2.COLOR_BGR2HSV)
    m = np.zeros(img.shape[:2], np.uint8)
    for lo, hi in spec["h"]:
        m |= cv2.inRange(hsv, (lo, spec["s_min"], spec["v_min"]), (hi, 255, 255))
    m &= zone_valide

    dmin_px = GOMMETTE_DIAM_MM[0] / mm_px
    dmax_px = GOMMETTE_DIAM_MM[1] / mm_px
    k = max(3, int(0.2 * dmin_px) | 1)
    ker = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (k, k))
    m = cv2.morphologyEx(m, cv2.MORPH_OPEN, ker)
    m = cv2.morphologyEx(m, cv2.MORPH_CLOSE, ker)

    a_min = math.pi * (dmin_px / 2) ** 2 * 0.6
    a_max = math.pi * (dmax_px / 2) ** 2 * 1.3
    out = []
    cnts, _ = cv2.findContours(m, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    for c in cnts:
        a = cv2.contourArea(c)
        p = cv2.arcLength(c, True)
        if not (a_min < a < a_max) or p <= 0 or 4 * math.pi * a / (p * p) < 0.45:
            continue
        mo = cv2.moments(c)
        out.append(((mo["m10"] / mo["m00"], mo["m01"] / mo["m00"]), a))
    return sorted(out, key=lambda c: c[1], reverse=True)


def _select_pair(cands, axis_x, img_h, img_w):
    """Meilleure paire gauche/droite (alignée en Y, symétrique / axe). [] si < 2."""
    cands = cands[:12]
    if len(cands) < 2:
        return []
    max_area = max(c[1] for c in cands) or 1.0
    best, best_score = None, -1e9
    for i in range(len(cands)):
        for j in range(i + 1, len(cands)):
            (xi, yi), ai = cands[i]
            (xj, yj), aj = cands[j]
            side = 1.0 if (xi - axis_x) * (xj - axis_x) < 0 else 0.0
            dy = abs(yi - yj)
            asym = abs(abs(xi - axis_x) - abs(xj - axis_x))
            area = (ai + aj) / (2.0 * max_area)
            score = 2.0 * (1 - dy / img_h) + 1.5 * side + 1.0 * (1 - asym / img_w) + 0.8 * area
            if score > best_score:
                best_score, best = score, (cands[i][0], cands[j][0])
    return sorted(best, key=lambda p: p[0])


def controler_kit(couleur, n, warns, comptes):
    """V8.1 - Compare le nombre de gommettes trouvées au kit. En trop : alerte
    qui nomme les mesures concernées (elles peuvent être fausses)."""
    k = KIT[couleur]
    comptes[couleur] = n
    if n > k["maxi"]:
        warns.append(f"Gommettes {couleur} en trop : {n} trouvées pour {k['maxi']} dans le kit ({k['gommettes']}). "
                     f"Mesures {', '.join(k['mesures'])} peut-être fausses : retirer tout autre autocollant ou objet "
                     f"de cette couleur et reprendre la photo.")


def identifier_dos(img, zone, mm_px, warns, comptes=None):
    H, W = img.shape[:2]
    J = trouver_gommettes(img, "jaune", zone, mm_px)
    B = trouver_gommettes(img, "bleu", zone, mm_px)
    V = trouver_gommettes(img, "violet", zone, mm_px)
    comptes = {} if comptes is None else comptes
    for couleur, liste in (("jaune", J), ("bleu", B), ("violet", V)):
        controler_kit(couleur, len(liste), warns, comptes)
    axis_x = float(np.median([c[0][0] for c in J[:6]])) if J else W / 2.0
    P = {}

    pv = _select_pair(V, axis_x, H, W)
    if pv:
        P["GD7"], P["GD8"] = pv

    # Bleus : au-dessus des crêtes = omoplates (GD3/4), en dessous = EIPS (GD5/6)
    B = B[:10]
    if "GD7" in P:
        y_cr = (P["GD7"][1] + P["GD8"][1]) / 2
        haut = [c for c in B if c[0][1] < y_cr]
        bas = [c for c in B if c[0][1] >= y_cr]
    elif len(B) >= 4:
        Bs = sorted(B, key=lambda c: c[0][1])
        cut = max(range(len(Bs) - 1), key=lambda i: Bs[i + 1][0][1] - Bs[i][0][1])
        haut, bas = Bs[:cut + 1], Bs[cut + 1:]
        warns.append("Crêtes (violet) absentes : bleus séparés par le plus grand écart vertical.")
    else:
        haut, bas = [], []
    p = _select_pair(haut, axis_x, H, W)
    if p:
        P["GD3"], P["GD4"] = p
    p = _select_pair(bas, axis_x, H, W)
    if p:
        P["GD5"], P["GD6"] = p

    # Jaunes du rachis : GD1, GD2 au-dessus des EIPS ; GD9 en dessous
    J = [c for c in J if abs(c[0][0] - axis_x) < 0.25 * W][:8]
    ref = None
    if "GD5" in P:
        ref = (P["GD5"][1] + P["GD6"][1]) / 2
    elif "GD7" in P:
        ref = (P["GD7"][1] + P["GD8"][1]) / 2
    if ref is not None:
        haut = sorted(sorted([c for c in J if c[0][1] < ref], key=lambda c: -c[1])[:2], key=lambda c: c[0][1])
        bas = sorted([c for c in J if c[0][1] >= ref], key=lambda c: -c[1])
        if len(haut) == 2:
            P["GD1"], P["GD2"] = haut[0][0], haut[1][0]
        elif len(haut) == 1:
            warns.append("Une seule gommette jaune au-dessus des EIPS : GD1/GD2 ambigus.")
        if bas:
            P["GD9"] = bas[0][0]
    elif len(J) >= 3:
        j3 = sorted(J[:3], key=lambda c: c[0][1])
        P["GD1"], P["GD2"], P["GD9"] = j3[0][0], j3[1][0], j3[2][0]

    for k in ["GD%d" % i for i in range(1, 10)]:
        if k not in P:
            warns.append(f"Gommette {k} non détectée.")
    return P, axis_x


def identifier_profil(img, zone, mm_px, warns, comptes=None):
    P = {}
    R = trouver_gommettes(img, "rose", zone, mm_px)
    C = trouver_gommettes(img, "cyan", zone, mm_px)
    comptes = {} if comptes is None else comptes
    for couleur, liste in (("rose", R), ("cyan", C)):
        controler_kit(couleur, len(liste), warns, comptes)
    if R:
        P["GP1"] = R[0][0]
    if C:
        P["GP2"] = C[0][0]
    for k in ("GP1", "GP2"):
        if k not in P:
            warns.append(f"Gommette {k} non détectée.")
    if len(P) == 2 and P["GP1"][1] > P["GP2"][1]:
        warns.append("GP1 (T7) est plus bas que GP2 (crête) : couleurs inversées ?")
    return P


# ==========================================
# 4. OUTILS
# ==========================================
def _d(p, q):
    return math.hypot(q[0] - p[0], q[1] - p[1])


def _mid(p, q):
    return ((p[0] + q[0]) / 2.0, (p[1] + q[1]) / 2.0)


def _ip(p):
    return (int(round(p[0])), int(round(p[1])))


def _label(img, txt, pos, col=(255, 255, 255)):
    s = img.shape[1] / 1400.0
    fs, th = max(0.5, 0.9 * s), max(1, int(round(2 * s)))
    cv2.putText(img, txt, _ip(pos), cv2.FONT_HERSHEY_SIMPLEX, fs, (0, 0, 0), th + 2)
    cv2.putText(img, txt, _ip(pos), cv2.FONT_HERSHEY_SIMPLEX, fs, col, th)


def _line(img, p, q, col):
    cv2.line(img, _ip(p), _ip(q), col, max(2, img.shape[1] // 500))


# ==========================================
# 5. MESURES DU DOS (M01-M09, M13)
# ==========================================
def mesures_dos(img, mask, P, axis_x, mm_px, disp, warns):
    R = {}
    VERT, ORANGE = (60, 200, 60), (0, 140, 255)
    bande = max(1, int(round(BANDE_MM / mm_px)))
    g = P.get

    def need(code, *keys):
        manq = [k for k in keys if k not in P]
        if manq:
            warns.append(f"{code} impossible : {', '.join(manq)} manquant(s).")
        return not manq

    if need("M01", "GD1", "GD2"):
        R["M01"] = _d(g("GD1"), g("GD2")) * mm_px
        _line(disp, g("GD1"), g("GD2"), VERT)
    if need("M02", "GD2", "GD5", "GD6"):
        m56 = _mid(g("GD5"), g("GD6"))
        R["M02"] = _d(g("GD2"), m56) * mm_px
        _line(disp, g("GD2"), m56, VERT)
    if need("M03", "GD3", "GD4"):
        R["M03"] = _d(g("GD3"), g("GD4")) / 2.0 * mm_px
        _line(disp, g("GD3"), g("GD4"), VERT)
    if need("M04", "GD5", "GD6"):
        R["M04"] = _d(g("GD5"), g("GD6")) * mm_px
        _line(disp, g("GD5"), g("GD6"), VERT)
    if need("M05", "GD5", "GD6", "GD7", "GD8"):
        y56 = (g("GD5")[1] + g("GD6")[1]) / 2
        y78 = (g("GD7")[1] + g("GD8")[1]) / 2
        R["M05"] = (y56 - y78) * mm_px
        _line(disp, (axis_x + 15, y78), (axis_x + 15, y56), VERT)
    if need("M06", "GD5", "GD6", "GD7", "GD8"):
        a = []
        for e, c in (("GD5", "GD7"), ("GD6", "GD8")):
            pe, pc = g(e), g(c)
            a.append(math.degrees(math.atan2(pe[1] - pc[1], abs(pc[0] - pe[0]))))
            _line(disp, pe, pc, VERT)
        R["M06"] = float(np.mean(a))
    if need("M13", "GD5", "GD6", "GD9"):
        m56 = _mid(g("GD5"), g("GD6"))
        R["M13"] = (g("GD9")[1] - m56[1]) * mm_px
        _line(disp, m56, (m56[0], g("GD9")[1]), VERT)

    # --- Silhouette ---
    if need("M07", "GD2"):
        y = g("GD2")[1]
        e = bords_ligne(mask, y, g("GD2")[0], bande)
        if e:
            xl, xr, coupe = e
            R["M07"] = (xr - xl) * mm_px
            _line(disp, (xl, y), (xr, y), ORANGE)
            if coupe:
                warns.append("M07 : la silhouette touche le bord de l'image.")
            if R["M07"] > MESURES["M07"][3]:
                warns.append("M07 trop large : bras collés au tronc ? (écarter les bras sur la photo)")
    if need("M08", "GD7", "GD8"):
        y = (g("GD7")[1] + g("GD8")[1]) / 2
        e = bords_ligne(mask, y, axis_x, bande)
        if e:
            xl, xr, coupe = e
            R["M08"] = (xr - xl) * mm_px
            _line(disp, (xl, y), (xr, y), ORANGE)
            if coupe:
                warns.append("M08 : la silhouette touche le bord de l'image.")
    if need("M09", "GD7", "GD8"):
        yA = (g("GD7")[1] + g("GD8")[1]) / 2
        eA = bords_ligne(mask, yA, axis_x, bande)
        y_lim = int(yA + 250.0 / mm_px)
        y_end = min(mask.shape[0] - 1 - bande, y_lim)
        best, prev, saut = None, None, 0.0
        pas = max(1, bande // 2)
        for y in range(int(yA) - int(30 / mm_px), y_end + 1, pas):
            e = bords_ligne(mask, y, axis_x, 0)
            if not e:
                continue
            if prev is not None:      # un bord qui « saute » = bras ou main contre la hanche
                saut = max(saut, abs(e[0] - prev[0]) * mm_px, abs(e[1] - prev[1]) * mm_px)
            prev = e
            if y >= yA and (best is None or e[1] - e[0] > best[1][1] - best[1][0]):
                best = (y, e)
        if saut > 4.0 * pas * mm_px + 6.0:
            warns.append("M08/M09 douteuses : bord du bassin irrégulier, bras ou mains contre les hanches ?")
        if eA and best:
            yB, eB = best
            if y_end < y_lim and yB >= y_end - bande:
                warns.append("M09 : photo coupée avant les 25 cm sous les crêtes, point B peut-être faux.")
            dy = max(yB - yA, 1e-6)
            aG = math.degrees(math.atan2(eA[0] - eB[0], dy))   # gauche : vers l'extérieur = x décroissant
            aD = math.degrees(math.atan2(eB[1] - eA[1], dy))
            R["M09"] = (aG + aD) / 2.0
            _line(disp, (eA[0], yA), (eB[0], yB), ORANGE)
            _line(disp, (eA[1], yA), (eB[1], yB), ORANGE)
    return R


# ==========================================
# 6. MESURES DU PROFIL (M10-M12, M14)
# ==========================================
def mesures_profil(img, mask, P, mm_px, disp, warns, info=None):
    R = {}
    ORANGE = (0, 140, 255)
    bande = max(1, int(round(BANDE_MM / mm_px)))
    H = mask.shape[0]
    e1 = bords_ligne(mask, P["GP1"][1], P["GP1"][0], bande) if "GP1" in P else None
    e2 = bords_ligne(mask, P["GP2"][1], P["GP2"][0], bande) if "GP2" in P else None

    if e1:
        R["M10"] = (e1[1] - e1[0]) * mm_px
        _line(disp, (e1[0], P["GP1"][1]), (e1[1], P["GP1"][1]), ORANGE)
    else:
        warns.append("M10 impossible : GP1 manquant ou silhouette absente.")
    if not e2:
        warns.append("M11, M12, M14 impossibles : GP2 manquant ou silhouette absente.")
        return R
    y2 = P["GP2"][1]
    R["M11"] = (e2[1] - e2[0]) * mm_px
    _line(disp, (e2[0], y2), (e2[1], y2), ORANGE)
    x_c = (e2[0] + e2[1]) / 2.0

    # Côté du dos : celui dont le bord part vers l'extérieur sous la crête (fesses)
    cote = PROFIL_COTE_DOS
    if cote not in ("droite", "gauche"):
        y_f = min(H - 1, int(y2 + 120.0 / mm_px))
        ef = bords_ligne(mask, y_f, x_c, bande)
        cote = "droite"
        if ef and (e2[0] - ef[0]) > (ef[1] - e2[1]):
            cote = "gauche"
        warns.append(f"Info : dos détecté à {cote} de l'image (forcer avec PROFIL_COTE_DOS si faux).")
    if info is not None:
        info["cote_dos"] = cote
    s = 1 if cote == "droite" else -1
    dos = (lambda e: e[1]) if s == 1 else (lambda e: e[0])

    # M12 : bord arrière de 4 à 10 cm sous GP2, droite moyenne, angle / verticale
    ys, xs = [], []
    for y in range(int(y2 + 40.0 / mm_px), int(y2 + 100.0 / mm_px) + 1):
        if y >= H:
            break
        e = bords_ligne(mask, y, x_c, 0)
        if e:
            ys.append(y); xs.append(dos(e))
    if len(ys) >= 5:
        a, b = np.polyfit(ys, xs, 1)
        R["M12"] = math.degrees(math.atan(s * a))
        _line(disp, (a * ys[0] + b, ys[0]), (a * ys[-1] + b, ys[-1]), ORANGE)
    else:
        warns.append("M12 impossible : bord arrière introuvable sous GP2 (photo coupée ?).")

    # M14 : décalage horizontal du bord arrière entre T7 (GP1) et la crête (GP2)
    if e1:
        R["M14"] = s * (dos(e1) - dos(e2)) * mm_px
        _line(disp, (dos(e1), P["GP1"][1]), (dos(e1), y2), ORANGE)
        _line(disp, (dos(e2), y2), (dos(e1), y2), ORANGE)
    else:
        warns.append("M14 impossible : GP1 manquant.")
    return R


# ==========================================
# 7. ANNOTATION, CONTRÔLE, EXPORT
# ==========================================
def _dessiner_points(disp, P):
    r = max(6, disp.shape[1] // 160)
    for k, p in P.items():
        cv2.circle(disp, _ip(p), r, (0, 0, 0), 2)
        _label(disp, k, (p[0] + r + 4, p[1] - r))


def _dessiner_bilan(disp, R, codes, warns):
    y = 40
    s = disp.shape[1] / 1400.0
    for code in codes:
        name, unit, lo, hi = MESURES[code]
        if code in R:
            v = R[code]
            ok = lo <= v <= hi
            _label(disp, f"{code} {name} = {v:.1f} {unit}", (15, y), (255, 255, 255) if ok else (0, 0, 255))
        else:
            _label(disp, f"{code} {name} : --", (15, y), (0, 0, 255))
        y += int(34 * max(s, 0.6))
    fs = max(0.5, 0.9 * s)
    n_max = max(30, int((disp.shape[1] - 30) / (19 * fs)))      # caractères par ligne
    for w in warns:
        col = (230, 230, 230) if w.startswith("Info") else (0, 0, 255)
        ligne = ""
        for mot in w.split():                                    # retour à la ligne
            if len(ligne) + len(mot) + 1 > n_max:
                _label(disp, ligne, (15, y), col); y += int(30 * max(s, 0.6)); ligne = "  "
            ligne = (ligne + " " + mot) if ligne.strip() else (ligne + mot)
        _label(disp, ligne, (15, y), col)
        y += int(34 * max(s, 0.6))


def controle_plages(R):
    alertes = []
    for code, v in R.items():
        name, unit, lo, hi = MESURES[code]
        if not (lo <= v <= hi):
            alertes.append(f"{code} ({name}) = {v:.1f} {unit} HORS PLAGE [{lo} ; {hi}]")
    return alertes


def export_to_csv(R, path):
    """CSV pour Onshape : Name,Value (ex. M1,170.0 mm / M_pente,24.0 deg)."""
    with open(path, "w", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        w.writerow(["Name", "Value"])
        for code in sorted(R):
            name, unit, _, _ = MESURES[code]
            w.writerow([name, f"{R[code]:.1f} {unit}"])


# ==========================================
# 8. PIPELINE PRINCIPAL
# ==========================================
CODES_DOS = ["M01", "M02", "M03", "M04", "M05", "M06", "M07", "M08", "M09", "M13"]
CODES_PROFIL = ["M10", "M11", "M12", "M14"]


def _preparer(img, nom, taille_carte_cm=None, mm_px_secours=None):
    img, mm_px, rect, angle = redresser_avec_aruco(img, taille_carte_cm)
    warns = []
    if not mm_px:
        if mm_px_secours:
            mm_px = mm_px_secours
            warns.append(f"Pas de carte A1 sur la photo de {nom} : échelle du dos réutilisée, verticale non corrigée.")
        else:
            return img, None, None, None, angle, [f"Pas de carte A1 sur la photo de {nom} : mesure impossible."]
    mask = segmenter_silhouette(img, rect)
    if mask.sum() / 255 < 0.03 * mask.size:
        warns.append(f"Silhouette {nom} quasi vide : fond trop proche de la peau ?")
    zone = cv2.dilate(mask, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (31, 31)))
    if rect is not None:
        x0, y0, x1, y1 = rect
        zone[max(0, y0):max(0, y1), max(0, x0):max(0, x1)] = 0
    return img, mm_px, mask, zone, angle, warns


def _contour(disp, mask):
    cnts, _ = cv2.findContours(mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)
    cv2.drawContours(disp, cnts, -1, (255, 255, 0), max(1, disp.shape[1] // 800))


def _conforme(comptes):
    """Vrai si aucune couleur ne dépasse le nombre de gommettes du kit."""
    return all(n <= KIT[c]["maxi"] for c, n in comptes.items())


def analyser_dos(img, taille_carte_cm=None):
    """Analyse une photo de dos. Retourne un dict :
    mesures, points, alertes, mm_px, angle, image (annotée), masque."""
    img, mm, mask, zone, angle, w = _preparer(img, "DOS", taille_carte_cm)
    disp = img.copy()
    R, P, comptes = {}, {}, {}
    if mm:
        P, axis_x = identifier_dos(img, zone, mm, w, comptes)
        _contour(disp, mask)
        R = mesures_dos(img, mask, P, axis_x, mm, disp, w)
        _dessiner_points(disp, P)
    w += controle_plages(R)
    _dessiner_bilan(disp, R, CODES_DOS, w)
    return dict(mesures=R, points=P, alertes=w, mm_px=mm, angle=angle, image=disp, masque=mask,
                comptes=comptes, kit_conforme=_conforme(comptes))


def analyser_profil(img, taille_carte_cm=None, mm_px_secours=None):
    """Analyse une photo de profil (même format de retour que analyser_dos)."""
    img, mm, mask, zone, angle, w = _preparer(img, "PROFIL", taille_carte_cm, mm_px_secours)
    disp = img.copy()
    R, P, info, comptes = {}, {}, {}, {}
    if mm:
        P = identifier_profil(img, zone, mm, w, comptes)
        _contour(disp, mask)
        R = mesures_profil(img, mask, P, mm, disp, w, info)
        _dessiner_points(disp, P)
    w += controle_plages(R)
    _dessiner_bilan(disp, R, CODES_PROFIL, w)
    return dict(mesures=R, points=P, alertes=w, mm_px=mm, angle=angle, image=disp, masque=mask,
                cote_dos=info.get("cote_dos"), comptes=comptes, kit_conforme=_conforme(comptes))


def analyser(img_dos, img_profil, taille_carte_cm=None):
    """Analyse complète (deux images déjà chargées). Retourne (dos, profil, mesures)."""
    d = analyser_dos(img_dos, taille_carte_cm)
    p = analyser_profil(img_profil, taille_carte_cm, mm_px_secours=d["mm_px"])
    return d, p, {**d["mesures"], **p["mesures"]}


def process_patient_images(back_image_path, profile_image_path, out_dir=None):
    print(f"Analyse du dossier patient (V{VERSION})...")
    img_b = cv2.imread(back_image_path)
    img_p = cv2.imread(profile_image_path)
    if img_b is None or img_p is None:
        print("ERREUR : une des images est introuvable.")
        return None
    d, p, R = analyser(img_b, img_p)
    for nom, res in (("DOS", d), ("PROFIL", p)):
        if res["mm_px"]:
            print(f"  {nom} : {res['mm_px']:.4f} mm/px, redressement {res['angle']:+.2f} deg")
        for a in res["alertes"]:
            print("   !", a)

    print("\n--- RÉSULTATS ---")
    for code in sorted(MESURES):
        name, unit, lo, hi = MESURES[code]
        if code in R:
            flag = "" if lo <= R[code] <= hi else "   <-- HORS PLAGE"
            print(f"  {code}  {name:<14} {R[code]:8.1f} {unit}{flag}")
        else:
            print(f"  {code}  {name:<14}      --")

    out_dir = out_dir or os.path.dirname(os.path.abspath(back_image_path))
    os.makedirs(out_dir, exist_ok=True)
    base = os.path.splitext(os.path.basename(back_image_path))[0]
    csv_path = os.path.join(out_dir, f"mesures_V8_{base}.csv")
    export_to_csv(R, csv_path)
    cv2.imwrite(os.path.join(out_dir, "resultat_DOS_V8.png"), d["image"])
    cv2.imwrite(os.path.join(out_dir, "resultat_PROFIL_V8.png"), p["image"])
    print(f"\nCSV : {csv_path}")
    print(f"{len(R)}/14 mesures.\n")
    return R


# ==========================================
# 9. EXÉCUTION
# ==========================================
if __name__ == "__main__":
    if len(sys.argv) >= 3:
        process_patient_images(sys.argv[1], sys.argv[2], sys.argv[3] if len(sys.argv) > 3 else None)
    else:
        # Lancement depuis Spyder : renseigner les chemins ici
        dos_path    = "/Users/lisamarino-malaval/Documents/Centrale/g1:g2/Algo/photo_dos.png"
        profil_path = "/Users/lisamarino-malaval/Documents/Centrale/g1:g2/Algo/photo_profil.png"
        process_patient_images(dos_path, profil_path)
