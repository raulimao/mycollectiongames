import hashlib
import http.server
import ipaddress
import json
import math
import os
import re
import socketserver
import threading
import time
import traceback
import urllib.error
import urllib.parse
import urllib.request
from collections import deque
from datetime import datetime
from pathlib import Path
from typing import Any

PROJECT_ROOT: Path = Path(__file__).resolve().parent


def load_dotenv_file(
    env_path: Path | str | None = None,
    *,
    override: bool = False,
) -> dict[str, str]:
    """Carrega variáveis de um arquivo .env local usando apenas stdlib (sem sobrescrever os.environ por padrão)."""
    target = Path(env_path) if env_path is not None else PROJECT_ROOT / ".env"
    loaded: dict[str, str] = {}
    if not target.is_file():
        return loaded

    try:
        raw_lines = target.read_text(encoding="utf-8").splitlines()
    except OSError as err:
        print(f"[SmartProxy] WARNING: Falha ao ler {target}: {err}")
        return loaded

    for line in raw_lines:
        stripped = line.strip()
        if not stripped or stripped.startswith("#"):
            continue
        if stripped.startswith("export "):
            stripped = stripped[7:].strip()
        if "=" not in stripped:
            continue
        key, raw_val = stripped.split("=", 1)
        key = key.strip()
        if not key:
            continue
        val = raw_val.strip()
        if len(val) >= 2 and val[0] == val[-1] and val[0] in ("'", '"'):
            val = val[1:-1]
        loaded[key] = val
        if override or key not in os.environ:
            os.environ[key] = val

    return loaded


# Carrega .env local (se existir) antes de ler variáveis de ambiente
load_dotenv_file()

PORT: int = int(os.environ.get("PORT", "5500"))
MAX_CACHE_SIZE: int = 500
MAX_PAYLOAD_SIZE: int = 65536  # 64 KB
MAX_BODY_SIZE: int = MAX_PAYLOAD_SIZE

DEFAULT_RATE_LIMIT_MAX_REQUESTS: int = 60
DEFAULT_RATE_LIMIT_WINDOW_SECONDS: int = 60
_RATE_LIMIT_MAX_TRACKED_IPS: int = 2000
_RATE_LIMIT_LOCK = threading.Lock()
_RATE_LIMIT_BUCKETS: dict[str, deque[float]] = {}

SECURITY_CSP: str = (
    "default-src 'self'; "
    "base-uri 'self'; "
    "object-src 'none'; "
    "frame-ancestors 'none'; "
    "script-src 'self' 'unsafe-inline' "
    "https://cdn.jsdelivr.net https://unpkg.com https://cdn.sheetjs.com "
    "https://www.youtube.com https://s.ytimg.com; "
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://cdnjs.cloudflare.com; "
    "font-src 'self' data: https://fonts.gstatic.com https://cdnjs.cloudflare.com; "
    "img-src 'self' data: blob: https:; "
    "media-src 'self' blob: https:; "
    "frame-src 'self' https://www.youtube.com https://www.youtube-nocookie.com "
    "https://media.rawg.io https://*.steamstatic.com; "
    "connect-src 'self' "
    "https://hyeeclvizibfzeemiqle.supabase.co wss://hyeeclvizibfzeemiqle.supabase.co "
    "https://api.rawg.io https://www.cheapshark.com "
    "https://api.mymemory.translated.net https://howlongtobeat.com "
    "https://cdn.jsdelivr.net http://localhost:5500 http://127.0.0.1:5500"
)
PIP_HOST_CSP: str = SECURITY_CSP.replace("frame-ancestors 'none';", "frame-ancestors 'self';")

YOUTUBE_CACHE: dict[str, tuple[list[dict[str, str]], float]] = {}
YOUTUBE_CACHE_TTL: int = 86400  # 24 horas

HLTB_CACHE: dict[str, tuple[list[dict[str, Any]], float]] = {}
HLTB_CACHE_TTL: int = 86400  # 24 horas

GAME_SEARCH_CACHE: dict[str, tuple[list[dict[str, Any]], float]] = {}
GAME_SEARCH_TTL: int = 3600  # 1 hora

GAME_DETAILS_CACHE: dict[str, tuple[dict[str, Any], float]] = {}
GAME_DETAILS_TTL: int = 86400  # 24 horas

GAME_DISCOVER_CACHE: dict[str, tuple[list[dict[str, Any]], float]] = {}
GAME_DISCOVER_TTL: int = 21600  # 6 horas
_DISCOVER_ALLOWED_ORDERINGS: frozenset[str] = frozenset(
    {
        "name",
        "-name",
        "released",
        "-released",
        "added",
        "-added",
        "created",
        "-created",
        "updated",
        "-updated",
        "rating",
        "-rating",
        "metacritic",
        "-metacritic",
    }
)

RAWG_FALLBACK_KEY: str = "b435fbadf8c24701adce7ef05814f0d6"
_RAWG_PLACEHOLDER_KEYS: frozenset[str] = frozenset({"your_rawg_api_key_here", ""})
_RAWG_KEY_WARNING_EMITTED: bool = False

ALLOWED_STATIC_FILES: frozenset[str] = frozenset(
    {
        "index.html",
        "tv-pip-host.html",
        "favicon.ico",
        "robots.txt",
        "manifest.json",
        "site.webmanifest",
    }
)
ALLOWED_STATIC_DIRS: frozenset[str] = frozenset(
    {
        "css",
        "js",
        "assets",
        "img",
        "images",
        "icons",
    }
)
ALLOWED_STATIC_EXTENSIONS: frozenset[str] = frozenset(
    {
        ".html",
        ".css",
        ".js",
        ".mjs",
        ".json",
        ".svg",
        ".png",
        ".jpg",
        ".jpeg",
        ".webp",
        ".gif",
        ".ico",
        ".woff",
        ".woff2",
        ".ttf",
        ".eot",
        ".txt",
        ".webmanifest",
        ".map",
    }
)

HLTB_AUTH_TOKEN: str | None = None
HLTB_AUTH_TOKEN_TIME: float = 0.0
HLTB_HEADERS: dict[str, str] = {
    "User-Agent": (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
        "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
    ),
    "Referer": "https://howlongtobeat.com/",
    "Origin": "https://howlongtobeat.com",
}


def _enforce_cache_limit(cache_dict: dict[str, Any], max_size: int = MAX_CACHE_SIZE) -> None:
    """Evita vazamento de memória expurgando o elemento mais antigo se exceder max_size."""
    if len(cache_dict) >= max_size:
        try:
            oldest_key = next(iter(cache_dict))
            cache_dict.pop(oldest_key, None)
        except (StopIteration, RuntimeError):
            return


def _sanitize_query(query: str, max_length: int = 120) -> str:
    """Sanitiza strings de busca contra payloads abusivos e limita tamanho."""
    if not query:
        return ""
    clean = re.sub(r"[\r\n\t\x00-\x1f]", " ", str(query)).strip()
    return clean[:max_length]


def _safe_https_urlopen(req: urllib.request.Request, timeout: float) -> Any:
    """Executa urllib.request.urlopen apenas para URLs explicitamente validadas com esquema https://."""
    parsed = urllib.parse.urlsplit(req.full_url)
    if parsed.scheme != "https" or not parsed.netloc:
        raise ValueError(f"Blocked non-HTTPS upstream URL: {parsed.scheme}")
    # Esquema validado estritamente como https:// acima (mitiga B310 / CWE-22)
    return urllib.request.urlopen(req, timeout=timeout)  # nosec B310


def reset_rate_limiter() -> None:
    """Limpa o estado do rate-limiter em memória (uso determinístico em testes)."""
    with _RATE_LIMIT_LOCK:
        _RATE_LIMIT_BUCKETS.clear()


def _get_rate_limit_config() -> tuple[int, int]:
    try:
        max_req = max(
            1,
            int(os.environ.get("RATE_LIMIT_MAX_REQUESTS", str(DEFAULT_RATE_LIMIT_MAX_REQUESTS))),
        )
    except (ValueError, TypeError):
        max_req = DEFAULT_RATE_LIMIT_MAX_REQUESTS

    try:
        window_sec = max(
            1,
            int(
                os.environ.get(
                    "RATE_LIMIT_WINDOW_SECONDS", str(DEFAULT_RATE_LIMIT_WINDOW_SECONDS)
                )
            ),
        )
    except (ValueError, TypeError):
        window_sec = DEFAULT_RATE_LIMIT_WINDOW_SECONDS

    return max_req, window_sec


