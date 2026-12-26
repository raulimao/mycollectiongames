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
