"""A made-up Deribit for the full-path test (browser, web app, service, worker, database).

``create_exchange`` already sends every ccxt call through ``WORKER_EGRESS_PROXY_URL`` when
``WORKER_EGRESS_PROXY_APPLIES_TO_CCXT`` is on, so this file is that proxy: it answers
``CONNECT www.deribit.com:443`` itself with a throwaway certificate and refuses every other host
with a 502. No request leaves the machine, and no product code knows it is being tested.

Every value below is invented. The account, in USDC (day 101 is ``--last-day``):

  day   what happens                     balance after   return of the day
    1   deposit 10,000.00                    10,000.00   none (the account opens)
   11   settlement  +1,000.00                11,000.00   +1,000 / 10,000 = +10 %
   21   settlement  -1,100.00                 9,900.00   -1,100 / 11,000 = -10 %
   31   08:00 settlement +495.00             10,395.00     +495 /  9,900 =  +5 %
        12:00 deposit 10,395.00              20,790.00   a deposit is not a return
  101   settlement    -207.90                20,582.10  -207.90 / 20,790 =  -1 %
  every other day from 2 to 100: nothing, 0 %

The figures worked out from it stand in ``e2e/full-path.spec.ts`` and
``tests/test_fullpath_fake_deribit.py``.

Run: ``python tests/fullpath_fake_deribit.py --port 8099 --last-day 2026-01-31 --ca-out ca.pem``
"""

from __future__ import annotations

import argparse
import hashlib
import hmac
import json
import re
import ssl
import subprocess
import sys
import tempfile
from datetime import date, datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, urlsplit

HOST = "www.deribit.com"

# client id -> (client secret, granted scope, account number)
KEYS = {
    "fullpath-read-only": (
        "fullpath-read-only-secret",
        "account:read trade:read wallet:read",
        900001,
    ),
    "fullpath-can-trade": (
        "fullpath-can-trade-secret",
        "account:read trade:read_write wallet:read",
        900002,
    ),
}

# (day, hour UTC, type, change, balance after)
STATEMENT = [
    (1, 6, "deposit", 10000.00, 10000.00),
    (11, 8, "settlement", 1000.00, 11000.00),
    (21, 8, "settlement", -1100.00, 9900.00),
    (31, 8, "settlement", 495.00, 10395.00),
    (31, 12, "deposit", 10395.00, 20790.00),
    (101, 8, "settlement", -207.90, 20582.10),
]
CLOSING_BALANCE = 20582.10


def statement_rows(last_day: date) -> list[dict[str, Any]]:
    rows = []
    for i, (day, hour, kind, change, balance) in enumerate(STATEMENT, start=1):
        on = last_day - timedelta(days=101 - day)
        at = datetime(on.year, on.month, on.day, hour, tzinfo=timezone.utc)
        row = {
            "id": i,
            "type": kind,
            "currency": "USDC",
            "timestamp": int(at.timestamp() * 1000),
            "change": change,
            "cashflow": change,
            "balance": balance,
            "equity": balance,
        }
        if kind == "settlement":
            row["instrument_name"] = "BTC_USDC-PERPETUAL"
        rows.append(row)
    return rows


class _VenueError(Exception):
    def __init__(self, status: int, code: int, message: str) -> None:
        super().__init__(message)
        self.status, self.code, self.message = status, code, message