def get_client_ip(headers: Any, client_address: tuple[Any, ...] | None) -> str:
    """Resolve IP real do cliente priorizando o primeiro IP válido em X-Forwarded-For."""
    if headers is not None:
        xff = str(headers.get("X-Forwarded-For") or "").strip()
        if xff:
            first_hop = xff.split(",", 1)[0].strip()
            try:
                return str(ipaddress.ip_address(first_hop))
            except ValueError:
                pass
    if client_address and len(client_address) > 0:
        return str(client_address[0])
    return "unknown"


def check_rate_limit(client_ip: str, now: float | None = None) -> tuple[bool, int]:
    """Aplica janela deslizante thread-safe por IP; retorna (permitido, retry_after_segundos)."""
    max_requests, window_seconds = _get_rate_limit_config()
    current_time = time.monotonic() if now is None else now
    cutoff = current_time - window_seconds

    with _RATE_LIMIT_LOCK:
        if len(_RATE_LIMIT_BUCKETS) > _RATE_LIMIT_MAX_TRACKED_IPS:
            stale_ips = [
                ip for ip, ts_q in _RATE_LIMIT_BUCKETS.items() if not ts_q or ts_q[-1] <= cutoff
            ]
            for ip in stale_ips:
                _RATE_LIMIT_BUCKETS.pop(ip, None)

        bucket = _RATE_LIMIT_BUCKETS.get(client_ip)
        if bucket is None:
            bucket = deque()
            _RATE_LIMIT_BUCKETS[client_ip] = bucket

        while bucket and bucket[0] <= cutoff:
            bucket.popleft()

        if len(bucket) >= max_requests:
            retry_after = max(1, math.ceil(window_seconds - (current_time - bucket[0])))
            return False, retry_after

        bucket.append(current_time)
        return True, 0


def _normalize_host_netloc(raw_host: str | None) -> str:
    if not raw_host:
        return ""
    first = str(raw_host).split(",", 1)[0].strip().lower()
    if first.endswith(":80"):
        return first[:-3]
    if first.endswith(":443"):
        return first[:-4]
    return first


def is_origin_allowed(
    origin: str | None,
    host_header: str | None = None,
    forwarded_host: str | None = None,
) -> bool:
    """Valida Origin contra same-origin, localhost/127.0.0.1 e ALLOWED_ORIGINS (anti-open-proxy)."""
    clean_origin = str(origin or "").strip()
    if not clean_origin:
        return True

    parsed = urllib.parse.urlsplit(clean_origin)
    scheme = parsed.scheme.lower()
    if scheme not in ("http", "https") or not parsed.netloc:
        return False

    hostname = (parsed.hostname or "").lower()
    if hostname in ("localhost", "127.0.0.1"):
        return True

    origin_netloc = _normalize_host_netloc(parsed.netloc)
    allowed_hosts = {
        h
        for h in (_normalize_host_netloc(host_header), _normalize_host_netloc(forwarded_host))
        if h
    }
    if origin_netloc and origin_netloc in allowed_hosts:
        return True

    normalized_origin = f"{scheme}://{parsed.netloc}".lower().rstrip("/")
    raw_allowed = os.environ.get("ALLOWED_ORIGINS", "")
    configured_origins = {
        entry.strip().lower().rstrip("/") for entry in raw_allowed.split(",") if entry.strip()
    }
    return normalized_origin in configured_origins


def get_rawg_api_key(request_key: str | None = None) -> str:
    """
    Resolve a chave RAWG priorizando os.environ['RAWG_API_KEY'].
    Emite aviso caso a variável de ambiente não esteja configurada e recorre ao fallback.
    """
    global _RAWG_KEY_WARNING_EMITTED

    env_key = _sanitize_query(os.environ.get("RAWG_API_KEY", ""), 64)
    if env_key and env_key.lower() not in _RAWG_PLACEHOLDER_KEYS:
        return env_key

    if not _RAWG_KEY_WARNING_EMITTED:
        print(
            "[SmartProxy] WARNING: Variável de ambiente RAWG_API_KEY não configurada "
            "(verifique seu .env); usando chave fallback."
        )
        _RAWG_KEY_WARNING_EMITTED = True

    req_clean = _sanitize_query(request_key or "", 64)
    if req_clean and req_clean.lower() not in _RAWG_PLACEHOLDER_KEYS:
        return req_clean

    return RAWG_FALLBACK_KEY


def resolve_allowed_static_path(
    raw_url_path: str,
    root_dir: Path = PROJECT_ROOT,
) -> tuple[bool, Path | None]:
    """
    Valida uma rota estática contra whitelist explícita e proteção anti-traversal.
    Retorna (True, Path) se permitida pela whitelist, ou (False, None) se proibida.
    """
    if not raw_url_path or "\x00" in raw_url_path:
        return False, None

    url_path = urllib.parse.urlsplit(raw_url_path).path

    # Decodifica até 2 níveis para neutralizar double-encoding (%252e%252e) e backslashes
    decoded = url_path
    for _ in range(2):
        if "\\" in decoded or "\x00" in decoded:
            return False, None
        next_decoded = urllib.parse.unquote(decoded)
        if next_decoded == decoded:
            break
        decoded = next_decoded

    if "\\" in decoded or "\x00" in decoded:
        return False, None

    # Normaliza raiz para index.html
    rel = "index.html" if decoded in ("", "/") else decoded.lstrip("/")
    if not rel or rel.endswith("/"):
        return False, None

    parts = rel.split("/")
    for part in parts:
        # Bloqueia segmentos vazios (//), traversal (..) e qualquer arquivo/pasta oculto (.*)
        if not part or part in (".", "..") or part.startswith("."):
            return False, None

    if len(parts) == 1:
        if parts[0] not in ALLOWED_STATIC_FILES:
            return False, None
    else:
        if parts[0] not in ALLOWED_STATIC_DIRS:
            return False, None
        ext = Path(parts[-1]).suffix.lower()
        if ext not in ALLOWED_STATIC_EXTENSIONS:
            return False, None

    resolved_root = root_dir.resolve()
    try:
        candidate = resolved_root.joinpath(*parts).resolve()
    except OSError:
        return False, None

    if not candidate.is_relative_to(resolved_root):
        return False, None

    return True, candidate


def format_hltb_result(game: Any) -> dict[str, Any]:
    """Adapter compatível retroativo para objetos do tipo HowLongToBeatEntry."""
    try:
        main = getattr(game, "main_story", 0)
        extra = getattr(game, "main_extra", 0)
        comp = getattr(game, "completionist", 0)

        main_val = float(main) if (main and str(main).replace(".", "", 1).isdigit()) else 0.0
        extra_val = float(extra) if (extra and str(extra).replace(".", "", 1).isdigit()) else 0.0
        comp_val = float(comp) if (comp and str(comp).replace(".", "", 1).isdigit()) else 0.0

        return {
            "game_name": str(getattr(game, "game_name", "") or ""),
            "game_image": str(
                getattr(game, "game_image_url", "") or getattr(game, "game_image", "") or ""
            ),
            "comp_main": int(main_val * 3600),
            "comp_plus": int(extra_val * 3600),
            "comp_100": int(comp_val * 3600),
        }
    except (ValueError, TypeError, AttributeError) as err:
        print(f"[SmartProxy] Error in format_hltb_result: {err}")
        return {
            "game_name": str(getattr(game, "game_name", "") or "Unknown"),
            "game_image": "",
            "comp_main": 0,
            "comp_plus": 0,
            "comp_100": 0,
        }


def get_hltb_token() -> str | None:
    """Obtém ou renova o token x-auth-token oficial do HowLongToBeat com cache de 10 minutos."""
    global HLTB_AUTH_TOKEN, HLTB_AUTH_TOKEN_TIME
    now: float = time.time()
    if HLTB_AUTH_TOKEN and (now - HLTB_AUTH_TOKEN_TIME < 600.0):
        return HLTB_AUTH_TOKEN

    try:
        init_url: str = f"https://howlongtobeat.com/api/search/site/init?t={int(now * 1000)}"
        req = urllib.request.Request(init_url, headers=HLTB_HEADERS)
        with _safe_https_urlopen(req, timeout=4) as resp:
            data: dict[str, Any] = json.loads(resp.read().decode("utf-8", errors="ignore"))
            token = data.get("token")
            if token:
                HLTB_AUTH_TOKEN = str(token)
                HLTB_AUTH_TOKEN_TIME = now
                return HLTB_AUTH_TOKEN
    except (urllib.error.URLError, TimeoutError, OSError, json.JSONDecodeError, ValueError) as err:
        print(f"[SmartProxy] HLTB Token Init Error: {err}")

    return None


