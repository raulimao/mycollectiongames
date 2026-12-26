import http.client
import socketserver
import threading
import time
from pathlib import Path
from unittest.mock import Mock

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
