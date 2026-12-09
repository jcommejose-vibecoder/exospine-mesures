# Exospine — mesures corporelles par photo

Site web qui calcule les 14 mesures du dos (M01 à M14) à partir d'une photo de dos et d'une photo de profil
(gommettes de couleur + carte ArUco), et les exporte en CSV pour Onshape.

- **Algorithme** : V8 de Lisa Marino-Malaval (pôle Vision, projet Exospine), utilisé avec son accord et **sans modification** (`python/V8.py`).
- **Fonctionnement** : V8 tourne dans le navigateur grâce à [Pyodide](https://pyodide.org) 0.27.7 (Python, NumPy, OpenCV).
  **Aucune photo ni aucune donnée n'est envoyée à un serveur** : tout reste sur l'ordinateur ou le téléphone de l'opérateur.
- **Photos** : format PNG uniquement.
- Bibliothèques incluses : Pyodide (licence MPL-2.0), NumPy (BSD), OpenCV (Apache 2.0), dans `lib/pyodide/`.
