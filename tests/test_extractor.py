from snippet_crawler.extractor import extract

OG_PAGE = """
<html><head><title>Fallback</title>
<meta property="og:title" content="Great Article">
<meta property="og:description" content="A short   description of the article.">
<meta property="og:image" content="/img/hero.jpg">
<meta property="og:site_name" content="Example">
</head><body></body></html>
"""

JSONLD_PAGE = """
<html><head><script type="application/ld+json">
{"@type": "Article", "headline": "LD Title", "description": "LD description",
 "image": ["https://cdn.example.com/a.jpg"]}
</script></head><body></body></html>
"""

HEURISTIC_PAGE = """
<html><head><title>Plain page</title></head><body>
<nav><img src="/logo.png" width="500" height="500"></nav>
<main><p>Short.</p>
<img src="/small.jpg" width="100" height="100">
<img src="/big.jpg" width="1200" height="800">
<p>This is a long enough paragraph to be treated as the main body text of the page, yes.</p>
</main></body></html>
"""


def test_opengraph_wins_and_urls_are_absolute():
    s = extract(OG_PAGE, "https://example.com/post")
    assert s.title == "Great Article"
    assert s.text == "A short description of the article."
    assert s.image_url == "https://example.com/img/hero.jpg"
    assert s.source == "opengraph"


def test_jsonld_fallback():
    s = extract(JSONLD_PAGE, "https://example.com/")
    assert (s.title, s.image_url, s.source) == ("LD Title", "https://cdn.example.com/a.jpg", "jsonld")


def test_heuristics_pick_largest_non_logo_image_and_real_paragraph():
    s = extract(HEURISTIC_PAGE, "https://example.com/")
    assert s.image_url == "https://example.com/big.jpg"
    assert s.text.startswith("This is a long enough paragraph")
    assert s.source == "heuristic"


def test_empty_page_reports_no_content():
    assert extract("<html><body></body></html>", "https://example.com/").status == "no_content"
