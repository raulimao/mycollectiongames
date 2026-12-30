import http.client
import json
import socketserver
import threading
import time
import urllib.error
import urllib.parse
from pathlib import Path
from unittest.mock import MagicMock, Mock, patch

import pytest

import server
from server import (
    _enforce_cache_limit,
    _sanitize_query,
    format_hltb_result,
)


def test_format_hltb_result_valid_data():
    mock_game = Mock()
    mock_game.game_name = "Cyberpunk 2077"
    mock_game.game_image_url = "http://image.jpg"
    mock_game.main_story = 50
    mock_game.main_extra = 70.5
    mock_game.completionist = 100

    result = format_hltb_result(mock_game)

    assert result["game_name"] == "Cyberpunk 2077"
    assert result["game_image"] == "http://image.jpg"
    assert result["comp_main"] == 50 * 3600
    assert result["comp_plus"] == int(70.5 * 3600)
    assert result["comp_100"] == 100 * 3600


def test_format_hltb_result_invalid_data():
    mock_game = Mock()
    mock_game.game_name = "Broken Game"
    mock_game.game_image_url = ""
    mock_game.main_story = "N/A"
    mock_game.main_extra = None
    mock_game.completionist = "..."

    result = format_hltb_result(mock_game)

    assert result["game_name"] == "Broken Game"
    assert result["comp_main"] == 0
    assert result["comp_plus"] == 0
    assert result["comp_100"] == 0


def test_sanitize_query():
    assert _sanitize_query("  Zelda \n Breath \t  ") == "Zelda   Breath"
    assert len(_sanitize_query("A" * 200, max_length=50)) == 50
    assert _sanitize_query("") == ""


def test_enforce_cache_limit():
    cache = {"a": 1, "b": 2, "c": 3}
    _enforce_cache_limit(cache, max_size=3)
    assert len(cache) == 2
    assert "a" not in cache


# ---------------------------------------------------------------------------
# Bloco 2 (TDD): Whitelist de arquivos estáticos, anti-traversal e .env
# ---------------------------------------------------------------------------


@pytest.fixture(scope="module")
def security_server_port():
    socketserver.TCPServer.allow_reuse_address = True
    httpd = server.ThreadedTCPServer(("127.0.0.1", 0), server.GameVaultHandler)
    port = httpd.server_address[1]
    thread = threading.Thread(target=httpd.serve_forever, daemon=True)
    thread.start()
    time.sleep(0.2)
    yield port
    httpd.shutdown()
    httpd.server_close()


def _raw_http_request(port: int, method: str, raw_target: str) -> tuple[int, bytes]:
    """Envia requisição HTTP preservando exatamente a URL (inclusive ../ e %2e%2e)."""
    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
    try:
        conn.putrequest(method, raw_target, skip_accept_encoding=True)
        conn.endheaders()
        resp = conn.getresponse()
        body = resp.read()
        return resp.status, body
    finally:
        conn.close()


@pytest.mark.parametrize(
    "allowed_path",
    [
        "/",
        "/index.html",
        "/css/style.css",
        "/css/components.css?v=5",
        "/js/main.js",
        "/js/main.js?v=6",
        "/js/config.js",
        "/js/modules/store.js",
    ],
)
def test_static_whitelist_allows_public_frontend_files(security_server_port, allowed_path):
    status, body = _raw_http_request(security_server_port, "GET", allowed_path)
    assert status == 200
    assert len(body) > 0


def test_static_whitelist_returns_404_for_missing_file_inside_allowed_dir(security_server_port):
    status, _ = _raw_http_request(security_server_port, "GET", "/js/arquivo_inexistente_xyz.js")
    assert status == 404


def test_static_whitelist_allows_explicit_root_asset_or_404_if_absent(security_server_port):
    status, _ = _raw_http_request(security_server_port, "GET", "/favicon.ico")
    assert status in (200, 404)


@pytest.mark.parametrize(
    "blocked_path",
    [
        "/server.py",
        "/.env",
        "/.env.example",
        "/.git/config",
        "/.gitignore",
        "/.husky/pre-commit",
        "/package.json",
        "/check.ps1",
        "/Dockerfile",
        "/requirements.txt",
        "/tests/unit/test_server.py",
        "/node_modules/jest/package.json",
        "/js/.hidden_secret.js",
        "/css/.secret.css",
        "/../server.py",
        "/css/../../server.py",
        "/%2e%2e%2fserver.py",
        "/css/%2e%2e/server.py",
        "/css/%2e%2e%2fserver.py",
        "/js/..\\server.py",
        "/%2e%2e%5cserver.py",
    ],
)
def test_static_whitelist_blocks_sensitive_files_hidden_and_traversal(
    security_server_port, blocked_path
):
    status, body = _raw_http_request(security_server_port, "GET", blocked_path)
    assert status == 403, f"Esperava bloqueio estrito 403 para {blocked_path}, obteve {status}"
    assert b"ThreadedTCPServer" not in body
    assert b"RAWG_API_KEY" not in body


