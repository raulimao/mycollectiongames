import json
import socketserver
import threading
import time
import urllib.request
from unittest.mock import patch

import pytest

from server import GameVaultHandler

TEST_PORT = 5556


@pytest.fixture(scope="module", autouse=True)
def test_server():
    socketserver.TCPServer.allow_reuse_address = True
    httpd = socketserver.TCPServer(("", TEST_PORT), GameVaultHandler)
    thread = threading.Thread(target=httpd.serve_forever, daemon=True)
    thread.start()
    time.sleep(0.5)  # Aguarda o servidor subir localmente
    yield
    httpd.shutdown()
    httpd.server_close()


def test_hltb_proxy_integration():
    mock_items = [
        {
            "game_name": "The Witcher 3: Wild Hunt",
            "game_image": "witcher.jpg",
            "comp_main": 180000,
            "comp_plus": 360000,
            "comp_100": 540000,
        }
    ]

    with patch("server.fetch_hltb_direct", return_value=mock_items):
        req = urllib.request.Request(
            f"http://localhost:{TEST_PORT}/proxy/hltb", method="POST"
        )
        req.add_header("Content-Type", "application/json")
        data = json.dumps({"searchTerms": ["The Witcher 3"]}).encode("utf-8")

        response = urllib.request.urlopen(req, data=data, timeout=5)
        assert response.status == 200
        result = json.loads(response.read().decode("utf-8"))

        assert "data" in result
        assert len(result["data"]) == 1
        assert result["data"][0]["game_name"] == "The Witcher 3: Wild Hunt"


def test_rawg_search_proxy_integration():
    mock_results = [
        {
            "id": 292030,
            "name": "The Witcher 3",
            "background_image": "http://img.jpg",
            "metacritic": 93,
        }
    ]

    with patch("server.search_games_hybrid", return_value=mock_results):
        req = urllib.request.Request(
            f"http://localhost:{TEST_PORT}/proxy/rawg/search", method="POST"
        )
        req.add_header("Content-Type", "application/json")
        data = json.dumps({"query": "Witcher"}).encode("utf-8")

        response = urllib.request.urlopen(req, data=data, timeout=5)
        assert response.status == 200
        result = json.loads(response.read().decode("utf-8"))

        assert "results" in result
        assert len(result["results"]) == 1
        assert result["results"][0]["id"] == 292030


def test_unknown_post_endpoint_returns_404():
    req = urllib.request.Request(
        f"http://localhost:{TEST_PORT}/proxy/unknown", method="POST"
    )
    req.add_header("Content-Type", "application/json")
    data = json.dumps({"any": "value"}).encode("utf-8")

    try:
        urllib.request.urlopen(req, data=data, timeout=5)
        assert False, "Deveria ter retornado HTTP 404"
    except urllib.error.HTTPError as err:
        assert err.code == 404
        body = json.loads(err.read().decode("utf-8"))
        assert "error" in body


def test_health_check_endpoint():
    req = urllib.request.Request(f"http://localhost:{TEST_PORT}/health", method="GET")
    response = urllib.request.urlopen(req, timeout=5)
    assert response.status == 200
    body = json.loads(response.read().decode("utf-8"))
    assert body.get("status") == "ok"
    assert "timestamp" in body


def test_options_cors_preflight():
    req = urllib.request.Request(
        f"http://localhost:{TEST_PORT}/proxy/rawg/search",
        method="OPTIONS",
        headers={"Origin": f"http://localhost:{TEST_PORT}"},
    )
    response = urllib.request.urlopen(req, timeout=5)
    assert response.status == 200
    assert response.headers.get("Access-Control-Allow-Origin") == f"http://localhost:{TEST_PORT}"
    assert "Origin" in (response.headers.get("Vary") or "")
    assert "Authorization" in response.headers.get("Access-Control-Allow-Headers", "")
    assert response.headers.get("Content-Length") == "0"


