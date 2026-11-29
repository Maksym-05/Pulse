import http.client
import json
import threading

import pytest

from pulse.config import Settings
from pulse.server import serve


@pytest.fixture(scope="module")
def server(db_path):
    s = Settings()
    s = Settings(**{**s.__dict__, "db_path": db_path, "provider": "mock", "admin_hash": ""})
    httpd = serve("127.0.0.1", 0, s)
    t = threading.Thread(target=httpd.serve_forever, daemon=True)
    t.start()
    yield httpd.server_address[1]
    httpd.shutdown()


def req(port, method, path, body=None, headers=None):
    c = http.client.HTTPConnection("127.0.0.1", port, timeout=10)
    c.request(method, path, body=json.dumps(body) if body is not None else None, headers=headers or {})
    r = c.getresponse()
    return r.status, r.read()


def test_status_ok(server):
    assert req(server, "GET", "/api/status")[0] == 200


def test_dns_rebinding_host_is_refused(server):
    assert req(server, "GET", "/api/transactions", headers={"Host": "evil.example"})[0] == 421


def test_cross_origin_post_is_refused(server):
    status, _ = req(server, "POST", "/api/settings", {"provider": "mock"}, {"Origin": "https://evil.example"})
    assert status == 403


def test_download_never_contains_secrets(server):
    import io
    import zipfile

    status, body = req(server, "GET", "/download/pulse.zip")
    assert status == 200
    names = zipfile.ZipFile(io.BytesIO(body)).namelist()
    assert not any(n.endswith("/.env") or "/data/" in n or "_private" in n for n in names)


def test_security_headers(server):
    c = http.client.HTTPConnection("127.0.0.1", server, timeout=10)
    c.request("GET", "/")
    r = c.getresponse()
    assert "frame-ancestors" in r.getheader("Content-Security-Policy") and r.getheader("X-Content-Type-Options") == "nosniff"