def test_static_whitelist_blocks_directory_listing(security_server_port):
    status, _ = _raw_http_request(security_server_port, "GET", "/js/")
    assert status == 403


def test_static_whitelist_blocks_head_requests_to_sensitive_files(security_server_port):
    status, _ = _raw_http_request(security_server_port, "HEAD", "/server.py")
    assert status == 403


def test_load_dotenv_file_parses_values_without_overwriting_existing_env(tmp_path: Path, monkeypatch):
    env_file = tmp_path / ".env"
    env_file.write_text(
        "# Comentário de teste\n"
        "\n"
        'RAWG_API_KEY="chave_do_arquivo_env"\n'
        "export PORT='5511'\n"
        "ALREADY_SET=from_file\n",
        encoding="utf-8",
    )
    monkeypatch.delenv("RAWG_API_KEY", raising=False)
    monkeypatch.delenv("PORT", raising=False)
    monkeypatch.setenv("ALREADY_SET", "from_os")

    loaded = server.load_dotenv_file(env_file)

    assert loaded["RAWG_API_KEY"] == "chave_do_arquivo_env"
    assert server.os.environ["RAWG_API_KEY"] == "chave_do_arquivo_env"
    assert server.os.environ["PORT"] == "5511"
    assert server.os.environ["ALREADY_SET"] == "from_os"


def test_get_rawg_api_key_prioritizes_env_over_request_and_fallback(monkeypatch):
    monkeypatch.setenv("RAWG_API_KEY", "env_priority_key_123456")
    assert server.get_rawg_api_key("client_supplied_key") == "env_priority_key_123456"
    assert server.get_rawg_api_key(None) == "env_priority_key_123456"


def test_get_rawg_api_key_warns_and_falls_back_when_env_missing(monkeypatch, capsys):
    monkeypatch.delenv("RAWG_API_KEY", raising=False)
    monkeypatch.setattr(server, "_RAWG_KEY_WARNING_EMITTED", False, raising=False)

    resolved = server.get_rawg_api_key(None)

    captured = capsys.readouterr()
    assert resolved == server.RAWG_FALLBACK_KEY
    assert "RAWG_API_KEY" in (captured.out + captured.err)


# ---------------------------------------------------------------------------
# Fase 3 — Bloco 2 (TDD): POST /proxy/rawg/discover (whitelist, cache 6h, erros)
# ---------------------------------------------------------------------------


def _post_json(port: int, path: str, payload: dict | str) -> tuple[int, dict]:
    raw_body = payload.encode("utf-8") if isinstance(payload, str) else json.dumps(payload).encode("utf-8")
    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
    try:
        conn.request("POST", path, body=raw_body, headers={"Content-Type": "application/json"})
        resp = conn.getresponse()
        body = json.loads(resp.read().decode("utf-8"))
        return resp.status, body
    finally:
        conn.close()


def test_rawg_discover_whitelists_params_caps_page_size_and_uses_server_key(
    security_server_port, monkeypatch
):
    monkeypatch.setenv("RAWG_API_KEY", "server_only_secret_key_999")
    server.GAME_DISCOVER_CACHE.clear()

    captured_urls: list[str] = []

    def fake_urlopen(req, timeout=0):
        del timeout
        captured_urls.append(req.full_url)
        cm = MagicMock()
        cm.__enter__.return_value.read.return_value = json.dumps(
            {"results": [{"id": 101, "name": "Hades II"}]}
        ).encode("utf-8")
        return cm

    with patch("urllib.request.urlopen", side_effect=fake_urlopen):
        status, body = _post_json(
            security_server_port,
            "/proxy/rawg/discover",
            {
                "platforms": "187,4",
                "genres": "role-playing-games",
                "ordering": "-rating",
                "metacritic": "80,100",
                "page": 2,
                "page_size": 999,
                "key": "attacker_supplied_key",
                "evil_param": "drop_table",
            },
        )

    assert status == 200
    assert body["count"] == 1
    assert body["results"][0]["name"] == "Hades II"
    assert len(captured_urls) == 1

    qs = urllib.parse.parse_qs(urllib.parse.urlsplit(captured_urls[0]).query)
    assert qs["key"] == ["server_only_secret_key_999"]
    assert qs["platforms"] == ["187,4"]
    assert qs["genres"] == ["role-playing-games"]
    assert qs["ordering"] == ["-rating"]
    assert qs["metacritic"] == ["80,100"]
    assert qs["page"] == ["2"]
    assert qs["page_size"] == ["40"]
    assert "evil_param" not in qs


