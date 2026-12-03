#!/usr/bin/env python3
"""Chiffre les données et les photos de l'appli Terrain CVC.

Usage : TCVC_CODE='code' python3 build.py <data.json> <dossier_photos> <dossier_sortie>
- data.json : données en clair (ne jamais publier)
- dossier_photos : JPEG nommés <id>.jpg (l'id est celui utilisé dans data.json)
- dossier_sortie : dépôt publié (reçoit k.json, d.bin, p/<id>.bin et p/<id>-t.bin)
Le sel est gardé d'un build à l'autre (k.json existant) pour ne pas changer la clé.
"""
import base64, hashlib, io, json, os, sys
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.pbkdf2 import PBKDF2HMAC
from cryptography.hazmat.primitives import hashes
from PIL import Image, ImageOps

ITER = 250000

def derive(code, salt):
    return PBKDF2HMAC(algorithm=hashes.SHA256(), length=32, salt=salt, iterations=ITER).derive(code.encode())

def enc(key, raw):
    iv = os.urandom(12)
    return iv + AESGCM(key).encrypt(iv, raw, None)

def main():
    code = os.environ["TCVC_CODE"]
    data_path, photos_dir, out = sys.argv[1:4]
    os.makedirs(os.path.join(out, "p"), exist_ok=True)
    kpath = os.path.join(out, "k.json")
    if os.path.exists(kpath):
        k = json.load(open(kpath))
        salt = base64.b64decode(k["salt"])
    else:
        salt = os.urandom(16)
    key = derive(code, salt)
    data = json.load(open(data_path))
    # Photos : version pleine (1600 px max) + vignette (360 px)
    photos = {}
    for f in sorted(os.listdir(photos_dir)):
        if not f.lower().endswith(".jpg"):
            continue
        pid = f[:-4]
        src = open(os.path.join(photos_dir, f), "rb").read()
        h = hashlib.sha256(src).hexdigest()[:12]
        photos[pid] = h
        full = os.path.join(out, "p", pid + ".bin")
        meta = os.path.join(out, "p", pid + ".sha")
        if os.path.exists(full) and os.path.exists(meta) and open(meta).read() == h:
            continue
        im = ImageOps.exif_transpose(Image.open(io.BytesIO(src))).convert("RGB")
        for suffix, size, q in (("", 1600, 82), ("-t", 360, 72)):
            c = im.copy(); c.thumbnail((size, size))
            b = io.BytesIO(); c.save(b, "JPEG", quality=q, optimize=True)
            open(os.path.join(out, "p", pid + suffix + ".bin"), "wb").write(enc(key, b.getvalue()))
        open(meta, "w").write(h)
    data["photos"] = photos
    raw = json.dumps(data, ensure_ascii=False).encode()
    open(os.path.join(out, "d.bin"), "wb").write(enc(key, raw))
    check = base64.b64encode(enc(key, b"terrain-cvc")).decode()
    json.dump({"salt": base64.b64encode(salt).decode(), "iter": ITER, "check": check,
               "maj": data.get("maj", ""), "rev": hashlib.sha256(raw).hexdigest()[:12]}, open(kpath, "w"))
    print("ok", len(photos), "photos,", len(raw), "octets de données")

main()
