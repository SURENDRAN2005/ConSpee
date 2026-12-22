"""ConSpee's single ASGI process. All inference happens in the browser."""

import hashlib, hmac, mimetypes, os, secrets, threading, time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import urlencode, urlsplit
from contextlib import asynccontextmanager
import httpx
from argon2 import PasswordHasher
from argon2.exceptions import VerificationError, InvalidHashError
from dotenv import load_dotenv
from fastapi import Depends, FastAPI, HTTPException, Query, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse, RedirectResponse
from fastapi.middleware.gzip import GZipMiddleware
from pymongo import MongoClient
from pymongo.errors import PyMongoError, DuplicateKeyError
from .schemas import (
    Credentials,
    Registration,
    Reset,
    Profile,
    Session,
    Check,
    Conversation,
    Speech,
)

ROOT = Path(__file__).resolve().parents[1]
STATIC = ROOT / "frontend" / "dist"
load_dotenv(ROOT / ".env")
PROD = os.getenv("APP_ENV") == "production" or bool(os.getenv("RENDER"))
SECRET = os.getenv("SESSION_SECRET") or secrets.token_hex(32)
COOKIE = "conspee_sid"
TTL = 14 * 86400
passwords = PasswordHasher(memory_cost=32768, time_cost=3, parallelism=1)
hash_slots = threading.BoundedSemaphore(2)
guard = threading.Lock()
attempts = {}
client = db = legacy = None
TABLES = {
    "speech": ("assessments/speech", "speech_assessments", Speech),
    "check": ("assessments/psychological", "psychological_assessments", Check),
    "practice": ("practice/sessions", "practice_sessions", Session),
    "chat": ("conversations", "conversations", Conversation),
}
now = lambda: datetime.now(timezone.utc)


def digest(value):
    return hmac.new(SECRET.encode(), value.encode(), "sha256").hexdigest()


def indices(database):
    database.users.create_index("email", unique=True)
    database.sessions.create_index("expiresAt", expireAfterSeconds=0)
    database.sessions.create_index("userId")
    for _, name, _ in TABLES.values():
        database[name].create_index([("userId", 1), ("id", 1)], unique=True)
        database[name].create_index([("userId", 1), ("at", -1)])
    database.conversations.create_index("expiresAt", expireAfterSeconds=0)


def database():
    global db, client, legacy
    if db is not None:
        return db
    with guard:
        if db is None:
            uri = os.getenv("MONGODB_URI")
            if not uri:
                raise HTTPException(
                    503, "Account sync needs a database. Guest practice is available."
                )
            if client is None:
                client = MongoClient(
                    uri,
                    serverSelectionTimeoutMS=6000,
                    socketTimeoutMS=12000,
                    maxPoolSize=10,
                )
            target = client[os.getenv("MONGODB_DB_NAME") or "conspee_db"]
            indices(target)
            old_name = (
                os.getenv("MONGODB_DB") or urlsplit(uri).path.strip("/") or "ConSpee"
            )
            if old_name != target.name:
                legacy = client[old_name]
            db = target
    return db


@asynccontextmanager
async def lifespan(app):
    yield
    if client is not None:
        client.close()


app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None, lifespan=lifespan)
app.add_middleware(GZipMiddleware, minimum_size=1200)


@app.exception_handler(RequestValidationError)
async def invalid(request, exc):
    return JSONResponse(
        {
            "detail": "Check the fields and try again. Use a valid email and at least 10 characters for a new password."
        },
        422,
    )


@app.exception_handler(PyMongoError)
async def unavailable(request, exc):
    return JSONResponse(
        {"detail": "Account service unavailable. Try syncing again shortly."}, 503
    )


@app.middleware("http")
async def security(request, call_next):
    api = request.url.path.startswith("/api/")
    if api and request.method not in {"GET", "HEAD"}:
        origin = request.headers.get("origin")
        if request.headers.get("sec-fetch-site") == "cross-site":
            return JSONResponse({"detail": "Open ConSpee directly to continue."}, 403)
        if (
            origin
            and urlsplit(origin).netloc.lower()
            != request.headers.get("host", "").lower()
        ) or request.headers.get("x-conspee") != "1":
            return JSONResponse({"detail": "Open ConSpee directly to continue."}, 403)
        size = request.headers.get(
            "content-length", "0" if request.method == "DELETE" else ""
        )
        if not size.isdigit() or int(size) > 32768:
            return JSONResponse({"detail": "Request too large."}, 413)
    res = await call_next(request)
    res.headers["Cache-Control"] = (
        "no-store"
        if api
        else (
            "public, max-age=31536000, immutable"
            if request.url.path.startswith("/assets/") and res.status_code == 200
            else "no-cache"
        )
    )
    res.headers["X-Content-Type-Options"] = "nosniff"
    res.headers["Referrer-Policy"] = "no-referrer"
    res.headers["Permissions-Policy"] = (
        "microphone=(self), xr-spatial-tracking=(self), camera=()"
    )
    res.headers["Content-Security-Policy"] = (
        "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; connect-src 'self' https://huggingface.co https://*.huggingface.co https://*.hf.co blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; frame-ancestors 'none'; object-src 'none'; base-uri 'self'"
    )
    return res