def test_rawg_discover_caches_results_for_6h(security_server_port, monkeypatch):
    monkeypatch.setenv("RAWG_API_KEY", "server_cache_key_123")
    server.GAME_DISCOVER_CACHE.clear()
    assert server.GAME_DISCOVER_TTL == 21600

    call_count = 0

    def fake_urlopen(req, timeout=0):
        del req, timeout
        nonlocal call_count
        call_count += 1
        cm = MagicMock()
        cm.__enter__.return_value.read.return_value = json.dumps(
            {"results": [{"id": 202, "name": "Celeste"}]}
        ).encode("utf-8")
        return cm

    payload = {"platforms": "7", "genres": "indie", "ordering": "-rating", "page": 1, "page_size": 20}
    with patch("urllib.request.urlopen", side_effect=fake_urlopen):
        st1, body1 = _post_json(security_server_port, "/proxy/rawg/discover", payload)
        st2, body2 = _post_json(security_server_port, "/proxy/rawg/discover", payload)

    assert st1 == 200 and st2 == 200
    assert body1["results"] == body2["results"]
    assert call_count == 1


def test_rawg_discover_handles_upstream_timeout_and_url_error_gracefully(
    security_server_port, monkeypatch
):
    monkeypatch.setenv("RAWG_API_KEY", "server_err_key_123")
    server.GAME_DISCOVER_CACHE.clear()

    with patch("urllib.request.urlopen", side_effect=TimeoutError("RAWG timed out")):
        st_to, body_to = _post_json(
            security_server_port, "/proxy/rawg/discover", {"genres": "action", "page": 9}
        )
    assert st_to == 504
    assert body_to["results"] == []
    assert "error" in body_to
    assert "Traceback" not in json.dumps(body_to)

    with patch("urllib.request.urlopen", side_effect=urllib.error.URLError("upstream 522")):
        st_ue, body_ue = _post_json(
            security_server_port, "/proxy/rawg/discover", {"genres": "action", "page": 10}
        )
    assert st_ue == 502
    assert body_ue["results"] == []
    assert "error" in body_ue
    assert "Traceback" not in json.dumps(body_ue)


def test_rawg_discover_rejects_invalid_json_with_400(security_server_port):
    status, body = _post_json(security_server_port, "/proxy/rawg/discover", "{not valid json")
    assert status == 400
    assert body["results"] == []
    assert "error" in body


def test_sanitize_discover_params_validates_dates_and_tags():
    # Validos
    clean_ok = server._sanitize_discover_params(
        {
            "dates": "2025-12-27,2026-12-27",
            "tags": "singleplayer,pixel-graphics,roguelike",
            "page_size": 20,
        }
    )
    assert clean_ok["dates"] == "2025-12-27,2026-12-27"
    assert clean_ok["tags"] == "singleplayer,pixel-graphics,roguelike"

    # Invalidos / maliciosos descartados com seguranca
    for bad_date in (
        "2026-01-01;DROP",
        "../../etc/passwd",
        "2026-02-30,2026-12-31",  # data inexistente
        "2026-13-01,2026-12-31",  # mes invalido
        "2026-01-01",  # falta segunda data
        "2025-01-01,2026-01-01" + ("x" * 60),
    ):
        res = server._sanitize_discover_params({"dates": bad_date})
        assert "dates" not in res, f"dates malicioso aceito: {bad_date}"

    for bad_tag in (
        "singleplayer;DROP TABLE",
        "tag with space",
        "UPPERCASE_INVALID",
        "../../secret",
        "a" * 121,
        "",
    ):
        res = server._sanitize_discover_params({"tags": bad_tag})
        assert "tags" not in res, f"tags malicioso aceito: {bad_tag}"


def test_sanitize_discover_params_validates_exclude_additions():
    assert server._sanitize_discover_params({"exclude_additions": True})["exclude_additions"] == "true"
    assert server._sanitize_discover_params({"exclude_additions": "true"})["exclude_additions"] == "true"
    assert server._sanitize_discover_params({"exclude_additions": " TRUE "})["exclude_additions"] == "true"
    assert server._sanitize_discover_params({"exclude_additions": False})["exclude_additions"] == "false"
    assert server._sanitize_discover_params({"exclude_additions": "false"})["exclude_additions"] == "false"

    for bad_val in ("1;DROP", "yes", "no", "1", "0", "", 123, None, ["true"]):
        res = server._sanitize_discover_params({"exclude_additions": bad_val})
        assert "exclude_additions" not in res, f"exclude_additions invalido aceito: {bad_val!r}"


# ---------------------------------------------------------------------------
# Fase 7 — Bloco 1 (TDD): Rate-Limit (429), CORS Anti-Open-Proxy (403),
# Limite de Payload 64 KB (413) e Headers de Segurança + CSP
# ---------------------------------------------------------------------------


