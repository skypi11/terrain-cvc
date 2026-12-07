"""Sauvegarde chiffrée des sources (src/ + outils) dans le dépôt : outils/src.bin.
Sauvegarder : TCVC_CODE=... python3 sauvegarde.py save <dossier projet> <dossier app>
Restaurer   : TCVC_CODE=... python3 sauvegarde.py restore <dossier app> <dossier cible>
"""
import base64, io, json, os, sys, tarfile
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.pbkdf2 import PBKDF2HMAC
from cryptography.hazmat.primitives import hashes

def key_for(app):
    k = json.load(open(os.path.join(app, "k.json")))
    salt = base64.b64decode(k["salt"])
    return PBKDF2HMAC(algorithm=hashes.SHA256(), length=32, salt=salt, iterations=k["iter"]).derive(os.environ["TCVC_CODE"].encode())

def save(proj, app):
    b = io.BytesIO()
    with tarfile.open(fileobj=b, mode="w:gz") as t:
        for rel in ("src", "tools/build.py", "tools/decrypt.py", "tools/sauvegarde.py"):
            t.add(os.path.join(proj, rel), arcname=rel,
                  filter=lambda ti: None if "__pycache__" in ti.name or ti.name.endswith("data.json") or ti.name.endswith(".code") else ti)
    iv = os.urandom(12)
    out = os.path.join(app, "outils", "src.bin")
    open(out, "wb").write(iv + AESGCM(key_for(app)).encrypt(iv, b.getvalue(), None))
    print("ok", out, os.path.getsize(out), "octets")

def restore(app, dest):
    raw = open(os.path.join(app, "outils", "src.bin"), "rb").read()
    data = AESGCM(key_for(app)).decrypt(raw[:12], raw[12:], None)
    with tarfile.open(fileobj=io.BytesIO(data), mode="r:gz") as t:
        t.extractall(dest, filter="data")
    print("ok, sources dans", dest)

if __name__ == "__main__":
    {"save": save, "restore": restore}[sys.argv[1]](*sys.argv[2:4])
