from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import patch

import pytest

from app.services import pdf_documents as pdf
from app.services.llm.base import OpenAICompatibleProvider


def _page(number: int, paragraphs: int = 30) -> str:
    return "\n".join(f"Paragraph {i} on page {number} explains one idea with a few supporting words." for i in range(paragraphs))


def test_scanned_pdf_without_a_text_layer_is_rejected_with_a_clear_message():
    with pytest.raises(pdf.PdfProblem, match="scanned"):
        pdf.clean_pages(["", "  ", "\n"])


def test_too_many_pages_or_characters_is_rejected():
    with pytest.raises(pdf.PdfProblem, match="too large"):
        pdf.clean_pages(["x"] * (pdf.MAX_PAGES + 1))
    with pytest.raises(pdf.PdfProblem, match="too large"):
        pdf.clean_pages(["word " * 12_000] * 60)


def test_pages_are_normalised_and_page_breaks_cannot_be_injected():
    pages = pdf.clean_pages(["  Title \t here \n\n\n body\f text  ", "second page " * 10])
    assert pages[0] == "Title here\nbody text"
    assert pdf.split_pages(pdf.join_pages(pages)) == pages


def test_size_class_small_is_only_a_few_pages():
    # ~25 lines of ~80 characters is a normal, ~500-token page.
    four_pages = pdf.join_pages([_page(n, 25) for n in range(1, 5)])
    fifteen_pages = pdf.join_pages([_page(n, 25) for n in range(1, 16)])
    assert pdf.size_class_for(four_pages) == "small"
    assert pdf.size_class_for(fifteen_pages) == "large"


def test_outline_is_validated_sorted_and_maps_pages_to_the_most_specific_heading():
    outline = pdf.parse_outline([
        {"title": "Chapter 2", "page": 10},
        {"title": "Intro", "page": 1},
        {"title": "2.1 Details", "page": 12, "depth": 1},
        {"title": "Out of range", "page": 99},
        {"title": "", "page": 3},
        {"title": "Bad page", "page": "4"},
    ], page_count=20)
    assert [entry.title for entry in outline] == ["Intro", "Chapter 2", "2.1 Details"]
    assert pdf.section_for_page(outline, 5) == "Intro"
    assert pdf.section_for_page(outline, 11) == "Chapter 2"
    assert pdf.section_for_page(outline, 15) == "2.1 Details"
    assert pdf.section_for_page([], 3) is None


def test_chunks_remember_their_pages_sections_and_overlap():
    pages = [_page(n) for n in range(1, 6)]
    outline = pdf.parse_outline([{"title": "Intro", "page": 1}, {"title": "Body", "page": 3}], 5)
    chunks = pdf.chunk_pages(pages, outline)

    assert len(chunks) > 5
    assert [chunk.index for chunk in chunks] == list(range(len(chunks)))
    assert all(chunk.token_count <= pdf.CHUNK_TOKENS + 10 for chunk in chunks)
    assert chunks[0].page_start == 1 and chunks[-1].page_end == 5
    assert all(chunk.page_start <= chunk.page_end for chunk in chunks)
    assert chunks[0].section_title == "Intro"
    assert chunks[-1].section_title == "Body"
    # Consecutive chunks share their boundary text.
    last_line_of_first = chunks[0].text.splitlines()[-1]
    assert last_line_of_first in chunks[1].text
    # Every paragraph of the document ends up in some chunk.
    joined = "\n".join(chunk.text for chunk in chunks)
    assert all(line in joined for page in pages for line in page.splitlines())


def test_chunking_splits_huge_arabic_paragraphs_without_losing_text():
    sentence = "هذا نص عربي طويل يشرح فكرة مهمة عن الذكاء الاصطناعي وتطبيقاته العملية. "
    chunks = pdf.chunk_pages([sentence * 200])
    assert len(chunks) > 3
    assert all(chunk.token_count <= pdf.CHUNK_TOKENS + 10 for chunk in chunks)
    assert all(chunk.page_start == chunk.page_end == 1 for chunk in chunks)


def test_a_local_pdf_keeps_only_its_file_name_never_its_path():
    assert pdf.pdf_source_url("file:///C:/Users/someone/Secret%20Folder/Book.pdf", None) == "file:///Book.pdf"
    assert pdf.pdf_source_url(None, "Notes.pdf") == "file:///Notes.pdf"
    assert pdf.pdf_source_url("https://Example.com/doc.pdf?utm_source=x", None) == "https://example.com/doc.pdf"


def test_only_large_pdfs_are_indexed_and_stalled_runs_are_retried():
    now = datetime.now(timezone.utc)

    def body(**kwargs):
        values = {"size_class": "large", "index_status": "none", "updated_at": now, "embedding_model": None}
        return SimpleNamespace(**{**values, **kwargs})

    assert not pdf.needs_indexing(body(size_class="small"))
    assert pdf.needs_indexing(body())
    assert pdf.needs_indexing(body(index_status="failed"))
    assert not pdf.needs_indexing(body(index_status="indexing"), now)
    assert pdf.needs_indexing(body(index_status="indexing", updated_at=now - timedelta(minutes=11)), now)
    assert not pdf.needs_indexing(body(index_status="ready", embedding_model="multilingual-e5-large"))
    assert pdf.needs_indexing(body(index_status="ready", embedding_model="an-older-model"))


@pytest.mark.asyncio
async def test_embed_returns_vectors_in_input_order_with_billed_tokens():
    class Response:
        is_error = False
        status_code = 200
        headers: dict[str, str] = {}

        def json(self):
            return {
                "data": [{"index": 1, "embedding": [0.2]}, {"index": 0, "embedding": [0.1]}],
                "usage": {"prompt_tokens": 7},
            }

    class Client:
        def __init__(self):
            self.payload = None

        async def post(self, url, headers, json):
            self.payload = (url, json)
            return Response()

    client = Client()
    provider = OpenAICompatibleProvider(base_url="https://x/v1", api_key="k", model="m", provider_name="t")
    with patch("app.services.llm.base.shared_client", return_value=client):
        vectors, tokens = await provider.embed(["a", "b"], model="multilingual-e5-large")
    assert vectors == [[0.1], [0.2]]
    assert tokens == 7
    assert client.payload == ("https://x/v1/embeddings", {"model": "multilingual-e5-large", "input": ["a", "b"]})