def _raw_request_full(
    port: int,
    method: str,
    target: str,
    *,
    body: bytes | None = None,
    headers: dict[str, str] | None = None,
) -> tuple[int, dict[str, str], bytes]:
    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
    try:
        req_headers = dict(headers or {})
        if body is not None and "Content-Length" not in req_headers:
            req_headers["Content-Length"] = str(len(body))
        conn.request(method, target, body=body, headers=req_headers)
        resp = conn.getresponse()
        resp_body = resp.read()
        resp_headers = {k.lower(): v for k, v in resp.getheaders()}
        return resp.status, resp_headers, resp_body
    finally:
        conn.close()


def test_security_headers_and_csp_present_on_static_health_and_proxy(security_server_port):
    server.reset_rate_limiter()

    checks = [
        ("GET", "/", None, {}),
        ("GET", "/health", None, {}),
        (
            "POST",
            "/proxy/rawg/discover",
            b"{invalid",
            {"Content-Type": "application/json"},
        ),
    ]

    for method, path, body, extra_headers in checks:
        status, headers, _ = _raw_request_full(
            security_server_port, method, path, body=body, headers=extra_headers
        )
        assert status in (200, 400)
        assert headers.get("x-content-type-options") == "nosniff"
        assert headers.get("x-frame-options") == "DENY"
        assert headers.get("referrer-policy") == "strict-origin-when-cross-origin"
        assert headers.get("permissions-policy") == "camera=(), microphone=(), geolocation=()"
        csp = headers.get("content-security-policy", "")
        assert "frame-ancestors 'none'" in csp
        assert "object-src 'none'" in csp
        assert "base-uri 'self'" in csp
        assert headers.get("access-control-allow-origin") != "*"


def test_cors_blocks_unauthorized_third_party_origin_with_403(security_server_port, monkeypatch):
    server.reset_rate_limiter()
    monkeypatch.delenv("ALLOWED_ORIGINS", raising=False)

    evil_headers = {
        "Origin": "https://evil.example",
        "Content-Type": "application/json",
    }
    st_post, hdr_post, body_post = _raw_request_full(
        security_server_port,
        "POST",
        "/proxy/rawg/search",
        body=json.dumps({"query": "zelda"}).encode("utf-8"),
        headers=evil_headers,
    )
    assert st_post == 403
    assert "access-control-allow-origin" not in hdr_post
    assert "error" in json.loads(body_post.decode("utf-8"))

    st_opt, hdr_opt, _ = _raw_request_full(
        security_server_port,
        "OPTIONS",
        "/proxy/rawg/search",
        headers={"Origin": "https://evil.example"},
    )
    assert st_opt == 403
    assert "access-control-allow-origin" not in hdr_opt


def test_cors_allows_same_origin_localhost_no_origin_and_allowed_origins_env(
    security_server_port, monkeypatch
):
    server.reset_rate_limiter()
    monkeypatch.setenv("ALLOWED_ORIGINS", "https://trusted.example, https://partner.example/")

    with patch("server.search_games_hybrid", return_value=[{"id": 1, "name": "Zelda"}]):
        payload = json.dumps({"query": "zelda"}).encode("utf-8")

        # 1. Same-origin via X-Forwarded-Host (Render/Railway reverse proxy)
        st_same, hdr_same, _ = _raw_request_full(
            security_server_port,
            "POST",
            "/proxy/rawg/search",
            body=payload,
            headers={
                "Origin": "https://gamevault.onrender.com",
                "X-Forwarded-Host": "gamevault.onrender.com",
                "Content-Type": "application/json",
            },
        )
        assert st_same == 200
        assert hdr_same.get("access-control-allow-origin") == "https://gamevault.onrender.com"
        assert "Origin" in hdr_same.get("vary", "")

        # 2. Localhost origin
        st_local, hdr_local, _ = _raw_request_full(
            security_server_port,
            "POST",
            "/proxy/rawg/search",
            body=payload,
            headers={
                "Origin": "http://localhost:3000",
                "Content-Type": "application/json",
            },
        )
        assert st_local == 200
        assert hdr_local.get("access-control-allow-origin") == "http://localhost:3000"
        assert "Origin" in hdr_local.get("vary", "")

        # 3. Explicitly configured ALLOWED_ORIGINS
        st_allow, hdr_allow, _ = _raw_request_full(
            security_server_port,
            "POST",
            "/proxy/rawg/search",
            body=payload,
            headers={
                "Origin": "https://trusted.example",
                "Content-Type": "application/json",
            },
        )
        assert st_allow == 200
        assert hdr_allow.get("access-control-allow-origin") == "https://trusted.example"
        assert "Origin" in hdr_allow.get("vary", "")

        # 4. No Origin header (curl / server-to-server)
        st_no, hdr_no, _ = _raw_request_full(
            security_server_port,
            "POST",
            "/proxy/rawg/search",
            body=payload,
            headers={"Content-Type": "application/json"},
        )
        assert st_no == 200
        assert hdr_no.get("access-control-allow-origin") != "*"