def fetch_hltb_direct(query_name: str) -> list[dict[str, Any]]:
    """Consulta diretamente a API oficial do HowLongToBeat com autenticação de sessão."""
    sanitized = _sanitize_query(query_name)
    if not sanitized:
        return []

    token: str | None = get_hltb_token()
    if not token:
        return []

    try:
        search_url: str = "https://howlongtobeat.com/api/search/site"
        payload: dict[str, Any] = {
            "searchType": "games",
            "searchTerms": [sanitized],
            "searchPage": 1,
            "size": 8,
            "searchOptions": {
                "games": {
                    "userId": 0,
                    "platform": "",
                    "sortCategory": "popular",
                    "rangeCategory": "main",
                    "rangeTime": {"min": None, "max": None},
                    "gameplay": {"perspective": "", "flow": "", "genre": ""},
                    "modifier": "",
                },
                "users": {"sortCategory": "postcount"},
                "filter": "",
                "sort": 0,
                "randomizer": 0,
            },
            "useCache": True,
        }

        post_headers: dict[str, str] = {
            **HLTB_HEADERS,
            "Content-Type": "application/json",
            "x-auth-token": token,
        }

        post_data: bytes = json.dumps(payload).encode("utf-8")
        req = urllib.request.Request(
            search_url, data=post_data, headers=post_headers, method="POST"
        )

        with _safe_https_urlopen(req, timeout=4) as resp:
            data: dict[str, Any] = json.loads(resp.read().decode("utf-8", errors="ignore"))
            items: list[dict[str, Any]] = data.get("data") or []
            results: list[dict[str, Any]] = []

            for item in items:
                name: str = str(item.get("game_name") or "").strip()
                if not name:
                    continue
                c_main: int = int(item.get("comp_main") or 0)
                c_plus: int = int(item.get("comp_plus") or 0)
                c_100: int = int(item.get("comp_100") or 0)
                if c_main > 0 or c_plus > 0 or c_100 > 0:
                    results.append(
                        {
                            "game_name": name,
                            "game_image": str(item.get("game_image") or ""),
                            "comp_main": c_main,
                            "comp_plus": c_plus,
                            "comp_100": c_100,
                        }
                    )
            return results

    except (
        urllib.error.URLError,
        TimeoutError,
        OSError,
        json.JSONDecodeError,
        ValueError,
        TypeError,
    ) as search_err:
        print(f"[SmartProxy] HLTB Direct Search Error for '{sanitized}': {search_err}")
        return []


def estimate_hours_from_rawg_item(item: dict[str, Any]) -> tuple[int, int, int]:
    """Calcula estimativas (Main, Main+Extras, Completionist) a partir do playtime e gênero do RAWG."""
    raw_playtime: int = int(item.get("playtime") or 0)
    genres: list[str] = [
        str(g.get("name", "")).lower()
        for g in (item.get("genres") or [])
        if isinstance(g, dict)
    ]

    if raw_playtime > 0:
        main_h: int = max(2, raw_playtime)
    elif any("rpg" in g or "role-playing" in g for g in genres):
        main_h = 38
    elif any("strategy" in g or "simulation" in g for g in genres):
        main_h = 24
    elif any("adventure" in g or "action" in g for g in genres):
        main_h = 14
    else:
        main_h = 10

    extra_h: int = max(main_h + 2, round(main_h * 1.45))
    comp_h: int = max(extra_h + 4, round(main_h * 2.15))
    return main_h * 3600, extra_h * 3600, comp_h * 3600


def fetch_rawg_hltb_fallback(query_name: str) -> list[dict[str, Any]]:
    """Consulta a API do RAWG como fallback resiliente com timeout rápido (2s)."""
    sanitized = _sanitize_query(query_name)
    if not sanitized:
        return []
    try:
        encoded: str = urllib.parse.quote(sanitized)
        rawg_key = get_rawg_api_key()
        url: str = f"https://api.rawg.io/api/games?key={rawg_key}&search={encoded}&page_size=6"
        req = urllib.request.Request(
            url,
            headers={"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)"},
        )
        with _safe_https_urlopen(req, timeout=2) as res:
            payload: dict[str, Any] = json.loads(res.read().decode("utf-8", errors="ignore"))

        items: list[dict[str, Any]] = payload.get("results") or []
        fallback_list: list[dict[str, Any]] = []
        for item in items:
            name: str = str(item.get("name") or "").strip()
            if not name:
                continue
            c_main, c_plus, c_100 = estimate_hours_from_rawg_item(item)
            fallback_list.append(
                {
                    "game_name": name,
                    "game_image": str(item.get("background_image") or ""),
                    "comp_main": c_main,
                    "comp_plus": c_plus,
                    "comp_100": c_100,
                }
            )
        return fallback_list
    except (
        urllib.error.URLError,
        TimeoutError,
        OSError,
        json.JSONDecodeError,
        ValueError,
        TypeError,
    ) as fallback_err:
        print(f"[SmartProxy] RAWG Fallback Error for '{sanitized}': {fallback_err}")
        return []


def search_hltb_resilient(query_name: str) -> list[dict[str, Any]]:
    """Pipeline de busca HLTB de duas camadas: Oficial Direto -> Smart Fallback RAWG."""
    sanitized = _sanitize_query(query_name)
    norm_key: str = sanitized.lower()
    if not norm_key:
        return []

    now: float = time.time()
    cached = HLTB_CACHE.get(norm_key)
    if cached:
        cached_data, exp = cached
        if now < exp and cached_data:
            return cached_data
        HLTB_CACHE.pop(norm_key, None)

    formatted_results: list[dict[str, Any]] = fetch_hltb_direct(sanitized)

    if not formatted_results:
        formatted_results = fetch_rawg_hltb_fallback(sanitized)

    if formatted_results:
        _enforce_cache_limit(HLTB_CACHE)
        HLTB_CACHE[norm_key] = (formatted_results, now + HLTB_CACHE_TTL)

    return formatted_results


def search_games_hybrid(query: str, rawg_key: str | None = None) -> list[dict[str, Any]]:
    """
    Busca híbrida ultra-resiliente de jogos:
    1. Tenta RAWG (timeout curto de 2.5s) se estiver online.
    2. Fallback instantâneo na Steam Store Search (PC) + HLTB Direct (Consoles/Nintendo/PlayStation).
    """
    sanitized = _sanitize_query(query)
    norm_key = sanitized.lower()
    if not norm_key:
        return []

    now = time.time()
    cached = GAME_SEARCH_CACHE.get(norm_key)
    if cached:
        c_data, exp = cached
        if now < exp and c_data:
            return c_data
        GAME_SEARCH_CACHE.pop(norm_key, None)

    results: list[dict[str, Any]] = []

    # Camada 1: RAWG direto (rápido, se responder em até 2.5s)
    try:
        clean_key = get_rawg_api_key(rawg_key)
        rawg_url = (
            f"https://api.rawg.io/api/games?key={clean_key}"
            f"&search={urllib.parse.quote(sanitized)}&page_size=10"
        )
        req = urllib.request.Request(rawg_url, headers={"User-Agent": "Mozilla/5.0"})
        with _safe_https_urlopen(req, timeout=2.5) as res:
            rawg_data = json.loads(res.read().decode("utf-8", errors="ignore"))
            rawg_items = rawg_data.get("results") or []
            if rawg_items:
                results = rawg_items
    except (urllib.error.URLError, TimeoutError, OSError, json.JSONDecodeError, ValueError) as err:
        print(f"[SmartProxy] RAWG primary search fallback triggered for '{sanitized}': {err}")

    # Camada 2: Fallback híbrido Steam + HLTB (se RAWG estiver fora/lento)
    if not results:
        # 2a. Steam Store Search (Títulos multiplataforma e PC)
        try:
            steam_url = (
                "https://store.steampowered.com/api/storesearch/"
                f"?term={urllib.parse.quote(sanitized)}&l=portuguese&cc=BR"
            )
            req_steam = urllib.request.Request(steam_url, headers={"User-Agent": "Mozilla/5.0"})
            with _safe_https_urlopen(req_steam, timeout=4) as s_res:
                s_data = json.loads(s_res.read().decode("utf-8", errors="ignore"))
                s_items = s_data.get("items") or []
                for it in s_items[:8]:
                    app_id = it.get("id")
                    platforms = [
                        {"platform": {"name": p.capitalize()}}
                        for p, has in (it.get("platforms") or {}).items()
                        if has
                    ]
                    results.append(
                        {
                            "id": app_id,
                            "name": it.get("name"),
                            "background_image": (
                                "https://shared.akamai.steamstatic.com/store_item_assets/"
                                f"steam/apps/{app_id}/header.jpg"
                            ),
                            "metacritic": int(it.get("metascore")) if it.get("metascore") else None,
                            "platforms": platforms,
                            "genres": [],
                            "tags": [],
                        }
                    )
        except (
            urllib.error.URLError,
            TimeoutError,
            OSError,
            json.JSONDecodeError,
            ValueError,
            TypeError,
        ) as steam_err:
            print(f"[SmartProxy] Steam search error: {steam_err}")

        # 2b. HLTB Direct (Cobre exclusivos de consoles, Nintendo Switch, etc.)
        try:
            hltb_matches = fetch_hltb_direct(sanitized)
            for h in hltb_matches[:6]:
                g_name = h.get("game_name", "")
                if not any(str(r.get("name", "")).lower() == g_name.lower() for r in results):
                    img = h.get("game_image") or ""
                    if img and not img.startswith("http"):
                        img = f"https://howlongtobeat.com/games/{img}"
                    det_id = f"hltb_{hashlib.sha256(g_name.encode('utf-8')).hexdigest()[:10]}"
                    results.append(
                        {
                            "id": det_id,
                            "name": g_name,
                            "background_image": img,
                            "metacritic": None,
                            "platforms": [],
                            "genres": [],
                            "tags": [],
                        }
                    )
        except (OSError, ValueError, TypeError) as hltb_err:
            print(f"[SmartProxy] HLTB search fallback error: {hltb_err}")

    if results:
        _enforce_cache_limit(GAME_SEARCH_CACHE)
        GAME_SEARCH_CACHE[norm_key] = (results, now + GAME_SEARCH_TTL)

    return results


