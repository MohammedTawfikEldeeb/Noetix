from app.schemas.library import ChatMessageCreate, HighlightCreate, PdfCreate, WebPageCreate
from app.services.pdf_documents import clean_pages, pdf_source_url


def test_pdf_text_title_and_outline_lose_nul_characters():
    body = PdfCreate(
        title="Prob\x00ability",
        file_sha256="a" * 64,
        pages=["The chain\x00 rule of conditional probability. " * 3],
        outline=[{"title": "Chain\x00 rule", "page": 1}],
    )

    assert body.title == "Probability"
    assert body.outline[0].title == "Chain rule"
    assert "\x00" not in "".join(clean_pages(body.pages))


def test_other_stored_text_loses_nul_characters():
    page = WebPageCreate(url="https://example.com", title="T", extracted_text="a\x00b")
    highlight = HighlightCreate(selected_text="a\x00b", anchor_data={"exact": "a\x00b"})

    assert page.extracted_text == "ab"
    assert highlight.selected_text == "ab"
    assert highlight.anchor_data == {"exact": "ab"}
    assert ChatMessageCreate(body="why\x00?").body == "why?"


def test_local_file_name_from_url_has_no_nul():
    assert pdf_source_url("file:///C:/docs/lec%00ture.pdf", None) == "file:///lecture.pdf"