def test_pwa_manifest_and_icons_served():
    manifest_req = urllib.request.Request(f"http://localhost:{TEST_PORT}/manifest.json", method="GET")
    manifest_res = urllib.request.urlopen(manifest_req, timeout=5)
    assert manifest_res.status == 200
    manifest = json.loads(manifest_res.read().decode("utf-8"))
    assert manifest["display"] == "standalone"
    assert manifest["short_name"] == "GameVault"
    icon_srcs = {item["src"] for item in manifest.get("icons", [])}
    assert "icons/icon-192.png" in icon_srcs
    assert "icons/icon-512.png" in icon_srcs

    for icon_path in ("/icons/icon-192.png", "/icons/icon-512.png"):
        icon_req = urllib.request.Request(f"http://localhost:{TEST_PORT}{icon_path}", method="GET")
        icon_res = urllib.request.urlopen(icon_req, timeout=5)
        assert icon_res.status == 200
        assert "image/png" in (icon_res.headers.get("Content-Type") or "")
        raw_bytes = icon_res.read()
        assert raw_bytes.startswith(b"\x89PNG\r\n\x1a\n")
        assert len(raw_bytes) > 100

    svg_req = urllib.request.Request(f"http://localhost:{TEST_PORT}/icons/icon.svg", method="GET")
    svg_res = urllib.request.urlopen(svg_req, timeout=5)
    assert svg_res.status == 200
    assert b"<svg" in svg_res.read()


def test_ui_submodules_served_via_whitelist():
    for path in (
        "/js/modules/ui/charts.js",
        "/js/modules/ui/modals.js",
        "/js/modules/ui/recommendations.js",
        "/js/modules/ui/commandPalette.js",
        "/js/utils/commandPalette.js",
    ):
        req = urllib.request.Request(f"http://localhost:{TEST_PORT}{path}", method="GET")
        res = urllib.request.urlopen(req, timeout=5)
        assert res.status == 200
        assert "javascript" in (res.headers.get("Content-Type") or "").lower()
        assert len(res.read()) > 50


def test_tv_submodules_served_via_whitelist():
    for path in (
        "/js/modules/tv/state.js",
        "/js/modules/tv/audio.js",
        "/js/modules/tv/playerEngine.js",
        "/js/modules/tv/discovery.js",
        "/js/modules/tv/uiShell.js",
    ):
        req = urllib.request.Request(f"http://localhost:{TEST_PORT}{path}", method="GET")
        res = urllib.request.urlopen(req, timeout=5)
        assert res.status == 200
        assert "javascript" in (res.headers.get("Content-Type") or "").lower()
        assert len(res.read()) > 50

    css_req = urllib.request.Request(f"http://localhost:{TEST_PORT}/css/tv.css", method="GET")
    css_res = urllib.request.urlopen(css_req, timeout=5)
    assert css_res.status == 200
    assert "text/css" in (css_res.headers.get("Content-Type") or "").lower()
    assert "no-cache" in (css_res.headers.get("Cache-Control") or "").lower()
    assert len(css_res.read()) > 100


def test_static_revalidation_cache_control_etag_and_304():
    import http.client

    def _raw_get(path: str, headers: dict[str, str] | None = None):
        conn = http.client.HTTPConnection("127.0.0.1", TEST_PORT, timeout=5)
        try:
            conn.request("GET", path, headers=headers or {})
            resp = conn.getresponse()
            body = resp.read()
            return resp.status, {k.lower(): v for k, v in resp.getheaders()}, body
        finally:
            conn.close()

    # 1. HTML, JS e CSS devem retornar 200 com Cache-Control: no-cache + ETag nao vazio
    etags: dict[str, str] = {}
    for path in (
        "/js/utils/tvHelpers.js",
        "/js/modules/tv/state.js",
        "/index.html",
        "/css/tokens.css",
    ):
        status, headers, body = _raw_get(path)
        assert status == 200, f"{path} retornou {status}"
        assert "no-cache" in (headers.get("cache-control") or "").lower(), f"{path} sem no-cache"
        etag = headers.get("etag") or ""
        assert etag.startswith('"') and etag.endswith('"') and len(etag) >= 10, f"ETag invalido: {etag}"
        assert len(body) > 50
        etags[path] = etag

    # 2. If-None-Match igual ao ETag atual -> 304 Not Modified sem corpo, preservando ETag e seguranca
    tv_etag = etags["/js/utils/tvHelpers.js"]
    st_304, hdr_304, body_304 = _raw_get("/js/utils/tvHelpers.js", {"If-None-Match": tv_etag})
    assert st_304 == 304
    assert body_304 == b""
    assert hdr_304.get("etag") == tv_etag
    assert "no-cache" in (hdr_304.get("cache-control") or "").lower()
    assert hdr_304.get("x-content-type-options") == "nosniff"
    assert "default-src" in (hdr_304.get("content-security-policy") or "")

    # 3. If-None-Match stale -> 200 OK com conteudo atualizado
    st_stale, hdr_stale, body_stale = _raw_get("/js/utils/tvHelpers.js", {"If-None-Match": '"stale-etag"'})
    assert st_stale == 200
    assert b"MAX_TV_HISTORY_ITEMS" in body_stale
    assert hdr_stale.get("etag") == tv_etag

    # 4. Icones continuam retornando 200 OK com ETag e Cache-Control adequado
    st_icon, hdr_icon, body_icon = _raw_get("/icons/icon-192.png")
    assert st_icon == 200
    assert body_icon.startswith(b"\x89PNG\r\n\x1a\n")
    assert hdr_icon.get("etag")
    assert hdr_icon.get("cache-control")