def get_game_details_hybrid(
    game_name: str,
    rawg_key: str | None = None,
) -> dict[str, Any] | None:
    """
    Obtém detalhes do jogo (descrição, screenshots, trailers, metacritic):
    1. Tenta RAWG (timeout 2.5s).
    2. Fallback na Steam (appdetails) + trailers/screenshots.
    """
    sanitized = _sanitize_query(game_name)
    norm_key = sanitized.lower()
    if not norm_key:
        return None

    now = time.time()
    cached = GAME_DETAILS_CACHE.get(norm_key)
    if cached:
        c_data, exp = cached
        if now < exp and c_data:
            return c_data
        GAME_DETAILS_CACHE.pop(norm_key, None)

    # 1. Tenta RAWG rápido
    try:
        clean_key = get_rawg_api_key(rawg_key)
        rawg_url = (
            f"https://api.rawg.io/api/games?key={clean_key}"
            f"&search={urllib.parse.quote(sanitized)}&page_size=1"
        )
        req = urllib.request.Request(rawg_url, headers={"User-Agent": "Mozilla/5.0"})
        with _safe_https_urlopen(req, timeout=2.5) as res:
            data = json.loads(res.read().decode("utf-8", errors="ignore"))
            results = data.get("results") or []
            if results:
                first_hit = results[0]
                game_id = first_hit.get("id")
                search_shots = first_hit.get("short_screenshots") or []
                det_url = f"https://api.rawg.io/api/games/{game_id}?key={clean_key}"
                mov_url = f"https://api.rawg.io/api/games/{game_id}/movies?key={clean_key}"
                shots_url = (
                    f"https://api.rawg.io/api/games/{game_id}/screenshots"
                    f"?key={clean_key}&page_size=12"
                )
                req_d = urllib.request.Request(det_url, headers={"User-Agent": "Mozilla/5.0"})
                req_m = urllib.request.Request(mov_url, headers={"User-Agent": "Mozilla/5.0"})
                with (
                    _safe_https_urlopen(req_d, timeout=2.5) as rd,
                    _safe_https_urlopen(req_m, timeout=2.5) as rm,
                ):
                    full_d = json.loads(rd.read().decode("utf-8", errors="ignore"))
                    movies_d = json.loads(rm.read().decode("utf-8", errors="ignore"))
                    full_d["trailers"] = movies_d.get("results") or []

                api_shots: list[dict[str, Any]] = []
                try:
                    req_s = urllib.request.Request(
                        shots_url, headers={"User-Agent": "Mozilla/5.0"}
                    )
                    with _safe_https_urlopen(req_s, timeout=2.5) as rs:
                        shots_d = json.loads(rs.read().decode("utf-8", errors="ignore"))
                        api_shots = shots_d.get("results") or []
                except (
                    urllib.error.URLError,
                    TimeoutError,
                    OSError,
                    json.JSONDecodeError,
                    ValueError,
                ):
                    api_shots = []

                merged_urls: list[str] = []
                seen_urls: set[str] = set()
                for item in (*api_shots, *search_shots):
                    img_url = item.get("image") if isinstance(item, dict) else None
                    if isinstance(img_url, str) and img_url and img_url not in seen_urls:
                        seen_urls.add(img_url)
                        merged_urls.append(img_url)
                for extra_key in ("background_image_additional", "background_image"):
                    extra_url = full_d.get(extra_key)
                    if isinstance(extra_url, str) and extra_url and extra_url not in seen_urls:
                        seen_urls.add(extra_url)
                        merged_urls.append(extra_url)

                merged_shots = [{"image": u} for u in merged_urls]
                full_d["short_screenshots"] = merged_shots
                full_d["screenshots"] = merged_shots

                _enforce_cache_limit(GAME_DETAILS_CACHE)
                GAME_DETAILS_CACHE[norm_key] = (full_d, now + GAME_DETAILS_TTL)
                return full_d
    except (urllib.error.URLError, TimeoutError, OSError, json.JSONDecodeError, ValueError) as err:
        print(f"[SmartProxy] RAWG details fallback triggered for '{sanitized}': {err}")

    # 2. Fallback na Steam
    try:
        search_url = (
            "https://store.steampowered.com/api/storesearch/"
            f"?term={urllib.parse.quote(sanitized)}&l=portuguese&cc=BR"
        )
        req_s = urllib.request.Request(search_url, headers={"User-Agent": "Mozilla/5.0"})
        with _safe_https_urlopen(req_s, timeout=4) as s_res:
            s_items = json.loads(s_res.read().decode("utf-8", errors="ignore")).get("items") or []
        if s_items:
            app_id = s_items[0].get("id")
            det_url = f"https://store.steampowered.com/api/appdetails?appids={app_id}&l=portuguese"
            req_d = urllib.request.Request(det_url, headers={"User-Agent": "Mozilla/5.0"})
            with _safe_https_urlopen(req_d, timeout=4) as d_res:
                app_data = (
                    json.loads(d_res.read().decode("utf-8", errors="ignore"))
                    .get(str(app_id), {})
                    .get("data", {})
                )
            if app_data:
                screenshots = [
                    {"image": s.get("path_full")} for s in app_data.get("screenshots", [])
                ]
                movies = [
                    {"data": {"max": m.get("mp4", {}).get("max")}}
                    for m in app_data.get("movies", [])
                ]
                genres = [{"name": g.get("description")} for g in app_data.get("genres", [])]
                full_res = {
                    "id": app_id,
                    "name": app_data.get("name"),
                    "description_raw": (
                        app_data.get("short_description")
                        or app_data.get("about_the_game")
                        or "Sem descrição."
                    ),
                    "background_image": app_data.get("header_image"),
                    "metacritic": app_data.get("metacritic", {}).get("score"),
                    "genres": genres,
                    "short_screenshots": screenshots,
                    "movies": movies,
                    "trailers": movies,
                }
                _enforce_cache_limit(GAME_DETAILS_CACHE)
                GAME_DETAILS_CACHE[norm_key] = (full_res, now + GAME_DETAILS_TTL)
                return full_res
    except (
        urllib.error.URLError,
        TimeoutError,
        OSError,
        json.JSONDecodeError,
        ValueError,
        TypeError,
    ) as steam_err:
        print(f"[SmartProxy] Steam details error: {steam_err}")

    return None


