#!/usr/bin/env python3
"""Déchiffre les données de l'appli Terrain CVC (pour les mettre à jour).

Usage : TCVC_CODE='code' python3 decrypt.py <dossier_depot> <sortie>
Écrit <sortie>/data.json et <sortie>/photos/<id>.jpg (version pleine).
Ensuite : modifier data.json, ajouter des photos, puis relancer build.py.
"""
import base64, json, os, sys
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.pbkdf2 import PBKDF2HMAC
from cryptography.hazmat.primitives import hashes

repo, out = sys.argv[1:3]
k = json.load(open(os.path.join(repo, "k.json")))
key = PBKDF2HMAC(algorithm=hashes.SHA256(), length=32, salt=base64.b64decode(k["salt"]), iterations=k["iter"]).derive(os.environ["TCVC_CODE"].encode())
dec = lambda b: AESGCM(key).decrypt(b[:12], b[12:], None)
data = json.loads(dec(open(os.path.join(repo, "d.bin"), "rb").read()))
os.makedirs(os.path.join(out, "photos"), exist_ok=True)
for pid in data.get("photos", {}):
    open(os.path.join(out, "photos", pid + ".jpg"), "wb").write(dec(open(os.path.join(repo, "p", pid + ".bin"), "rb").read()))
data.pop("photos", None)
json.dump(data, open(os.path.join(out, "data.json"), "w"), ensure_ascii=False, indent=1)
print("ok", len(os.listdir(os.path.join(out, "photos"))), "photos")