def test_pagination_helpers_served_with_revalidation():
    req = urllib.request.Request(
        f"http://localhost:{TEST_PORT}/js/utils/paginationHelpers.js",
        method="GET",
    )
    res = urllib.request.urlopen(req, timeout=5)
    assert res.status == 200
    assert "javascript" in (res.headers.get("Content-Type") or "").lower()
    assert "no-cache" in (res.headers.get("Cache-Control") or "").lower()
    etag = res.headers.get("ETag") or ""
    assert etag.startswith('"') and etag.endswith('"') and len(etag) >= 10
    body = res.read()
    assert b"computeGridBatchSize" in body


def test_dna_engine_served_with_revalidation():
    req = urllib.request.Request(
        f"http://localhost:{TEST_PORT}/js/utils/dnaEngine.js",
        method="GET",
    )
    res = urllib.request.urlopen(req, timeout=5)
    assert res.status == 200
    assert "javascript" in (res.headers.get("Content-Type") or "").lower()
    assert "no-cache" in (res.headers.get("Cache-Control") or "").lower()
    etag = res.headers.get("ETag") or ""
    assert etag.startswith('"') and etag.endswith('"') and len(etag) >= 10
    body = res.read()
    assert b"buildUserDNAProfile" in body


def test_discover_css_served_with_revalidation():
    req = urllib.request.Request(
        f"http://localhost:{TEST_PORT}/css/discover.css",
        method="GET",
    )
    res = urllib.request.urlopen(req, timeout=5)
    assert res.status == 200
    assert "text/css" in (res.headers.get("Content-Type") or "").lower()
    assert "no-cache" in (res.headers.get("Cache-Control") or "").lower()
    etag = res.headers.get("ETag") or ""
    assert etag.startswith('"') and etag.endswith('"') and len(etag) >= 10
    body = res.read()
    assert b"@layer components" in body


def test_showcase_assets_served_with_revalidation():
    expected_assets = (
        ("/css/showcase.css", "text/css", b"@layer components"),
        ("/js/utils/showcaseHelpers.js", "javascript", b"buildShowcaseItemModel"),
        ("/js/modules/ui/showcase.js", "javascript", b"mountShowcaseView"),
    )
    for path, mime_sub, marker in expected_assets:
        req = urllib.request.Request(f"http://localhost:{TEST_PORT}{path}", method="GET")
        res = urllib.request.urlopen(req, timeout=5)
        assert res.status == 200, f"{path} retornou {res.status}"
        assert mime_sub in (res.headers.get("Content-Type") or "").lower()
        assert "no-cache" in (res.headers.get("Cache-Control") or "").lower()
        etag = res.headers.get("ETag") or ""
        assert etag.startswith('"') and etag.endswith('"') and len(etag) >= 10
        assert marker in res.read()


def test_detail_modal_assets_served_with_revalidation():
    expected_assets = (
        ("/css/detail-modal.css", "text/css", b"@layer components"),
        ("/js/utils/gameDetailHelpers.js", "javascript", b"categorizeDetailTags"),
        ("/js/modules/ui/gameDetailModal.js", "javascript", b"openGameDetails"),
    )
    for path, mime_sub, marker in expected_assets:
        req = urllib.request.Request(f"http://localhost:{TEST_PORT}{path}", method="GET")
        res = urllib.request.urlopen(req, timeout=5)
        assert res.status == 200, f"{path} retornou {res.status}"
        assert mime_sub in (res.headers.get("Content-Type") or "").lower()
        assert "no-cache" in (res.headers.get("Cache-Control") or "").lower()
        etag = res.headers.get("ETag") or ""
        assert etag.startswith('"') and etag.endswith('"') and len(etag) >= 10
        assert marker in res.read()