def _sanitize_discover_params(raw_params: dict[str, Any]) -> dict[str, str]:
    """Aplica whitelist estrita aos parâmetros aceitos por POST /proxy/rawg/discover."""
    clean: dict[str, str] = {}

    raw_platforms = raw_params.get("platforms")
    if raw_platforms is not None and str(raw_platforms).strip():
        ids = [tok for tok in re.sub(r"[^0-9,]", "", str(raw_platforms)).split(",") if tok]
        if ids:
            clean["platforms"] = ",".join(dict.fromkeys(ids[:12]))

    raw_genres = raw_params.get("genres")
    if raw_genres is not None and str(raw_genres).strip():
        slugs = [
            tok for tok in re.sub(r"[^a-z0-9,-]", "", str(raw_genres).lower()).split(",") if tok
        ]
        if slugs:
            clean["genres"] = ",".join(dict.fromkeys(slugs[:6]))

    raw_ordering = raw_params.get("ordering")
    if raw_ordering is not None:
        ordering = str(raw_ordering).strip().lower()
        if ordering in _DISCOVER_ALLOWED_ORDERINGS:
            clean["ordering"] = ordering

    raw_metacritic = raw_params.get("metacritic")
    if raw_metacritic is not None:
        meta = str(raw_metacritic).strip()
        if re.fullmatch(r"\d{1,3},\d{1,3}", meta):
            clean["metacritic"] = meta

    raw_dates = raw_params.get("dates")
    if raw_dates is not None:
        dates_str = str(raw_dates).strip()
        if re.fullmatch(r"\d{4}-\d{2}-\d{2},\d{4}-\d{2}-\d{2}", dates_str):
            start_s, end_s = dates_str.split(",", 1)
            try:
                datetime.strptime(start_s, "%Y-%m-%d")
                datetime.strptime(end_s, "%Y-%m-%d")
                clean["dates"] = dates_str
            except ValueError:
                pass

    raw_tags = raw_params.get("tags")
    if raw_tags is not None:
        tags_str = str(raw_tags).strip()
        if re.fullmatch(r"[a-z0-9,-]{1,120}", tags_str):
            tokens = [tok for tok in tags_str.split(",") if tok]
            if tokens:
                clean["tags"] = ",".join(dict.fromkeys(tokens[:8]))

    raw_exclude_additions = raw_params.get("exclude_additions")
    if isinstance(raw_exclude_additions, bool):
        clean["exclude_additions"] = "true" if raw_exclude_additions else "false"
    elif isinstance(raw_exclude_additions, str):
        norm_bool = raw_exclude_additions.strip().lower()
        if norm_bool in ("true", "false"):
            clean["exclude_additions"] = norm_bool

    raw_page = raw_params.get("page")
    if raw_page is not None:
        try:
            page_int = int(raw_page)
            if 1 <= page_int <= 100:
                clean["page"] = str(page_int)
        except (ValueError, TypeError):
            pass

    page_size = 40
    raw_page_size = raw_params.get("page_size")
    if raw_page_size is not None:
        try:
            page_size = max(1, min(40, int(raw_page_size)))
        except (ValueError, TypeError):
            page_size = 40
    clean["page_size"] = str(page_size)

    return clean


def discover_games_rawg(raw_params: dict[str, Any]) -> list[dict[str, Any]]:
    """Consulta descoberta RAWG via servidor usando apenas parâmetros da whitelist e cache de 6h."""
    clean_params = _sanitize_discover_params(raw_params)
    cache_key = urllib.parse.urlencode(sorted(clean_params.items()))

    now = time.time()
    cached = GAME_DISCOVER_CACHE.get(cache_key)
    if cached:
        cached_results, expiry = cached
        if now < expiry:
            return cached_results
        GAME_DISCOVER_CACHE.pop(cache_key, None)

    query_params = {"key": get_rawg_api_key(), **clean_params}
    rawg_url = f"https://api.rawg.io/api/games?{urllib.parse.urlencode(query_params)}"
    req = urllib.request.Request(rawg_url, headers={"User-Agent": "Mozilla/5.0"})
    with _safe_https_urlopen(req, timeout=6) as res:
        payload: dict[str, Any] = json.loads(res.read().decode("utf-8", errors="ignore"))

    results: list[dict[str, Any]] = payload.get("results") or []
    _enforce_cache_limit(GAME_DISCOVER_CACHE)
    GAME_DISCOVER_CACHE[cache_key] = (results, now + GAME_DISCOVER_TTL)
    return results


_YT_ID_RE = r"[a-zA-Z0-9_-]{11}"
_YT_SHORTS_PATTERNS = (
    re.compile(rf"(?:/|\\/)shorts(?:/|\\/)({_YT_ID_RE})"),
    re.compile(rf'"reelWatchEndpoint"\s*:\s*\{{[^}}]{{0,400}}"videoId"\s*:\s*"({_YT_ID_RE})"'),
    re.compile(rf'"reelItemRenderer"\s*:\s*\{{[^}}]{{0,600}}"videoId"\s*:\s*"({_YT_ID_RE})"'),
    re.compile(rf'"shortsLockupViewModel"\s*:\s*\{{.{{0,1200}}?"videoId"\s*:\s*"({_YT_ID_RE})"'),
    re.compile(rf'"entityId"\s*:\s*"shorts-shelf-item-({_YT_ID_RE})"'),
)
_YT_VIDEO_RENDERER_RE = re.compile(rf'"videoRenderer"\s*:\s*\{{\s*"videoId"\s*:\s*"({_YT_ID_RE})"')
_YT_WATCH_URL_RE = re.compile(rf'/watch\?v=({_YT_ID_RE})')
_YT_GENERIC_ID_RE = re.compile(rf'"videoId"\s*:\s*"({_YT_ID_RE})"')
_YT_TITLE_RUNS_RE = re.compile(r'"title"\s*:\s*\{\s*"runs"\s*:\s*\[\s*\{\s*"text"\s*:\s*"((?:\\.|[^"\\])*)"')
_YT_TITLE_SIMPLE_RE = re.compile(r'"title"\s*:\s*\{\s*"simpleText"\s*:\s*"((?:\\.|[^"\\])*)"')
_YT_OWNER_TEXT_RE = re.compile(
    r'"(?:ownerText|longBylineText|shortBylineText)"\s*:\s*\{\s*"runs"\s*:\s*\[\s*\{\s*"text"\s*:\s*"((?:\\.|[^"\\])*)"'
)
_YT_DURATION_RE = re.compile(r'"lengthText"\s*:\s*\{[^}]{0,300}?"simpleText"\s*:\s*"((?:\\.|[^"\\])*)"')
_YT_VIEWS_RE = re.compile(
    r'"(?:shortViewCountText|viewCountText)"\s*:\s*\{[^}]{0,300}?"simpleText"\s*:\s*"((?:\\.|[^"\\])*)"'
)
_YT_INITIAL_DATA_MARKERS = (
    "var ytInitialData =",
    'window["ytInitialData"] =',
    "window['ytInitialData'] =",
    "ytInitialData =",
)
_YT_ALLOWED_LANGS = {"pt-br": "pt-BR", "pt": "pt-BR"}
_YT_ID_EXACT_RE = re.compile(rf"^{_YT_ID_RE}$")


def _normalize_youtube_lang(raw_lang: Any) -> str:
    if not raw_lang:
        return ""
    norm = str(raw_lang).strip().lower()
    return _YT_ALLOWED_LANGS.get(norm, "")


def _clean_yt_plain_text(raw: Any, max_len: int = 140) -> str:
    if not raw:
        return ""
    return re.sub(r"[\r\n\t\x00-\x1f]+", " ", str(raw)).strip()[:max_len]


def _decode_yt_json_str(raw: str, max_len: int = 140) -> str:
    if not raw:
        return ""
    try:
        decoded = json.loads(f'"{raw}"')
    except (json.JSONDecodeError, ValueError):
        decoded = raw
    return _clean_yt_plain_text(decoded, max_len=max_len)


def _extract_yt_text(node: Any, max_len: int = 140) -> str:
    if not isinstance(node, dict):
        return ""
    simple = node.get("simpleText")
    if isinstance(simple, str) and simple.strip():
        return _clean_yt_plain_text(simple, max_len=max_len)
    runs = node.get("runs")
    if isinstance(runs, list):
        parts = [str(r.get("text") or "") for r in runs if isinstance(r, dict) and r.get("text")]
        if parts:
            return _clean_yt_plain_text("".join(parts), max_len=max_len)
    return ""


