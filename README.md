# Exospine — mesures corporelles par photo

Site web qui calcule les 14 mesures du dos (M01 à M14) à partir d'une photo de dos et d'une photo de profil
(gommettes de couleur + carte ArUco), et les exporte en CSV pour Onshape.

- **Algorithme** : V8 de Lisa Marino-Malaval (pôle Vision, projet Exospine), utilisé avec son accord et **sans modification** (`python/V8.py`).
- **Fonctionnement** : V8 tourne dans le navigateur grâce à [Pyodide](https://pyodide.org) 0.27.7 (Python, NumPy, OpenCV).
  **Aucune photo ni aucune donnée n'est envoyée à un serveur** : tout reste sur l'ordinateur ou le téléphone de l'opérateur.
- **Deux espaces** : le **patient** prend les photos, voit seulement si elles sont exploitables et télécharge
  un fichier dossier `.exospine` (ZIP non compressé : `dossier.json`, `mesures.csv`, photos d'origine et annotées)
  qu'il envoie lui-même au **professionnel**. Celui-ci ouvre le dossier sur le site : mesures, photos annotées,
  alertes, téléchargement du CSV et des photos, nouvelle analyse avec d'autres réglages (`js/dossier.js`).
- **Photos** : format PNG uniquement.
- Bibliothèques incluses : Pyodide (licence MPL-2.0), NumPy (BSD), OpenCV (Apache 2.0), dans `lib/pyodide/`.