def test_payload_limit_rejects_body_above_64kb_with_413(security_server_port):
    server.reset_rate_limiter()
    oversized = b"{" + (b"a" * 65537) + b"}"

    status, _, body = _raw_request_full(
        security_server_port,
        "POST",
        "/proxy/rawg/search",
        body=oversized,
        headers={"Content-Type": "application/json"},
    )
    assert status == 413
    assert "error" in json.loads(body.decode("utf-8"))


def test_rate_limit_blocks_excessive_proxy_requests_per_ip_with_429_and_spares_health(
    security_server_port, monkeypatch
):
    server.reset_rate_limiter()
    monkeypatch.setenv("RATE_LIMIT_MAX_REQUESTS", "3")
    monkeypatch.setenv("RATE_LIMIT_WINDOW_SECONDS", "60")

    payload = json.dumps({"query": "mario"}).encode("utf-8")
    with patch("server.search_games_hybrid", return_value=[{"id": 2, "name": "Mario"}]):
        for _ in range(3):
            st, _, _ = _raw_request_full(
                security_server_port,
                "POST",
                "/proxy/rawg/search",
                body=payload,
                headers={"Content-Type": "application/json", "X-Forwarded-For": "203.0.113.10"},
            )
            assert st == 200

        # 4th request from same IP hits 429 + Retry-After
        st_429, hdr_429, body_429 = _raw_request_full(
            security_server_port,
            "POST",
            "/proxy/rawg/search",
            body=payload,
            headers={"Content-Type": "application/json", "X-Forwarded-For": "203.0.113.10"},
        )
        assert st_429 == 429
        assert int(hdr_429.get("retry-after", "0")) >= 1
        assert "error" in json.loads(body_429.decode("utf-8"))

        # Different IP continues unaffected
        st_other, _, _ = _raw_request_full(
            security_server_port,
            "POST",
            "/proxy/rawg/search",
            body=payload,
            headers={"Content-Type": "application/json", "X-Forwarded-For": "203.0.113.11"},
        )
        assert st_other == 200

        # /health is never rate-limited for the blocked IP
        st_health, _, _ = _raw_request_full(
            security_server_port,
            "GET",
            "/health",
            headers={"X-Forwarded-For": "203.0.113.10"},
        )
        assert st_health == 200

    server.reset_rate_limiter()


# ---------------------------------------------------------------------------
# Fase 12.3 — Bloco 1 (TDD): Filtro Anti-YouTube Shorts em /proxy/youtube
# ---------------------------------------------------------------------------


def test_extract_youtube_video_ids_filters_out_shorts_and_keeps_horizontal_videos():
    html_payload = """
    {"reelItemRenderer":{"videoId":"SHRT1111111","navigationEndpoint":{"reelWatchEndpoint":{"videoId":"SHRT1111111"}}}}
    {"shortsLockupViewModel":{"entityId":"shorts-shelf-item-SHRT2222222","onTap":{"innertubeCommand":{"reelWatchEndpoint":{"videoId":"SHRT2222222"}}}}}
    {"videoRenderer":{"videoId":"NORM1111111","title":{"runs":[{"text":"Zelda Official Trailer"}]},"navigationEndpoint":{"watchEndpoint":{"videoId":"NORM1111111"}}}}
    {"videoRenderer":{"videoId":"SHRT3333333","thumbnailOverlays":[{"thumbnailOverlayTimeStatusRenderer":{"style":"SHORTS"}}],"navigationEndpoint":{"commandMetadata":{"webCommandMetadata":{"url":"/shorts/SHRT3333333"}}}}}
    {"videoRenderer":{"videoId":"NORM2222222","navigationEndpoint":{"commandMetadata":{"webCommandMetadata":{"url":"/watch?v=NORM2222222"}}}}}
    {"videoRenderer":{"videoId":"NORM1111111","title":{"runs":[{"text":"Duplicado"}]}}}
    <a href="/shorts/SHRT4444444">short link</a>
    {"videoId":"SHRT4444444"}
    """
    ids = server.extract_youtube_video_ids(html_payload, limit=15)
    assert ids == ["NORM1111111", "NORM2222222"]


def test_extract_youtube_video_ids_fallback_on_minimal_generic_payload():
    minimal_html = '{"videoId":"AAA11111111"},{"videoId":"BBB22222222"},{"videoId":"AAA11111111"}'
    ids = server.extract_youtube_video_ids(minimal_html, limit=10)
    assert ids == ["AAA11111111", "BBB22222222"]