def _extract_yt_initial_data_json(html: str) -> dict[str, Any] | None:
    decoder = json.JSONDecoder()
    for marker in _YT_INITIAL_DATA_MARKERS:
        pos = html.find(marker)
        if pos == -1:
            continue
        brace_idx = html.find("{", pos + len(marker))
        if brace_idx == -1 or brace_idx - pos > 80:
            continue
        try:
            parsed, _ = decoder.raw_decode(html, brace_idx)
            if isinstance(parsed, dict):
                return parsed
        except (json.JSONDecodeError, ValueError):
            continue
    return None


def _collect_short_ids_from_node(node: Any, short_ids: set[str]) -> None:
    stack: list[Any] = [node]
    while stack:
        curr = stack.pop()
        if isinstance(curr, dict):
            vid = curr.get("videoId")
            if isinstance(vid, str) and _YT_ID_EXACT_RE.fullmatch(vid):
                short_ids.add(vid)
            entity_id = curr.get("entityId")
            if isinstance(entity_id, str) and entity_id.startswith("shorts-shelf-item-"):
                candidate = entity_id.removeprefix("shorts-shelf-item-")
                if _YT_ID_EXACT_RE.fullmatch(candidate):
                    short_ids.add(candidate)
            for v in curr.values():
                if isinstance(v, (dict, list)):
                    stack.append(v)
        elif isinstance(curr, list):
            for item in curr:
                if isinstance(item, (dict, list)):
                    stack.append(item)


def _is_yt_renderer_short(renderer: dict[str, Any], vid: str) -> bool:
    nav = renderer.get("navigationEndpoint")
    if isinstance(nav, dict):
        if "reelWatchEndpoint" in nav:
            return True
        cmd = nav.get("commandMetadata")
        if isinstance(cmd, dict):
            web_cmd = cmd.get("webCommandMetadata")
            if isinstance(web_cmd, dict):
                url = str(web_cmd.get("url") or "")
                if f"/shorts/{vid}" in url or "/shorts/" in url:
                    return True
    overlays = renderer.get("thumbnailOverlays")
    if isinstance(overlays, list):
        for ov in overlays:
            if not isinstance(ov, dict):
                continue
            ts = ov.get("thumbnailOverlayTimeStatusRenderer")
            if isinstance(ts, dict):
                if str(ts.get("style") or "").upper() == "SHORTS":
                    return True
                if str(ts.get("overlayStyle") or "").upper() == "SHORTS":
                    return True
    return False


def _extract_videos_from_yt_initial_data(
    initial_data: dict[str, Any],
    limit: int = 15,
) -> list[dict[str, str]]:
    short_ids: set[str] = set()
    renderers: list[dict[str, Any]] = []
    stack: list[Any] = [initial_data]

    while stack:
        curr = stack.pop()
        if isinstance(curr, dict):
            if (
                "reelItemRenderer" in curr
                or "shortsLockupViewModel" in curr
                or "reelWatchEndpoint" in curr
                or "reelShelfRenderer" in curr
            ):
                _collect_short_ids_from_node(curr, short_ids)
                continue
            vr = curr.get("videoRenderer")
            if isinstance(vr, dict):
                renderers.append(vr)
            # Push values in reverse so left-to-right document order is preserved on pop()
            values = list(curr.values())
            for v in reversed(values):
                if isinstance(v, (dict, list)):
                    stack.append(v)
        elif isinstance(curr, list):
            for item in reversed(curr):
                if isinstance(item, (dict, list)):
                    stack.append(item)

    videos: list[dict[str, str]] = []
    seen: set[str] = set()
    for vr in renderers:
        vid = vr.get("videoId")
        if not isinstance(vid, str) or not _YT_ID_EXACT_RE.fullmatch(vid):
            continue
        if _is_yt_renderer_short(vr, vid):
            short_ids.add(vid)
            continue
        if vid in short_ids or vid in seen:
            continue

        title = _extract_yt_text(vr.get("title"), max_len=140)
        channel = (
            _extract_yt_text(vr.get("ownerText"), max_len=60)
            or _extract_yt_text(vr.get("longBylineText"), max_len=60)
            or _extract_yt_text(vr.get("shortBylineText"), max_len=60)
        )
        duration = _extract_yt_text(vr.get("lengthText"), max_len=16)
        views = _extract_yt_text(vr.get("shortViewCountText"), max_len=40) or _extract_yt_text(
            vr.get("viewCountText"), max_len=40
        )

        seen.add(vid)
        videos.append(
            {
                "id": vid,
                "title": title,
                "channel": channel,
                "duration": duration,
                "views": views,
                "thumbnail": f"https://i.ytimg.com/vi/{vid}/hqdefault.jpg",
            }
        )
        if len(videos) >= limit:
            break

    return videos


def extract_youtube_videos_metadata(html: str, limit: int = 15) -> list[dict[str, str]]:
    """Extrai metadados reais de vídeos horizontais do HTML do YouTube descartando Shorts."""
    if not html or limit <= 0:
        return []

    initial_data = _extract_yt_initial_data_json(html)
    if initial_data is not None:
        json_videos = _extract_videos_from_yt_initial_data(initial_data, limit=limit)
        if json_videos:
            return json_videos

    short_ids: set[str] = set()
    for pattern in _YT_SHORTS_PATTERNS:
        short_ids.update(pattern.findall(html))

    renderer_matches = list(_YT_VIDEO_RENDERER_RE.finditer(html))
    videos: list[dict[str, str]] = []
    seen: set[str] = set()

    for idx, match in enumerate(renderer_matches):
        vid = match.group(1)
        next_start = (
            renderer_matches[idx + 1].start()
            if idx + 1 < len(renderer_matches)
            else len(html)
        )
        snippet_end = min(next_start, match.start() + 3600)
        snippet = html[match.start() : snippet_end]
        if (
            f"/shorts/{vid}" in snippet
            or f"\\/shorts\\/{vid}" in snippet
            or '"style":"SHORTS"' in snippet
            or '"overlayStyle":"SHORTS"' in snippet
        ):
            short_ids.add(vid)
            continue
        if vid in short_ids or vid in seen:
            continue

        title_m = _YT_TITLE_RUNS_RE.search(snippet) or _YT_TITLE_SIMPLE_RE.search(snippet)
        channel_m = _YT_OWNER_TEXT_RE.search(snippet)
        duration_m = _YT_DURATION_RE.search(snippet)
        views_m = _YT_VIEWS_RE.search(snippet)

        seen.add(vid)
        videos.append(
            {
                "id": vid,
                "title": _decode_yt_json_str(title_m.group(1), 140) if title_m else "",
                "channel": _decode_yt_json_str(channel_m.group(1), 60) if channel_m else "",
                "duration": _decode_yt_json_str(duration_m.group(1), 16) if duration_m else "",
                "views": _decode_yt_json_str(views_m.group(1), 40) if views_m else "",
                "thumbnail": f"https://i.ytimg.com/vi/{vid}/hqdefault.jpg",
            }
        )
        if len(videos) >= limit:
            return videos

    if len(videos) < limit:
        for vid in _YT_WATCH_URL_RE.findall(html):
            if vid not in short_ids and vid not in seen:
                seen.add(vid)
                videos.append(
                    {
                        "id": vid,
                        "title": "",
                        "channel": "",
                        "duration": "",
                        "views": "",
                        "thumbnail": f"https://i.ytimg.com/vi/{vid}/hqdefault.jpg",
                    }
                )
                if len(videos) >= limit:
                    return videos

    if not videos and not short_ids:
        for vid in _YT_GENERIC_ID_RE.findall(html):
            if vid not in seen:
                seen.add(vid)
                videos.append(
                    {
                        "id": vid,
                        "title": "",
                        "channel": "",
                        "duration": "",
                        "views": "",
                        "thumbnail": f"https://i.ytimg.com/vi/{vid}/hqdefault.jpg",
                    }
                )
                if len(videos) >= limit:
                    return videos
    elif len(videos) < limit:
        for match in _YT_GENERIC_ID_RE.finditer(html):
            vid = match.group(1)
            if vid in short_ids or vid in seen:
                continue
            ctx = html[max(0, match.start() - 180) : match.end() + 180]
            if any(
                marker in ctx
                for marker in ("reelWatchEndpoint", "reelItemRenderer", "shortsLockupViewModel", "/shorts/")
            ):
                short_ids.add(vid)
                continue
            seen.add(vid)
            videos.append(
                {
                    "id": vid,
                    "title": "",
                    "channel": "",
                    "duration": "",
                    "views": "",
                    "thumbnail": f"https://i.ytimg.com/vi/{vid}/hqdefault.jpg",
                }
            )
            if len(videos) >= limit:
                break

    return videos[:limit]


