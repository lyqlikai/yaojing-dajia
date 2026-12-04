#!/usr/bin/env python3
"""Read-only acceptance check for the authorized test deployment.

Uses the system HTTPS trust store, refuses redirects, makes no owner account,
and never sends application or Cloudflare credentials. Exit 1 means incomplete.
"""
import argparse
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
import json
from pathlib import Path
import urllib.error
import urllib.request

BASE = "https://chat.mfpf.kdns.fr"
CHECKS = [
    ("/healthz", 200, {"status": "ok"}),
    ("/api/v1/me", 401, {"error": "unauthorized"}),
    ("/api/v1/characters", 401, {"error": "unauthorized"}),
    ("/api/v1/llm-api-profiles", 401, {"error": "unauthorized"}),
    ("/api/v1/conversations", 401, {"error": "unauthorized"}),
    ("/api/v1/stats", 401, {"error": "unauthorized"}),
    ("/api/v1/media-configs", 401, {"error": "unauthorized"}),
]


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def check(spec):
    path, expected_status, expected_json = spec
    request = urllib.request.Request(
        BASE + path,
        headers={"Accept": "application/json", "User-Agent": "yaojing-test-acceptance/1"},
    )
    result = {"path": path, "expected_status": expected_status}
    try:
        opener = urllib.request.build_opener(NoRedirect())
        try:
            response = opener.open(request, timeout=20)
        except urllib.error.HTTPError as error:
            response = error
        with response:
            raw = response.read(4096).decode("utf-8", errors="replace")
            result["status"] = response.code
            result["content_type"] = response.headers.get("Content-Type")
            result["server"] = response.headers.get("Server")
            result["cf_ray"] = response.headers.get("CF-Ray")
            # The checked unauthenticated endpoints must never return secrets.
            # Retain only the fixed health/auth payload or a short edge error.
            try:
                payload = json.loads(raw)
            except (ValueError, TypeError):
                payload = None
            result["expected_json_matches"] = payload == expected_json
            if payload == expected_json:
                result["body"] = payload
            elif "1033" in raw:
                result["edge_error"] = "Cloudflare Tunnel error 1033"
            elif raw.strip().startswith("error code:"):
                result["edge_error"] = raw.strip()[:100]
            result["passed"] = (
                response.code == expected_status and payload == expected_json
            )
    except Exception as error:
        result["error"] = str(error)
        result["passed"] = False
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, help="Optional nonsecret JSON evidence path")
    args = parser.parse_args()
    with ThreadPoolExecutor(max_workers=4) as executor:
        checks = list(executor.map(check, CHECKS))
    report = {
        "checked_at_utc": datetime.now(timezone.utc).isoformat(),
        "base_url": BASE,
        "tls_certificate_validation": "enabled; system trust store; no insecure option",
        "redirects": "refused",
        "checks": checks,
        "passed": sum(item["passed"] for item in checks),
        "total": len(checks),
        "complete": all(item["passed"] for item in checks),
    }
    text = json.dumps(report, ensure_ascii=False, indent=2) + "\n"
    if args.output:
        args.output.parent.mkdir(parents=True, exist_ok=True)
        args.output.write_text(text, encoding="utf-8")
    print(text, end="")
    return 0 if report["complete"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