def test_get_game_details_hybrid_fetches_rawg_screenshots_and_merges_unique():
    server.GAME_DETAILS_CACHE.clear()

    class _FakeResp:
        def __init__(self, payload: dict):
            self._data = json.dumps(payload).encode("utf-8")

        def read(self):
            return self._data

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

    def _fake_urlopen(req, timeout=2.5):
        url = req.full_url if hasattr(req, "full_url") else str(req)
        if "/api/games?" in url:
            return _FakeResp(
                {
                    "results": [
                        {
                            "id": 999,
                            "name": "Ultimate Doom",
                            "short_screenshots": [
                                {"id": -1, "image": "https://img.rawg/cover.jpg"},
                                {"id": 1, "image": "https://img.rawg/shot1.jpg"},
                            ],
                        }
                    ]
                }
            )
        if "/api/games/999/movies" in url:
            return _FakeResp({"results": []})
        if "/api/games/999/screenshots" in url:
            return _FakeResp(
                {
                    "results": [
                        {"id": 1, "image": "https://img.rawg/shot1.jpg"},
                        {"id": 2, "image": "https://img.rawg/shot2.jpg"},
                        {"id": 3, "image": "https://img.rawg/shot3.jpg"},
                    ]
                }
            )
        return _FakeResp(
            {
                "id": 999,
                "name": "Ultimate Doom",
                "background_image": "https://img.rawg/cover.jpg",
                "background_image_additional": "https://img.rawg/extra.jpg",
            }
        )

    with patch("server._safe_https_urlopen", side_effect=_fake_urlopen):
        details = server.get_game_details_hybrid("Ultimate Doom", rawg_key="test-key")

    assert details is not None
    shot_urls = [s["image"] for s in details.get("short_screenshots", [])]
    assert "https://img.rawg/shot1.jpg" in shot_urls
    assert "https://img.rawg/shot2.jpg" in shot_urls
    assert "https://img.rawg/shot3.jpg" in shot_urls
    assert "https://img.rawg/extra.jpg" in shot_urls
    assert len(shot_urls) == len(set(shot_urls))
    assert details.get("screenshots") == details.get("short_screenshots")
    server.GAME_DETAILS_CACHE.clear()


# ---------------------------------------------------------------------------
# Fase 19.1 — Bloco 1 (TDD): Metadados Reais YouTube em /proxy/youtube
# ---------------------------------------------------------------------------


def test_extract_youtube_videos_metadata_parses_real_fields_and_filters_shorts():
    html_payload = """
    {"reelItemRenderer":{"videoId":"SHRT1111111","navigationEndpoint":{"reelWatchEndpoint":{"videoId":"SHRT1111111"}}}}
    {"shortsLockupViewModel":{"entityId":"shorts-shelf-item-SHRT2222222","onTap":{"innertubeCommand":{"reelWatchEndpoint":{"videoId":"SHRT2222222"}}}}}
    {"videoRenderer":{"videoId":"VIDMETA0001","title":{"runs":[{"text":"Elden Ring — Análise Completa PT-BR \\u0026 Veredito"}]},"ownerText":{"runs":[{"text":"Nautilus"}]},"lengthText":{"simpleText":"18:42"},"shortViewCountText":{"simpleText":"420 mil visualizações"},"navigationEndpoint":{"watchEndpoint":{"videoId":"VIDMETA0001"}}}}
    {"videoRenderer":{"videoId":"SHRT3333333","title":{"runs":[{"text":"Short Clip"}]},"thumbnailOverlays":[{"thumbnailOverlayTimeStatusRenderer":{"style":"SHORTS"}}],"navigationEndpoint":{"commandMetadata":{"webCommandMetadata":{"url":"/shorts/SHRT3333333"}}}}}
    {"videoRenderer":{"videoId":"VIDMETA0002","title":{"runs":[{"text":"Elden Ring Official Launch Trailer 4K"}]},"longBylineText":{"runs":[{"text":"BANDAI NAMCO"}]},"lengthText":{"simpleText":"2:59"},"shortViewCountText":{"simpleText":"12 mi visualizações"},"navigationEndpoint":{"watchEndpoint":{"videoId":"VIDMETA0002"}}}}
    {"videoRenderer":{"videoId":"VIDMETA0001","title":{"runs":[{"text":"Duplicado Ignorado"}]}}}
    """
    videos = server.extract_youtube_videos_metadata(html_payload, limit=15)
    assert [v["id"] for v in videos] == ["VIDMETA0001", "VIDMETA0002"]
    assert videos[0]["title"] == "Elden Ring — Análise Completa PT-BR & Veredito"
    assert videos[0]["channel"] == "Nautilus"
    assert videos[0]["duration"] == "18:42"
    assert videos[0]["views"] == "420 mil visualizações"
    assert videos[0]["thumbnail"] == "https://i.ytimg.com/vi/VIDMETA0001/hqdefault.jpg"
    assert videos[1]["channel"] == "BANDAI NAMCO"
    assert videos[1]["duration"] == "2:59"