class FakeDeribit(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    tls: ssl.SSLContext
    last_day: date

    def do_CONNECT(self) -> None:
        if self.path != f"{HOST}:443":
            self.log_message("REFUSED host %s", self.path)
            self.send_error(502, "the full-path test reaches no real host")
            return
        self.send_response(200, "Connection established")
        self.end_headers()
        self.connection = self.tls.wrap_socket(self.connection, server_side=True)
        self.rfile = self.connection.makefile("rb", self.rbufsize)
        self.wfile = self.connection.makefile("wb", 0)
        self.close_connection = False

    def do_GET(self) -> None:
        url = urlsplit(self.path)
        params = {k: v[0] for k, v in parse_qs(url.query).items()}
        try:
            status, body = 200, {"result": self._answer(url.path, params)}
        except _VenueError as exc:
            self.log_message("ERROR %s %s", url.path, exc.message)
            status, body = exc.status, {"error": {"code": exc.code, "message": exc.message}}
        raw = json.dumps({"jsonrpc": "2.0", **body}).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def _answer(self, path: str, params: dict[str, str]) -> Any:
        method = path.removeprefix("/api/v2/")
        if method == "public/get_currencies":
            return [{"currency": "USDC", "currency_long": "USD Coin", "coin_type": "ETHER"}]
        if method == "public/get_instruments":
            return [_INSTRUMENT]
        if method == "public/auth":
            secret, scope, _ = KEYS.get(params.get("client_id", ""), ("", "", 0))
            if not secret or params.get("client_secret") != secret:
                raise _VenueError(400, 13004, "invalid_credentials")
            return {"access_token": "unused", "token_type": "bearer", "scope": scope}
        if method.startswith("private/"):
            return self._private(method, params, self._signed_account())
        raise _VenueError(400, -32601, f"the fake exchange has no {method}")

    def _private(self, method: str, params: dict[str, str], account: int) -> Any:
        if method == "private/get_account_summaries":
            return {
                "id": account,
                "summaries": [
                    {
                        "currency": "USDC",
                        "equity": CLOSING_BALANCE,
                        "balance": CLOSING_BALANCE,
                        "available_funds": CLOSING_BALANCE,
                        "maintenance_margin": 0.0,
                        "session_upl": 0.0,
                        "session_rpl": 0.0,
                        "futures_session_upl": 0.0,
                        "options_session_upl": 0.0,
                        "options_value": 0.0,
                    }
                ],
            }
        if method == "private/get_subaccounts":
            return [
                {"id": account, "type": "main", "portfolio": {"usdc": {"equity": CLOSING_BALANCE}}}
            ]
        if method == "private/get_transaction_log":
            lo, hi = int(params["start_timestamp"]), int(params["end_timestamp"])
            return {
                "logs": [r for r in statement_rows(self.last_day) if lo <= r["timestamp"] <= hi],
                "continuation": None,
            }
        raise _VenueError(400, -32601, f"the fake exchange has no {method}")

    def _signed_account(self) -> int:
        """The account of the key that signed this request. A wrong signature is refused, so a
        secret that was stored or decrypted wrongly cannot pass."""
        fields = dict(re.findall(r"(id|ts|sig|nonce)=([^,]+)", self.headers.get("Authorization", "")))
        secret, _, account = KEYS.get(fields.get("id", ""), ("", "", 0))
        signed = f"{fields.get('ts')}\n{fields.get('nonce')}\nGET\n{self.path}\n\n"
        want = hmac.new(secret.encode(), signed.encode(), hashlib.sha256).hexdigest()
        if not secret or not hmac.compare_digest(want, fields.get("sig", "")):
            raise _VenueError(400, 13004, "invalid_credentials")
        return account

    def log_message(self, format: str, *args: Any) -> None:
        # Never the query string: public/auth carries the client secret there.
        sys.stderr.write("fake-deribit " + re.sub(r"\?\S*", "", format % args) + "\n")


_INSTRUMENT = {
    "instrument_name": "BTC_USDC-PERPETUAL",
    "instrument_type": "linear",
    "kind": "future",
    "future_type": "linear",
    "settlement_period": "perpetual",
    "base_currency": "BTC",
    "quote_currency": "USDC",
    "counter_currency": "USDC",
    "settlement_currency": "USDC",
    "contract_size": 0.0001,
    "min_trade_amount": 0.0001,
    "tick_size": 2.5,
    "maker_commission": 0.0,
    "taker_commission": 0.0005,
    "is_active": True,
    "creation_timestamp": 1640995200000,
    "expiration_timestamp": 32503708800000,
}


def make_server(port: int, last_day: date, workdir: Path) -> tuple[ThreadingHTTPServer, Path]:
    """The server and the certificate a client has to trust to talk to it."""
    cert, key = workdir / "fake-deribit.pem", workdir / "fake-deribit.key"
    subprocess.run(
        ["openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "2",
         "-subj", f"/CN={HOST}", "-addext", f"subjectAltName=DNS:{HOST}",
         "-keyout", str(key), "-out", str(cert)],
        check=True, capture_output=True,
    )
    tls = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    tls.load_cert_chain(cert, key)
    handler = type("Handler", (FakeDeribit,), {"tls": tls, "last_day": last_day})
    return ThreadingHTTPServer(("127.0.0.1", port), handler), cert


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int, required=True)
    parser.add_argument("--last-day", type=date.fromisoformat, required=True)
    parser.add_argument("--ca-out", type=Path, required=True)
    args = parser.parse_args()
    with tempfile.TemporaryDirectory() as tmp:
        server, cert = make_server(args.port, args.last_day, Path(tmp))
        # Written once the port is bound, so a caller that waits for the file can start.
        args.ca_out.write_bytes(cert.read_bytes())
        server.serve_forever()


if __name__ == "__main__":
    main()