def extract_youtube_video_ids(html: str, limit: int = 15) -> list[str]:
    """Extrai IDs de vídeos horizontais do HTML do YouTube descartando YouTube Shorts."""
    return [item["id"] for item in extract_youtube_videos_metadata(html, limit=limit)]


def search_youtube_videos(
    query: str,
    limit: int = 15,
    lang: str | None = None,
) -> list[dict[str, str]]:
    """Busca no YouTube e extrai até `limit` vídeos horizontais com metadados reais em cache."""
    sanitized = _sanitize_query(query)
    normalized_key: str = sanitized.lower()
    if not normalized_key:
        return []

    clean_lang: str = _normalize_youtube_lang(lang)
    cache_key: str = f"{normalized_key}||{clean_lang}" if clean_lang else normalized_key

    now: float = time.time()
    cached_entry = YOUTUBE_CACHE.get(cache_key)
    if cached_entry:
        cached_items, expiry = cached_entry
        if now < expiry and cached_items:
            if isinstance(cached_items[0], str):
                return [
                    {
                        "id": str(vid),
                        "title": "",
                        "channel": "",
                        "duration": "",
                        "views": "",
                        "thumbnail": f"https://i.ytimg.com/vi/{vid}/hqdefault.jpg",
                    }
                    for vid in cached_items
                ]
            return cached_items
        YOUTUBE_CACHE.pop(cache_key, None)

    url: str = f"https://www.youtube.com/results?search_query={urllib.parse.quote(sanitized)}"
    headers: dict[str, str] = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)"}
    if clean_lang == "pt-BR":
        url += "&hl=pt&gl=BR"
        headers["Accept-Language"] = "pt-BR,pt;q=0.9,en-US;q=0.4,en;q=0.3"

    req = urllib.request.Request(url, headers=headers)
    with _safe_https_urlopen(req, timeout=6) as response:
        html: str = response.read().decode("utf-8", errors="ignore")

    videos: list[dict[str, str]] = extract_youtube_videos_metadata(html, limit=limit)

    if videos:
        _enforce_cache_limit(YOUTUBE_CACHE)
        YOUTUBE_CACHE[cache_key] = (videos, now + YOUTUBE_CACHE_TTL)

    return videos


def search_youtube_video_ids(
    query: str,
    limit: int = 15,
    lang: str | None = None,
) -> list[str]:
    """Wrapper retrocompatível retornando apenas a lista ordenada de videoIds."""
    return [item["id"] for item in search_youtube_videos(query, limit=limit, lang=lang)]


class ThreadedTCPServer(socketserver.ThreadingMixIn, socketserver.TCPServer):
    allow_reuse_address: bool = True
    daemon_threads: bool = True