def test_form_modal_assets_served_with_revalidation():
    expected_assets = (
        ("/css/form-modal.css", "text/css", b"@layer components"),
        ("/js/utils/gameFormHelpers.js", "javascript", b"sanitizeGameFormPayload"),
    )
    for path, mime_sub, marker in expected_assets:
        req = urllib.request.Request(f"http://localhost:{TEST_PORT}{path}", method="GET")
        res = urllib.request.urlopen(req, timeout=5)
        assert res.status == 200, f"{path} retornou {res.status}"
        assert mime_sub in (res.headers.get("Content-Type") or "").lower()
        assert "no-cache" in (res.headers.get("Cache-Control") or "").lower()
        etag = res.headers.get("ETag") or ""
        assert etag.startswith('"') and etag.endswith('"') and len(etag) >= 10
        assert marker in res.read()


def test_gametv_media_session_and_pip_assets_served_with_revalidation():
    expected_assets = (
        ("/js/modules/tv/mediaSession.js", "javascript", b"syncTVMediaSession"),
        ("/js/modules/pipManager.js", "javascript", b"openDocumentPiP"),
    )
    for path, mime_sub, marker in expected_assets:
        req = urllib.request.Request(f"http://localhost:{TEST_PORT}{path}", method="GET")
        res = urllib.request.urlopen(req, timeout=5)
        assert res.status == 200, f"{path} retornou {res.status}"
        assert mime_sub in (res.headers.get("Content-Type") or "").lower()
        assert "no-cache" in (res.headers.get("Cache-Control") or "").lower()
        etag = res.headers.get("ETag") or ""
        assert etag.startswith('"') and etag.endswith('"') and len(etag) >= 10
        assert marker in res.read()


def test_tv_pip_host_assets_and_referrer_policy():
    # 1. Raiz / deve manter Referrer-Policy strict-origin-when-cross-origin + X-Frame-Options DENY
    root_req = urllib.request.Request(f"http://localhost:{TEST_PORT}/", method="GET")
    root_res = urllib.request.urlopen(root_req, timeout=5)
    assert root_res.status == 200
    assert root_res.headers.get("Referrer-Policy") == "strict-origin-when-cross-origin"
    assert root_res.headers.get("X-Frame-Options") == "DENY"
    assert "frame-ancestors 'none'" in (root_res.headers.get("Content-Security-Policy") or "")

    # 2. /tv-pip-host.html deve ser servido em same-origin com Referrer-Policy correto, SAMEORIGIN/frame-ancestors 'self' e zero script inline
    host_req = urllib.request.Request(
        f"http://localhost:{TEST_PORT}/tv-pip-host.html?videoId=dQw4w9WgXcQ&start=42",
        method="GET",
    )
    host_res = urllib.request.urlopen(host_req, timeout=5)
    assert host_res.status == 200
    assert "text/html" in (host_res.headers.get("Content-Type") or "").lower()
    assert host_res.headers.get("Referrer-Policy") == "strict-origin-when-cross-origin"
    assert host_res.headers.get("X-Frame-Options") == "SAMEORIGIN"
    assert "frame-ancestors 'self'" in (host_res.headers.get("Content-Security-Policy") or "")
    assert "no-cache" in (host_res.headers.get("Cache-Control") or "").lower()
    host_etag = host_res.headers.get("ETag") or ""
    assert host_etag.startswith('"') and host_etag.endswith('"') and len(host_etag) >= 10
    host_html = host_res.read().decode("utf-8")
    assert 'name="referrer" content="strict-origin-when-cross-origin"' in host_html
    assert "/js/modules/tv/pipHost.js" in host_html
    assert "onclick=" not in host_html
    assert "style=" not in host_html

    # 3. /js/modules/tv/pipHost.js e /css/pip-host.css servidos com no-cache + ETag
    for path, mime_sub, marker in (
        ("/js/modules/tv/pipHost.js", "javascript", b"buildYouTubeEmbedUrl"),
        ("/css/pip-host.css", "text/css", b".pip-host-root"),
    ):
        req = urllib.request.Request(f"http://localhost:{TEST_PORT}{path}", method="GET")
        res = urllib.request.urlopen(req, timeout=5)
        assert res.status == 200, f"{path} retornou {res.status}"
        assert mime_sub in (res.headers.get("Content-Type") or "").lower()
        assert "no-cache" in (res.headers.get("Cache-Control") or "").lower()
        assert res.headers.get("Referrer-Policy") == "strict-origin-when-cross-origin"
        etag = res.headers.get("ETag") or ""
        assert etag.startswith('"') and etag.endswith('"') and len(etag) >= 10
        assert marker in res.read()



