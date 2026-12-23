import io
from pathlib import Path

import pytest

from universal_imagegen.errors import OutputError
from universal_imagegen.output import extract_response_data, write_outputs


@pytest.mark.parametrize("invalid", ["!!!!", "AAA", "A===", 42])
def test_invalid_base64_is_an_output_error(invalid):
    with pytest.raises(OutputError, match="invalid base64 for image 1"):
        extract_response_data({"data": [{"b64_json": invalid}]})


@pytest.mark.parametrize("data", [42, {}, "", [None]])
def test_malformed_data_is_an_output_error(data):
    with pytest.raises(OutputError):
        extract_response_data({"data": data})


def test_empty_image_download(monkeypatch):
    empty = io.BytesIO()
    empty.headers = {}
    monkeypatch.setattr("urllib.request.urlopen", lambda request, timeout: empty)
    with pytest.raises(OutputError, match="empty"):
        extract_response_data({"data": [{"url": "https://example.invalid/image.png"}]})


def test_output_directory_failure(tmp_path: Path):
    file = tmp_path / "existing.png"
    file.write_bytes(b"previous")
    with pytest.raises(OutputError, match="output directory"):
        write_outputs([b"new"], (file / "child.png",), force=True)
    assert file.read_bytes() == b"previous"