def throttle(request: Request):
    stamp = time.monotonic()
    key = request.client.host if request.client else "local"
    with guard:
        if len(attempts) > 4096:
            attempts.clear()
        hits = [t for t in attempts.get(key, []) if stamp - t < 60]
        if len(hits) >= 15:
            raise HTTPException(429, "Please wait one minute before trying again.")
        attempts[key] = hits + [stamp]


def session(token, user, response, request):
    value = secrets.token_urlsafe(32)
    db.sessions.delete_one({"_id": digest(request.cookies.get(COOKIE, ""))})
    db.sessions.insert_one(
        {
            "_id": digest(value),
            "userId": user["_id"],
            "expiresAt": now() + timedelta(seconds=TTL),
        }
    )
    response.set_cookie(
        COOKIE, value, max_age=TTL, httponly=True, secure=PROD, samesite="lax"
    )
    return {
        "id": str(user["_id"]),
        "name": user["name"],
        "email": user["email"],
        "code": token,
    }


def current(request: Request, conn=Depends(database)):
    sid = digest(request.cookies.get(COOKIE, ""))
    row = conn.sessions.find_one({"_id": sid, "expiresAt": {"$gt": now()}})
    user = row and conn.users.find_one({"_id": row["userId"]})
    if not user:
        raise HTTPException(401, "Sign in to sync your account.")
    if request.headers.get("x-account", str(user["_id"])) != str(user["_id"]):
        raise HTTPException(409, "The active account changed. Sign in again.")
    return user


def prior(email):
    if legacy is not None:
        return legacy.users.find_one({"email": email})


def verify(user, password):
    encoded = (user or {}).get("passwordHash") or ""
    try:
        if ":" in encoded:
            salt, expected = encoded.split(":")
            actual = hashlib.scrypt(
                password.encode(), salt=salt.encode(), n=16384, r=8, p=1, dklen=64
            )
            return hmac.compare_digest(actual.hex(), expected)
        if not encoded:
            passwords.hash(password)
            return False
        return passwords.verify(encoded, password)
    except (VerificationError, InvalidHashError, ValueError):
        return False


def insert(user):
    try:
        db.users.insert_one(user)
    except DuplicateKeyError:
        raise HTTPException(409, "This address already has an account. Try signing in.")


def recovery_digest(code):
    # High-entropy single-use recovery codes survive session signing-key rotation.
    return hashlib.sha256(("recovery:" + code).encode()).hexdigest()


def recovery():
    return secrets.token_hex(12)


@app.post("/api/auth/register", dependencies=[Depends(throttle), Depends(database)])
def register(data: Registration, request: Request, response: Response):
    email = data.email.lower()
    if prior(email):
        raise HTTPException(409, "This address already has an account. Try signing in.")
    code = recovery()
    with hash_slots:
        encoded = passwords.hash(data.password)
    user = dict(
        name=data.name.strip(),
        email=email,
        passwordHash=encoded,
        createdAt=now(),
        recovery=recovery_digest(code),
    )
    insert(user)
    return session(code, user, response, request)


@app.post("/api/auth/login", dependencies=[Depends(throttle), Depends(database)])
def login(data: Credentials, request: Request, response: Response):
    email = data.email.lower()
    active = db.users.find_one({"email": email})
    user = active or prior(email)
    code = None
    with hash_slots:
        if not verify(user, data.password):
            raise HTTPException(401, "Email or password did not match.")
        if not active or not user.get("recovery"):
            code = recovery()
            user.update(
                passwordHash=passwords.hash(data.password),
                recovery=recovery_digest(code),
            )
            db.users.replace_one({"_id": user["_id"]}, user, upsert=True)
    return session(code, user, response, request)


