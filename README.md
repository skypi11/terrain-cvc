# Terrain CVC

Carnet de terrain hors ligne (fiches chaufferies, tâches, checklists), installable sur Android et PC.

Les données (`d.bin`) et les photos (`p/*.bin`) sont chiffrées en AES-GCM. La clé est dérivée du code d'accès (PBKDF2-SHA256), qui n'est pas dans ce dépôt.

- `outils/decrypt.py` : déchiffre les données et les photos vers un dossier de travail.
- `outils/build.py` : rechiffre après modification et met à jour `k.json`, `d.bin` et `p/`.

L'appli se met à jour toute seule dès qu'elle a du réseau. Sans réseau, elle garde la dernière version.