def test_proxy_youtube_endpoint_returns_retrocompatible_ids_plus_videos_metadata(
    security_server_port,
):
    server.reset_rate_limiter()
    server.YOUTUBE_CACHE.clear()
    fake_videos = [
        {
            "id": "VIDMETA0001",
            "title": "Zelda Tears of the Kingdom — Gameplay 4K",
            "channel": "Nintendo",
            "duration": "14:25",
            "views": "2,1 mi",
            "thumbnail": "https://i.ytimg.com/vi/VIDMETA0001/hqdefault.jpg",
        },
        {
            "id": "VIDMETA0002",
            "title": "Zelda OST Main Theme",
            "channel": "Vault OST",
            "duration": "5:10",
            "views": "500 mil",
            "thumbnail": "https://i.ytimg.com/vi/VIDMETA0002/hqdefault.jpg",
        },
    ]
    payload = json.dumps({"query": "zelda gameplay"}).encode("utf-8")
    with patch("server.search_youtube_videos", return_value=fake_videos):
        status, _, raw_body = _raw_request_full(
            security_server_port,
            "POST",
            "/proxy/youtube",
            body=payload,
            headers={"Content-Type": "application/json"},
        )
    assert status == 200
    body = json.loads(raw_body.decode("utf-8"))
    assert body["videoId"] == "VIDMETA0001"
    assert body["videoIds"] == ["VIDMETA0001", "VIDMETA0002"]
    assert body["videos"] == fake_videos
    server.YOUTUBE_CACHE.clear()


# ---------------------------------------------------------------------------
# Micro-Patch 19.1b (TDD): Parser JSON ytInitialData + lang="pt-BR" (hl=pt&gl=BR)
# ---------------------------------------------------------------------------


def test_extract_youtube_videos_metadata_parses_yt_initial_data_json_and_ignores_shorts():
    yt_initial_data = {
        "contents": {
            "twoColumnSearchResultsRenderer": {
                "primaryContents": {
                    "sectionListRenderer": {
                        "contents": [
                            {
                                "itemSectionRenderer": {
                                    "contents": [
                                        {
                                            "reelShelfRenderer": {
                                                "items": [
                                                    {
                                                        "reelItemRenderer": {
                                                            "videoId": "SHRT1111111",
                                                            "navigationEndpoint": {
                                                                "reelWatchEndpoint": {
                                                                    "videoId": "SHRT1111111"
                                                                }
                                                            },
                                                        }
                                                    },
                                                    {
                                                        "shortsLockupViewModel": {
                                                            "entityId": "shorts-shelf-item-SHRT2222222",
                                                            "onTap": {
                                                                "innertubeCommand": {
                                                                    "reelWatchEndpoint": {
                                                                        "videoId": "SHRT2222222"
                                                                    }
                                                                }
                                                            },
                                                        }
                                                    },
                                                ]
                                            }
                                        },
                                        {
                                            "videoRenderer": {
                                                "videoId": "JDATA000001",
                                                "title": {
                                                    "runs": [
                                                        {"text": "Hollow Knight — "},
                                                        {"text": "Análise Completa PT-BR"},
                                                    ]
                                                },
                                                "ownerText": {"runs": [{"text": "Nautilus"}]},
                                                "lengthText": {"simpleText": "21:14"},
                                                "shortViewCountText": {
                                                    "simpleText": "850 mil visualizações"
                                                },
                                                "thumbnail": {
                                                    "thumbnails": [
                                                        {
                                                            "url": "https://i.ytimg.com/vi/JDATA000001/hqdefault.jpg?sqp=abc"
                                                        }
                                                    ]
                                                },
                                                "navigationEndpoint": {
                                                    "watchEndpoint": {"videoId": "JDATA000001"}
                                                },
                                            }
                                        },
                                        {
                                            "videoRenderer": {
                                                "videoId": "SHRT3333333",
                                                "title": {"runs": [{"text": "Short Viral"}]},
                                                "thumbnailOverlays": [
                                                    {
                                                        "thumbnailOverlayTimeStatusRenderer": {
                                                            "style": "SHORTS"
                                                        }
                                                    }
                                                ],
                                                "navigationEndpoint": {
                                                    "commandMetadata": {
                                                        "webCommandMetadata": {
                                                            "url": "/shorts/SHRT3333333"
                                                        }
                                                    }
                                                },
                                            }
                                        },
                                        {
                                            "videoRenderer": {
                                                "videoId": "JDATA000002",
                                                "title": {
                                                    "runs": [
                                                        {"text": "Hollow Knight Vale a Pena?"}
                                                    ]
                                                },
                                                "longBylineText": {
                                                    "runs": [{"text": "Cogumelando"}]
                                                },
                                                "lengthText": {"simpleText": "15:08"},
                                                "viewCountText": {
                                                    "simpleText": "320.000 visualizações"
                                                },
                                                "navigationEndpoint": {
                                                    "watchEndpoint": {"videoId": "JDATA000002"}
                                                },
                                            }
                                        },
                                    ]
                                }
                            }
                        ]
                    }
                }
            }
        }
    }
    html = (
        "<!doctype html><html><head></head><body>"
        f"<script>var ytInitialData = {json.dumps(yt_initial_data, ensure_ascii=False)};</script>"
        "</body></html>"
    )
    videos = server.extract_youtube_videos_metadata(html, limit=15)
    assert [v["id"] for v in videos] == ["JDATA000001", "JDATA000002"]
    assert videos[0]["title"] == "Hollow Knight — Análise Completa PT-BR"
    assert videos[0]["channel"] == "Nautilus"
    assert videos[0]["duration"] == "21:14"
    assert videos[0]["views"] == "850 mil visualizações"
    assert videos[0]["thumbnail"] == "https://i.ytimg.com/vi/JDATA000001/hqdefault.jpg"
    assert videos[1]["title"] == "Hollow Knight Vale a Pena?"
    assert videos[1]["channel"] == "Cogumelando"
    assert videos[1]["duration"] == "15:08"