@app.post("/api/auth/reset", dependencies=[Depends(throttle), Depends(database)])
def reset(data: Reset, request: Request, response: Response):
    code = recovery()
    with hash_slots:
        encoded = passwords.hash(data.password)
    user = db.users.find_one_and_update(
        {"email": data.email.lower(), "recovery": recovery_digest(data.code.strip())},
        {"$set": {"passwordHash": encoded, "recovery": recovery_digest(code)}},
    )
    if not user:
        raise HTTPException(400, "Email or recovery code did not match.")
    db.sessions.delete_many({"userId": user["_id"]})
    return session(code, user, response, request)


@app.post("/api/auth/logout")
def logout(request: Request, response: Response, conn=Depends(database)):
    conn.sessions.delete_one({"_id": digest(request.cookies.get(COOKIE, ""))})
    response.delete_cookie(COOKIE)
    return {"ok": True}


@app.get("/health")
@app.get("/api/health")
def health():
    return {
        "ok": True,
        "service": "conspee-python",
        "revision": os.getenv("RENDER_GIT_COMMIT"),
        "google": bool(
            os.getenv("GOOGLE_CLIENT_ID") and os.getenv("GOOGLE_CLIENT_SECRET")
        ),
    }


@app.get("/api/auth/me")
@app.get("/api/users/me")
def me(user=Depends(current)):
    uid = user["_id"]
    profile = db.profiles.find_one({"_id": uid}, {"_id": 0}) or {}
    prefs = db.preferences.find_one({"_id": uid}, {"_id": 0}) or {}
    return {
        "id": str(uid),
        "name": user["name"],
        "email": user["email"],
        "prefs": prefs,
        "profile": profile,
        "legacy": user.get("data"),
    }


@app.patch("/api/users/me")
def update(data: Profile, user=Depends(current)):
    uid = user["_id"]
    db.users.update_one({"_id": uid}, {"$set": {"name": data.name.strip()}})
    db.profiles.replace_one(
        {"_id": uid}, data.model_dump(exclude={"name", "prefs"}), upsert=True
    )
    db.preferences.replace_one({"_id": uid}, data.prefs.model_dump(), upsert=True)
    if not data.prefs.remember:
        db.conversations.delete_many({"userId": uid})
    return {"ok": True}


@app.delete("/api/users/me")
def delete(request: Request, response: Response, user=Depends(current)):
    if request.headers.get("x-confirm-delete") != str(user["_id"]):
        raise HTTPException(400, "Confirm deletion first.")
    uid = user["_id"]
    for conn in [legacy, db]:
        if conn is None:
            continue
        conn.sessions.delete_many({"userId": uid})
        if conn is db:
            for _, name, _ in TABLES.values():
                conn[name].delete_many({"userId": uid})
            for name in ("profiles", "preferences", "progress_reports"):
                conn[name].delete_many({"_id": uid})
        conn.users.delete_one({"_id": uid, "email": user["email"]})
    response.delete_cookie(COOKIE)
    return {"ok": True}


def routes(kind, path, collection, model):
    url = "/api/" + path

    @app.get(url)
    def history(
        skip: int = Query(0, ge=0),
        limit: int = Query(50, ge=1, le=100),
        user=Depends(current),
    ):
        return list(
            db[collection]
            .find({"userId": user["_id"]}, {"_id": 0, "userId": 0, "expiresAt": 0})
            .sort([("at", -1), ("id", 1)])
            .skip(skip)
            .limit(limit)
        )

    @app.post(url)
    def save(data: model, user=Depends(current)):
        uid = user["_id"]
        prefs = db.preferences.find_one({"_id": uid}) or {}
        if not prefs.get("sync") or (kind == "chat" and not prefs.get("remember")):
            raise HTTPException(403, "Sync or conversation storage is turned off.")
        item = data.model_dump()
        if kind == "chat":
            item["expiresAt"] = now() + timedelta(days=30)
        db[collection].update_one(
            {"userId": uid, "id": data.id}, {"$setOnInsert": item}, upsert=True
        )
        return {"id": data.id}

    if kind == "practice":

        @app.patch(url + "/{item_id}")
        def revise(item_id: str, data: Session, user=Depends(current)):
            if data.id != item_id or not db.preferences.find_one(
                {"_id": user["_id"], "sync": True}
            ):
                raise HTTPException(403, "Check your session and sync settings.")
            result = db.practice_sessions.replace_one(
                {"userId": user["_id"], "id": item_id},
                dict(data.model_dump(), userId=user["_id"]),
            )
            if not result.matched_count:
                raise HTTPException(404, "Session missing.")
            return {"ok": True}


