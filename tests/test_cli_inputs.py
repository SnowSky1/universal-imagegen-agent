import json
from pathlib import Path

import pytest

from universal_imagegen.cli import main

CASES = json.loads(
    (Path(__file__).resolve().parents[1] / "test-fixtures" / "cli-inputs.json").read_text(
        encoding="utf-8"
    )
)


@pytest.fixture(autouse=True)
def workspace(tmp_path, monkeypatch):
    monkeypatch.chdir(tmp_path)
    monkeypatch.delenv("IMAGEGEN_CONFIG", raising=False)
    monkeypatch.setenv("IMAGEGEN_BASE_URL", "https://example.invalid/v1")
    monkeypatch.setenv("IMAGEGEN_MODEL", "cli-test")
    (tmp_path / "input.png").write_bytes(b"dry-run fixture")
    (tmp_path / "invalid.txt").write_bytes(b"\xff\xff")
    (tmp_path / "prompt.txt").write_text("白瓷杯", encoding="utf-8-sig")
    (tmp_path / "jobs.jsonl").write_text(
        '{"prompt":"白瓷杯","out":"mug.png"}\n', encoding="utf-8-sig"
    )


@pytest.mark.parametrize("scenario", CASES, ids=lambda case: case["name"])
def test_json_request_error(scenario, capsys):
    assert main([*scenario["args"], "--dry-run", "--json"]) == 2
    captured = capsys.readouterr()
    assert captured.err == ""
    payload = json.loads(captured.out)
    assert payload["status"] == "error"
    assert payload["error_type"] == "RequestError"
    assert payload["exit_code"] == 2
    assert scenario["contains"].lower() in payload["error"].lower()


def test_bom_files_and_provider_options(capsys):
    args = ["generate", "--prompt-file", "prompt.txt", "--extra-json", '{"seed":42}']
    assert main([*args, "--dry-run", "--json"]) == 0
    payload = json.loads(capsys.readouterr().out)
    assert payload["prompt"] == "Primary request: 白瓷杯"
    assert payload["request"]["extra_body"] == {"seed": 42}
    assert main(["batch", "jobs.jsonl", "--out-dir", "out", "--dry-run", "--json"]) == 0
    assert json.loads(capsys.readouterr().out)["results"][0]["prompt"] == payload["prompt"]
