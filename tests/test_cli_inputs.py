import io
import json
import threading
from contextlib import redirect_stdout
from pathlib import Path

import pytest

from universal_imagegen.cli import main
from universal_imagegen.errors import ProviderError
from universal_imagegen.provider import OpenAICompatibleProvider

FIXTURES = Path(__file__).resolve().parents[1] / "test-fixtures"
CASES = json.loads((FIXTURES / "cli-inputs.json").read_text(encoding="utf-8"))
CONFIG_CASES = json.loads((FIXTURES / "config-inputs.json").read_text(encoding="utf-8"))


@pytest.fixture(autouse=True)
def workspace(tmp_path, monkeypatch):
    monkeypatch.chdir(tmp_path)
    monkeypatch.delenv("IMAGEGEN_CONFIG", raising=False)
    monkeypatch.setenv("IMAGEGEN_BASE_URL", "https://example.invalid/v1")
    monkeypatch.setenv("IMAGEGEN_MODEL", "cli-test")
    (tmp_path / "input.png").write_bytes(b"dry-run fixture")
    (tmp_path / "empty.png").touch()
    (tmp_path / "folder.png").mkdir()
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


@pytest.mark.parametrize("scenario", CONFIG_CASES, ids=lambda case: case["name"])
def test_json_config_error(scenario, tmp_path, capsys):
    if "toml" in scenario:
        (tmp_path / ".imagegen.toml").write_text(scenario["toml"], encoding="utf-8")
    assert main(["config", *scenario.get("args", []), "--json"]) == 2
    captured = capsys.readouterr()
    assert captured.err == ""
    payload = json.loads(captured.out)
    assert payload["error_type"] == "ConfigError"
    assert payload["exit_code"] == 2
    assert scenario["field"] in payload["error"].lower()


def test_utf8_bom_config_with_local_endpoint(tmp_path, capsys):
    (tmp_path / ".imagegen.toml").write_text('[defaults]\nquality = "high"', encoding="utf-8-sig")
    assert main(["config", "--base-url", "http://127.0.0.1:8000/v1/", "--json"]) == 0
    config = json.loads(capsys.readouterr().out)["configuration"]
    assert config["quality"] == "high"
    assert config["base_url"] == "http://127.0.0.1:8000/v1"


def test_bom_files_and_provider_options(capsys):
    args = ["generate", "--prompt-file", "prompt.txt", "--extra-json", '{"seed":42}']
    assert main([*args, "--dry-run", "--json"]) == 0
    payload = json.loads(capsys.readouterr().out)
    assert payload["prompt"] == "Primary request: 白瓷杯"
    assert payload["request"]["extra_body"] == {"seed": 42}
    assert main(["batch", "jobs.jsonl", "--out-dir", "out", "--dry-run", "--json"]) == 0
    assert json.loads(capsys.readouterr().out)["results"][0]["prompt"] == payload["prompt"]


@pytest.mark.parametrize("encoding", ["gbk", "cp1252", "utf-8"])
def test_redirected_json_preserves_unicode_on_success_and_failure(encoding):
    text = "蓝瓷杯🐼"
    for args, expected, field in [
        (["generate", text], 0, "prompt"),
        (["generate", "--prompt-file", f"{text}.txt"], 2, "error"),
    ]:
        buffer = io.BytesIO()
        stream = io.TextIOWrapper(buffer, encoding=encoding, write_through=True)
        with redirect_stdout(stream):
            assert main([*args, "--dry-run", "--json"]) == expected
        payload = json.loads(buffer.getvalue().decode("utf-8"))
        assert text in payload[field]


def test_batch_distinguishes_integral_numbers_and_invalid_fields(tmp_path, capsys):
    jobs = tmp_path / "jobs.jsonl"
    jobs.write_text(
        '{"prompt":"Valid","n":1.0,"output_compression":5.0}\n'
        '{"prompt":"Bad role","input_images":{}}\n'
        '{"prompt":"Bad output","out":"item."}\n',
        encoding="utf-8",
    )
    assert main(["batch", str(jobs), "--out-dir", "out", "--dry-run", "--json"]) == 1
    payload = json.loads(capsys.readouterr().out)
    request = payload["results"][0]["request"]
    assert request["n"] == 1
    assert request["output_compression"] == 5
    assert [failure["line"] for failure in payload["failures"]] == [2, 3]


def test_batch_preserves_order_and_line_numbers(capsys):
    fixture = FIXTURES / "batch-inputs.jsonl"
    assert main(["batch", str(fixture), "--out-dir", "out", "--dry-run", "--json"]) == 1
    payload = json.loads(capsys.readouterr().out)
    assert payload["status"] == "partial"
    assert payload["jobs"] == 10
    assert [len(job["outputs"]) for job in payload["results"]] == [2, 1]
    assert payload["results"][0]["request"]["extra_body"] == {"seed": 42}
    assert [failure["line"] for failure in payload["failures"]] == list(range(4, 12))
    assert all(failure["error_type"] == "RequestError" for failure in payload["failures"])


def test_batch_preflight_before_provider_calls(tmp_path, monkeypatch, capsys):
    calls = []

    def generate(self, payload):
        calls.append(payload["prompt"])
        if payload["prompt"].endswith("fail"):
            raise ProviderError("fixture error")
        return {"data": [{"b64_json": "aW1hZ2U="}]}

    monkeypatch.setattr(OpenAICompatibleProvider, "generate", generate)
    jobs = tmp_path / "jobs.jsonl"
    args = ["batch", str(jobs), "--out-dir", "out", "--json"]
    jobs.write_text(
        '# Variants\n{"prompt":"Card","out":"card","n":2}\n\n'
        '{"prompt":"Other","out":"card-1.png"}\n',
        encoding="utf-8",
    )
    assert main([*args, "--force"]) == 2
    error = json.loads(capsys.readouterr().out)["error"]
    assert "lines 2 and 4" in error and "card-1.png" in error
    assert calls == []

    jobs.write_text('"Valid"\n{"prompt":"Invalid","n":0}\n', encoding="utf-8")
    assert main([*args, "--fail-fast"]) == 1
    assert json.loads(capsys.readouterr().out)["failures"][0]["line"] == 2
    assert calls == []

    jobs.write_text('"OK"\n"fail"\n"skip"\n', encoding="utf-8")
    assert main([*args, "--concurrency", "1", "--fail-fast"]) == 1
    payload = json.loads(capsys.readouterr().out)
    assert len(payload["results"]) == 1
    assert payload["failures"][0]["error"] == "fixture error"
    assert calls == ["Primary request: OK", "Primary request: fail"]


def test_fail_fast_keeps_in_flight_failures(tmp_path, monkeypatch, capsys):
    barrier = threading.Barrier(2, timeout=5)

    def generate(self, payload):
        barrier.wait()
        raise ProviderError("simultaneous failure")

    monkeypatch.setattr(OpenAICompatibleProvider, "generate", generate)
    jobs = tmp_path / "jobs.jsonl"
    jobs.write_text('"first"\n"second"\n"skip"\n', encoding="utf-8")
    args = ["batch", str(jobs), "--out-dir", "out", "--concurrency", "2", "--json"]
    assert main([*args, "--fail-fast"]) == 1
    payload = json.loads(capsys.readouterr().out)
    assert [failure["job"] for failure in payload["failures"]] == [1, 2]
    assert all(failure["error_type"] == "ProviderError" for failure in payload["failures"])