class GameVaultHandler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args: Any, **kwargs: Any) -> None:
        self._cors_origin: str | None = None
        self._allow_sameorigin_frame: bool = False
        kwargs.setdefault("directory", str(PROJECT_ROOT))
        super().__init__(*args, **kwargs)

    def _evaluate_origin(self) -> tuple[bool, str | None]:
        origin = str(self.headers.get("Origin") or "").strip()
        if not origin:
            self._cors_origin = None
            return True, None
        host_header = self.headers.get("Host")
        forwarded_host = self.headers.get("X-Forwarded-Host")
        if is_origin_allowed(origin, host_header, forwarded_host):
            self._cors_origin = origin
            return True, origin
        self._cors_origin = None
        return False, origin

    def _send_json(
        self,
        status_code: int,
        payload: dict[str, Any],
        extra_headers: dict[str, str] | None = None,
    ) -> None:
        response_bytes: bytes = json.dumps(payload).encode("utf-8")
        self.send_response(status_code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(response_bytes)))
        if extra_headers:
            for k, v in extra_headers.items():
                self.send_header(k, v)
        self.end_headers()
        self.wfile.write(response_bytes)

    def _guard_static_request(self, *, head_only: bool = False) -> Path | None:
        """Aplica a whitelist estrita antes de servir qualquer arquivo estático."""
        allowed, candidate = resolve_allowed_static_path(self.path, PROJECT_ROOT)
        if not allowed or candidate is None:
            if head_only:
                self.send_response(403)
                self.send_header("Content-Length", "0")
                self.end_headers()
            else:
                self._send_json(403, {"error": "Forbidden"})
            return None

        if not candidate.is_file():
            if head_only:
                self.send_response(404)
                self.send_header("Content-Length", "0")
                self.end_headers()
            else:
                self._send_json(404, {"error": "Not Found"})
            return None

        return candidate

    def _serve_static_file(self, candidate: Path, *, head_only: bool = False) -> None:
        """Serve arquivo estático validado com ETag SHA-256, Cache-Control seguro e 304 Not Modified."""
        self._allow_sameorigin_frame = candidate.name == "tv-pip-host.html"
        try:
            content = candidate.read_bytes()
            stat_res = candidate.stat()
        except OSError:
            if head_only:
                self.send_response(404)
                self.send_header("Content-Length", "0")
                self.end_headers()
            else:
                self._send_json(404, {"error": "Not Found"})
            return

        suffix = candidate.suffix.lower()
        revalidate_exts = {".html", ".js", ".mjs", ".css", ".json", ".webmanifest", ".map"}
        cache_control = "no-cache" if suffix in revalidate_exts else "public, max-age=86400"
        etag = f'"{hashlib.sha256(content).hexdigest()[:20]}"'
        last_modified = self.date_time_string(stat_res.st_mtime)

        if_none_match = self.headers.get("If-None-Match")
        etag_matched = False
        if if_none_match:
            for raw_token in if_none_match.split(","):
                token = raw_token.strip()
                if not token:
                    continue
                if token == "*":
                    etag_matched = True
                    break
                if token.startswith("W/"):
                    token = token[2:].strip()
                if token == etag:
                    etag_matched = True
                    break

        if etag_matched:
            self.send_response(304)
            self.send_header("ETag", etag)
            self.send_header("Cache-Control", cache_control)
            self.send_header("Last-Modified", last_modified)
            self.send_header("Content-Length", "0")
            self.end_headers()
            return

        content_type = self.guess_type(str(candidate))
        if suffix in {".js", ".mjs"}:
            content_type = "text/javascript; charset=utf-8"
        elif suffix in {".html", ".css", ".json", ".webmanifest", ".txt", ".map"} and "charset=" not in content_type:
            content_type = f"{content_type}; charset=utf-8"

        self.send_response(200)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(content)))
        self.send_header("ETag", etag)
        self.send_header("Cache-Control", cache_control)
        self.send_header("Last-Modified", last_modified)
        self.end_headers()
        if not head_only:
            self.wfile.write(content)

    def list_directory(self, path: str | os.PathLike[str]) -> None:
        """Desabilita listagem de diretórios em qualquer rota."""
        del path
        self._send_json(403, {"error": "Directory listing is disabled"})

    def do_HEAD(self) -> None:
        self._evaluate_origin()
        if self.path == "/health":
            self.send_response(200)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        candidate = self._guard_static_request(head_only=True)
        if candidate is None:
            return
        self._serve_static_file(candidate, head_only=True)

    def do_GET(self) -> None:
        self._evaluate_origin()
        if self.path == "/health":
            self._send_json(200, {"status": "ok", "timestamp": time.time()})
            return
        candidate = self._guard_static_request(head_only=False)
        if candidate is None:
            return
        self._serve_static_file(candidate, head_only=False)

    def do_OPTIONS(self) -> None:
        allowed, _ = self._evaluate_origin()
        if not allowed:
            self._send_json(403, {"error": "Origin not allowed"})
            return
        self.send_response(200, "ok")
        self.send_header("Access-Control-Allow-Methods", "POST, GET, OPTIONS")
        self.send_header(
            "Access-Control-Allow-Headers",
            "X-Requested-With, Content-Type, Authorization, Accept, Origin",
        )
        self.send_header("Access-Control-Max-Age", "86400")
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_POST(self) -> None:
        allowed, _ = self._evaluate_origin()
        if not allowed:
            self._send_json(403, {"error": "Origin not allowed"})
            return

        try:
            content_length: int = int(self.headers.get("Content-Length", 0))
        except (ValueError, TypeError):
            content_length = 0

        if content_length < 0 or content_length > MAX_PAYLOAD_SIZE:
            self._send_json(413, {"error": "Payload exceeds maximum allowed size (64 KB)"})
            return

        if self.path.startswith("/proxy/"):
            client_ip = get_client_ip(self.headers, self.client_address)
            rl_ok, retry_after = check_rate_limit(client_ip)
            if not rl_ok:
                self._send_json(
                    429,
                    {"error": "Rate limit exceeded. Try again later."},
                    extra_headers={"Retry-After": str(retry_after)},
                )
                return

        post_data: bytes = self.rfile.read(content_length) if content_length > 0 else b""

        if self.path == "/proxy/rawg/search":
            try:
                json_body: dict[str, Any] = json.loads(post_data.decode("utf-8")) if post_data else {}
                query: str = str(json_body.get("query", "")).strip()
                api_key: str = get_rawg_api_key(str(json_body.get("key") or ""))

                if not query:
                    self._send_json(400, {"error": "No query provided", "results": []})
                    return

                print(f"[SmartProxy] Search Games: '{query}'")
                results = search_games_hybrid(query, api_key)
                self._send_json(200, {"results": results, "count": len(results)})
                print(f"[SmartProxy] Search Games Success: '{query}' ({len(results)} items)")
            except json.JSONDecodeError:
                self._send_json(400, {"error": "Invalid JSON body", "results": []})
            except urllib.error.URLError as url_err:
                self._send_json(
                    502, {"error": f"Upstream search gateway error: {url_err}", "results": []}
                )
            except TimeoutError:
                self._send_json(504, {"error": "Upstream search timed out", "results": []})
            except (OSError, ValueError, TypeError, RuntimeError) as err:
                print(f"[SmartProxy] Search Games Error: {err}")
                self._send_json(500, {"error": str(err), "results": []})
            return

        if self.path == "/proxy/rawg/details":
            try:
                json_body = json.loads(post_data.decode("utf-8")) if post_data else {}
                game_name: str = str(json_body.get("gameName", "")).strip()
                api_key = get_rawg_api_key(str(json_body.get("key") or ""))

                if not game_name:
                    self._send_json(400, {"error": "No gameName provided", "details": None})
                    return

                print(f"[SmartProxy] Game Details: '{game_name}'")
                details = get_game_details_hybrid(game_name, api_key)
                self._send_json(200, {"details": details})
                print(f"[SmartProxy] Game Details Success: '{game_name}'")
            except json.JSONDecodeError:
                self._send_json(400, {"error": "Invalid JSON body", "details": None})
            except urllib.error.URLError as url_err:
                self._send_json(
                    502, {"error": f"Upstream details gateway error: {url_err}", "details": None}
                )
            except TimeoutError:
                self._send_json(504, {"error": "Upstream details timed out", "details": None})
            except (OSError, ValueError, TypeError, RuntimeError) as err:
                print(f"[SmartProxy] Game Details Error: {err}")
                self._send_json(500, {"error": str(err), "details": None})
            return

        if self.path == "/proxy/rawg/discover":
            try:
                json_body = json.loads(post_data.decode("utf-8")) if post_data else {}
                if not isinstance(json_body, dict):
                    self._send_json(400, {"error": "Invalid JSON object", "results": []})
                    return

                results = discover_games_rawg(json_body)
                self._send_json(200, {"results": results, "count": len(results)})
            except json.JSONDecodeError:
                self._send_json(400, {"error": "Invalid JSON body", "results": []})
            except urllib.error.HTTPError as http_err:
                if http_err.code == 404:
                    self._send_json(200, {"results": [], "count": 0})
                else:
                    self._send_json(
                        502,
                        {"error": f"Upstream discover HTTP {http_err.code}", "results": []},
                    )
            except urllib.error.URLError as url_err:
                self._send_json(
                    502, {"error": f"Upstream discover gateway error: {url_err}", "results": []}
                )
            except TimeoutError:
                self._send_json(504, {"error": "Upstream discover timed out", "results": []})
            except (OSError, ValueError, TypeError, RuntimeError) as err:
                print(f"[SmartProxy] Discover Games Error: {err}")
                self._send_json(500, {"error": "Internal discover error", "results": []})
            return

        if self.path == "/proxy/hltb":
            try:
                print("[SmartProxy] Request received for HLTB...")
                json_body = json.loads(post_data.decode("utf-8")) if post_data else {}
                terms: list[str] = json_body.get("searchTerms", [])
                query_name: str = str(terms[0]).strip() if terms else ""

                if not query_name:
                    self._send_json(400, {"error": "No search term provided"})
                    return

                print(f"[SmartProxy] Library Search: '{query_name}'")
                formatted_results: list[dict[str, Any]] = search_hltb_resilient(query_name)
                print(f"[SmartProxy] Found {len(formatted_results)} results for '{query_name}'")
                self._send_json(200, {"data": formatted_results})
                print(f"[SmartProxy] Success: Sent {len(formatted_results)} items.")
            except json.JSONDecodeError:
                self._send_json(400, {"error": "Invalid JSON body"})
            except urllib.error.URLError as url_err:
                self._send_json(502, {"error": f"Upstream HLTB gateway error: {url_err}"})
            except TimeoutError:
                self._send_json(504, {"error": "Upstream HLTB timed out"})
            except (OSError, ValueError, TypeError, RuntimeError) as err:
                traceback.print_exc()
                print(f"[SmartProxy] Critical Error: {err!s}")
                self._send_json(500, {"error": str(err)})
            return

        if self.path == "/proxy/youtube":
            try:
                json_body = json.loads(post_data.decode("utf-8")) if post_data else {}
                query = str(json_body.get("query", "")).strip()
                lang = json_body.get("lang")

                if not query:
                    self._send_json(400, {"error": "No query provided"})
                    return

                print(f"[SmartProxy] YouTube Search: '{query}'")
                videos: list[dict[str, str]] = search_youtube_videos(query, lang=lang)
                video_ids: list[str] = [item["id"] for item in videos]

                if not video_ids:
                    self._send_json(404, {"error": "No video found"})
                    return

                self._send_json(
                    200,
                    {
                        "videoId": video_ids[0],
                        "videoIds": video_ids,
                        "videos": videos,
                    },
                )
                print(
                    f"[SmartProxy] YouTube Success: {video_ids[0]} (+{len(video_ids) - 1} fallbacks)"
                )
            except json.JSONDecodeError:
                self._send_json(400, {"error": "Invalid JSON body"})
            except urllib.error.URLError as url_err:
                print(f"[SmartProxy] YouTube Network/Timeout Error: {url_err}")
                self._send_json(504, {"error": f"YouTube network error: {url_err}"})
            except TimeoutError:
                self._send_json(504, {"error": "YouTube request timed out"})
            except (OSError, ValueError, TypeError, RuntimeError) as err:
                print(f"[SmartProxy] YouTube Error: {err!s}")
                self._send_json(500, {"error": str(err)})
            return

        # Rota POST não mapeada
        self._send_json(404, {"error": f"POST endpoint '{self.path}' not found"})

    def end_headers(self) -> None:
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "SAMEORIGIN" if self._allow_sameorigin_frame else "DENY")
        self.send_header("Referrer-Policy", "strict-origin-when-cross-origin")
        self.send_header("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
        self.send_header(
            "Content-Security-Policy",
            PIP_HOST_CSP if self._allow_sameorigin_frame else SECURITY_CSP,
        )
        if self._cors_origin:
            self.send_header("Access-Control-Allow-Origin", self._cors_origin)
            self.send_header("Vary", "Origin")
        super().end_headers()


if __name__ == "__main__":
    Handler = GameVaultHandler

    print("----------------------------------------------------------------")
    print("[START] GAME VAULT :: SMART SERVER (Hybrid RAWG/Steam/HLTB + YouTube)")
    print("----------------------------------------------------------------")
    print(f"[INFO] Serving at http://localhost:{PORT}")
    print("[INFO] Games Search Proxy at /proxy/rawg/search")
    print("[INFO] Games Details Proxy at /proxy/rawg/details")
    print("[INFO] HLTB Proxy Active at /proxy/hltb")
    print("[INFO] YouTube Proxy Active at /proxy/youtube")
    if not os.environ.get("RAWG_API_KEY"):
        print(
            "[WARN] RAWG_API_KEY não configurada no ambiente/.env — "
            "crie .env a partir de .env.example para usar sua própria chave."
        )
    print("----------------------------------------------------------------")

    with ThreadedTCPServer(("", PORT), Handler) as httpd:
        try:
            httpd.serve_forever()
        except KeyboardInterrupt:
            print("\n[STOP] Server stopped.")
            httpd.server_close()
