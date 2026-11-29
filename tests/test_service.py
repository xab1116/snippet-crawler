import httpx
import pytest
import respx

from snippet_crawler import fetcher, service


@pytest.fixture(autouse=True)
def public_dns(monkeypatch):
    # Avoid real DNS in tests; treat example.com as public.
    monkeypatch.setattr(fetcher, "_assert_public_host", lambda host: None)
    service._cache.clear()


@respx.mock
def test_happy_path():
    respx.get("https://example.com/robots.txt").mock(return_value=httpx.Response(404))
    respx.get("https://example.com/p").mock(
        return_value=httpx.Response(
            200,
            headers={"content-type": "text/html"},
            text='<meta property="og:title" content="Hi"><meta property="og:image" content="/a.jpg">',
        )
    )
    s = service.get_snippet("https://example.com/p")
    assert s.status == "ok" and s.title == "Hi" and s.image_url == "https://example.com/a.jpg"


@respx.mock
def test_robots_disallow_is_respected():
    respx.get("https://example.com/robots.txt").mock(
        return_value=httpx.Response(200, text="User-agent: *\nDisallow: /")
    )
    assert service.get_snippet("https://example.com/p").status == "blocked_by_robots"


def test_private_addresses_are_refused(monkeypatch):
    monkeypatch.undo()  # restore real _assert_public_host
    s = service.get_snippet("http://127.0.0.1:8000/admin", use_cache=False)
    assert s.status == "fetch_error"


@respx.mock
def test_non_html_is_rejected():
    respx.get("https://example.com/robots.txt").mock(return_value=httpx.Response(404))
    respx.get("https://example.com/f.pdf").mock(
        return_value=httpx.Response(200, headers={"content-type": "application/pdf"}, content=b"x")
    )
    assert service.get_snippet("https://example.com/f.pdf").status == "fetch_error"