for key, args in TABLES.items():
    routes(key, *args)


@app.get("/api/progress/history")
def timeline(
    skip: int = Query(0, ge=0),
    limit: int = Query(50, ge=1, le=100),
    user=Depends(current),
):
    rows = []
    for kind, (_, name, _) in TABLES.items():
        for row in (
            db[name]
            .find({"userId": user["_id"]}, {"_id": 0, "userId": 0, "expiresAt": 0})
            .sort([("at", -1), ("id", 1)])
            .limit(skip + limit)
        ):
            rows.append(dict(row, kind=kind))
    return sorted(rows, key=lambda x: -x["at"])[skip : skip + limit]


@app.get("/api/progress/summary")
def summary(user=Depends(current)):
    uid = user["_id"]
    query = {"userId": uid, "completed": True}
    rooms = [
        db.practice_sessions.count_documents(dict(query, room=i)) for i in range(6)
    ]
    result = {
        "completed": sum(rooms),
        "scenarios": rooms,
        "assessments": db.speech_assessments.count_documents({"userId": uid}),
    }
    db.progress_reports.replace_one({"_id": uid}, result, upsert=True)
    return result


def google_config():
    if not health()["google"]:
        raise HTTPException(404, "Google sign-in unavailable.")
    return {
        "client_id": os.getenv("GOOGLE_CLIENT_ID"),
        "redirect_uri": os.getenv("GOOGLE_REDIRECT_URI")
        or "https://conspee.onrender.com/api/auth/google/callback",
    }


@app.get("/api/auth/google", dependencies=[Depends(throttle)])
def google():
    state = secrets.token_urlsafe(32)
    params = dict(
        google_config(), response_type="code", scope="openid email profile", state=state
    )
    resp = RedirectResponse(
        "https://accounts.google.com/o/oauth2/v2/auth?" + urlencode(params)
    )
    resp.set_cookie(
        "conspee_oauth",
        digest(state),
        httponly=True,
        secure=PROD,
        samesite="lax",
        max_age=600,
    )
    return resp


@app.get(
    "/api/auth/google/callback", dependencies=[Depends(database), Depends(throttle)]
)
def callback(request: Request, state: str, code: str):
    if not hmac.compare_digest(digest(state), request.cookies.get("conspee_oauth", "")):
        raise HTTPException(403, "Sign-in expired.")
    try:
        token = (
            httpx.post(
                "https://oauth2.googleapis.com/token",
                data=dict(
                    google_config(),
                    code=code,
                    client_secret=os.getenv("GOOGLE_CLIENT_SECRET"),
                    grant_type="authorization_code",
                ),
            )
            .raise_for_status()
            .json()["access_token"]
        )
        info = (
            httpx.get(
                "https://openidconnect.googleapis.com/v1/userinfo",
                headers={"Authorization": "Bearer " + token},
            )
            .raise_for_status()
            .json()
        )
        if info.get("email_verified") is not True:
            raise ValueError()
        email = info["email"].lower()
        active = db.users.find_one({"email": email})
        user = (
            active
            or prior(email)
            or dict(
                name=info.get("name", "Member")[:48],
                email=email,
                googleId=info["sub"],
                createdAt=now(),
            )
        )
        if user.get("googleId") != info["sub"]:
            raise ValueError()
        if not active:
            insert(user)
    except (httpx.HTTPError, ValueError, KeyError):
        return RedirectResponse("/?signin=retry")
    resp = RedirectResponse("/")
    resp.delete_cookie("conspee_oauth")
    session(None, user, resp, request)
    return resp


for ext, mime in {
    ".mjs": "text/javascript",
    ".js": "text/javascript",
    ".wasm": "application/wasm",
    ".webmanifest": "application/manifest+json",
    ".f16": "application/octet-stream",
    ".bin": "application/octet-stream",
    ".woff2": "font/woff2",
}.items():
    mimetypes.add_type(mime, ext)


@app.api_route("/{path:path}", methods=["GET", "HEAD"])
def spa(path: str):
    if path.split("/")[0] == "api":
        raise HTTPException(404, "Unknown API route.")
    file = (STATIC / path).resolve()
    if not file.is_relative_to(STATIC):
        raise HTTPException(404)
    if not file.is_file():
        if file.suffix or path.startswith(("assets/", "rooms/", "vendor/", "images/")):
            raise HTTPException(404)
        file = STATIC / "index.html"
    if not file.is_file():
        raise HTTPException(503, "Frontend needs a build.")
    return FileResponse(file)