def test_proxy_youtube_lang_pt_br_sends_hl_gl_headers_and_keys_cache(security_server_port):
    server.reset_rate_limiter()
    server.YOUTUBE_CACHE.clear()
    seen_requests = []

    class _FakeResp:
        def __init__(self, vid: str, title: str):
            payload = {
                "contents": {
                    "twoColumnSearchResultsRenderer": {
                        "primaryContents": {
                            "sectionListRenderer": {
                                "contents": [
                                    {
                                        "itemSectionRenderer": {
                                            "contents": [
                                                {
                                                    "videoRenderer": {
                                                        "videoId": vid,
                                                        "title": {"runs": [{"text": title}]},
                                                        "ownerText": {"runs": [{"text": "Canal"}]},
                                                        "lengthText": {"simpleText": "10:00"},
                                                    }
                                                }
                                            ]
                                        }
                                    }
                                ]
                            }
                        }
                    }
                }
            }
            self._data = f"<script>var ytInitialData = {json.dumps(payload)};</script>".encode()

        def read(self):
            return self._data

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

    def _fake_urlopen(req, timeout=6):
        url = req.full_url if hasattr(req, "full_url") else str(req)
        accept_lang = req.get_header("Accept-language") or ""
        seen_requests.append((url, accept_lang))
        if "hl=pt" in url:
            return _FakeResp("PTBRVID0001", "Hollow Knight Análise PT-BR")
        return _FakeResp("GLOBVID0001", "Hollow Knight Global Review")

    with patch("server._safe_https_urlopen", side_effect=_fake_urlopen):
        st1, _, body1 = _raw_request_full(
            security_server_port,
            "POST",
            "/proxy/youtube",
            body=json.dumps({"query": "hollow knight analise", "lang": "pt-BR"}).encode("utf-8"),
            headers={"Content-Type": "application/json"},
        )
        # 2ª chamada sem lang NÃO pode colidir com o cache de pt-BR
        st2, _, body2 = _raw_request_full(
            security_server_port,
            "POST",
            "/proxy/youtube",
            body=json.dumps({"query": "hollow knight analise"}).encode("utf-8"),
            headers={"Content-Type": "application/json"},
        )
        # 3ª chamada repetida com pt-BR usa o cache (não gera nova requisição)
        st3, _, body3 = _raw_request_full(
            security_server_port,
            "POST",
            "/proxy/youtube",
            body=json.dumps({"query": "hollow knight analise", "lang": "pt-BR"}).encode("utf-8"),
            headers={"Content-Type": "application/json"},
        )

    assert st1 == 200 and st2 == 200 and st3 == 200
    assert json.loads(body1.decode("utf-8"))["videoId"] == "PTBRVID0001"
    assert json.loads(body2.decode("utf-8"))["videoId"] == "GLOBVID0001"
    assert json.loads(body3.decode("utf-8"))["videoId"] == "PTBRVID0001"
    assert len(seen_requests) == 2
    assert "hl=pt" in seen_requests[0][0] and "gl=BR" in seen_requests[0][0]
    assert "pt-BR" in seen_requests[0][1]
    assert "hl=pt" not in seen_requests[1][0]
    server.YOUTUBE_CACHE.clear()
