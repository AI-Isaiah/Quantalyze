"""Test doubles for the cross-process MT5 terminal lease (Phase 230, MT5D-02).

Two backends, one seam (``services.mt5_xlease.set_xlease_backend_for_tests``):

* ``GrantingXLeaseBackend`` is the SUITE DEFAULT (installed by an autouse fixture in
  ``tests/conftest.py``). It answers True to everything and records the calls, so the
  roughly 17 modules that drive the real ``mt5_terminal_lease`` keep their behaviour
  and no unit test reaches a real project through the lease.
* ``FakeXLeaseBackend`` implements the SQL semantics of plan 01's three RPCs over one
  dict, with an injectable clock, so a test can put two "processes" (two in-process
  lock registries) over ONE shared database and watch them contend.

The semantics, exactly as plan 01 declares them: a terminal is free when its owner
token is NULL or expired on the database clock; a same-token acquire is idempotent
(and extends the expiry); release clears the token; renew matches the token
regardless of expiry and answers False for a foreign or cleared token.
"""
from __future__ import annotations

import asyncio
import sqlite3
import time
import uuid
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any

from services.mt5_xlease import XLeaseRow


class GrantingXLeaseBackend:
    """Answers True to every call and records them. The suite default."""

    def __init__(self) -> None:
        self.calls: list[tuple[str, tuple[Any, ...]]] = []
        #: ``peek`` reads, kept OUT of ``calls`` so every existing ``calls`` assertion
        #: is unchanged (Phase 273 VROB-04).
        self.peeks: list[str] = []

    async def peek(self, digest: str) -> XLeaseRow | None:
        """Models "no other process exists": there is never a row, so a lease over this
        double reads "no row, no refusal", which is not a foreign hold."""
        self.peeks.append(digest)
        return None

    async def acquire(
        self, digest: str, token: uuid.UUID, holder: str, site: str, ttl_s: int
    ) -> bool:
        self.calls.append(("acquire", (digest, token, holder, site, ttl_s)))
        return True

    async def renew(self, digest: str, token: uuid.UUID, ttl_s: int) -> bool:
        self.calls.append(("renew", (digest, token, ttl_s)))
        return True

    async def release(self, digest: str, token: uuid.UUID) -> bool:
        self.calls.append(("release", (digest, token)))
        return True


@dataclass
class _Row:
    owner_token: uuid.UUID | None
    expires_at: float
    holder: str
    site: str
    acquired_at: str


class FakeXLeaseBackend:
    """The lease table and its three RPCs, in memory."""

    def __init__(self, now: Callable[[], float] = time.monotonic) -> None:
        self.now = now
        self.rows: dict[str, _Row] = {}
        self.calls: list[tuple[str, str, uuid.UUID]] = []
        #: Per-method awaitable run before the call touches the row (a delay or a
        #: gate); a test sets it to simulate a slow RPC.
        self.before: dict[str, Callable[[], Any]] = {}
        #: Per-method exception raised instead of answering.
        self.raises: dict[str, BaseException] = {}
        #: Acquire calls answered False, the count the wait event is built on.
        self.refusals = 0
        #: ``peek`` reads, kept OUT of ``calls`` (see ``GrantingXLeaseBackend``).
        self.peeks: list[str] = []
        #: The SQL stamps ``now()`` on a NEW token's grant; a counter stands in for it.
        self._grants = 0

    async def peek(self, digest: str) -> XLeaseRow | None:
        self.peeks.append(digest)
        await self._gate("peek")
        row = self.rows.get(digest)
        if row is None:
            return None
        return XLeaseRow(
            owner_token=None if row.owner_token is None else str(row.owner_token),
            holder=row.holder,
            site=row.site,
            acquired_at=row.acquired_at,
        )

    async def _gate(self, method: str) -> None:
        hook = self.before.get(method)
        if hook is not None:
            await hook()
        exc = self.raises.get(method)
        if exc is not None:
            raise exc

    def _free(self, row: _Row | None) -> bool:
        return row is None or row.owner_token is None or row.expires_at <= self.now()

    async def acquire(
        self, digest: str, token: uuid.UUID, holder: str, site: str, ttl_s: int
    ) -> bool:
        self.calls.append(("acquire", digest, token))
        await self._gate("acquire")
        row = self.rows.get(digest)
        if self._free(row) or (row is not None and row.owner_token == token):
            if row is not None and row.owner_token == token:
                acquired_at = row.acquired_at  # a same-token re-acquire keeps it
            else:
                self._grants += 1
                acquired_at = str(self._grants)
            self.rows[digest] = _Row(token, self.now() + ttl_s, holder, site, acquired_at)
            return True
        self.refusals += 1
        return False

    async def renew(self, digest: str, token: uuid.UUID, ttl_s: int) -> bool:
        self.calls.append(("renew", digest, token))
        await self._gate("renew")
        row = self.rows.get(digest)
        if row is not None and row.owner_token == token:
            row.expires_at = self.now() + ttl_s
            return True
        return False

    async def release(self, digest: str, token: uuid.UUID) -> bool:
        self.calls.append(("release", digest, token))
        await self._gate("release")
        row = self.rows.get(digest)
        if row is not None and row.owner_token == token:
            row.owner_token = None
            row.expires_at = self.now()
            return True
        return False

    def holds(self, digest: str) -> bool:
        """True while some token holds the terminal (not free)."""
        return not self._free(self.rows.get(digest))

    def count(self, method: str) -> int:
        return sum(1 for call in self.calls if call[0] == method)


class SqliteXLeaseBackend:
    """The lease table and its three RPCs in ONE FILE, so two OS processes share it
    (Phase 273 VROB-04's two-process test).

    The SQL semantics are ``FakeXLeaseBackend``'s, which are the three snapshot files':
    free means no owner token or an expired one (against ``time.time()``, the one clock
    two processes share); a same-token acquire is idempotent and keeps ``acquired_at``;
    a NEW token's grant takes the next counter value as ``acquired_at``; renew touches
    only the expiry; release clears the token and keeps holder, site and
    ``acquired_at``. Each call runs in its own ``BEGIN IMMEDIATE`` transaction, so a
    call is atomic across processes the way each RPC is on the database."""

    def __init__(self, path: str) -> None:
        self._path = path
        self.calls: list[tuple[str, str, uuid.UUID]] = []
        with self._tx() as con:
            con.execute(
                "CREATE TABLE IF NOT EXISTS lease (digest TEXT PRIMARY KEY, "
                "owner_token TEXT, expires_at REAL NOT NULL, holder TEXT NOT NULL, "
                "site TEXT NOT NULL, acquired_at TEXT NOT NULL)"
            )
            con.execute("CREATE TABLE IF NOT EXISTS counter (n INTEGER NOT NULL)")
            if con.execute("SELECT COUNT(*) FROM counter").fetchone()[0] == 0:
                con.execute("INSERT INTO counter (n) VALUES (0)")

    def _tx(self) -> "_SqliteTx":
        return _SqliteTx(self._path)

    async def acquire(
        self, digest: str, token: uuid.UUID, holder: str, site: str, ttl_s: int
    ) -> bool:
        self.calls.append(("acquire", digest, token))
        with self._tx() as con:
            row = con.execute(
                "SELECT owner_token, expires_at, acquired_at FROM lease WHERE digest = ?",
                (digest,),
            ).fetchone()
            now = time.time()
            same = row is not None and row[0] == str(token)
            free = row is None or row[0] is None or row[1] <= now
            if not (free or same):
                return False
            if same:
                acquired_at = row[2]
            else:
                con.execute("UPDATE counter SET n = n + 1")
                acquired_at = str(con.execute("SELECT n FROM counter").fetchone()[0])
            con.execute(
                "INSERT OR REPLACE INTO lease (digest, owner_token, expires_at, holder, "
                "site, acquired_at) VALUES (?, ?, ?, ?, ?, ?)",
                (digest, str(token), now + ttl_s, holder, site, acquired_at),
            )
            return True

    async def peek(self, digest: str) -> XLeaseRow | None:
        with self._tx() as con:
            row = con.execute(
                "SELECT owner_token, holder, site, acquired_at FROM lease "
                "WHERE digest = ?",
                (digest,),
            ).fetchone()
        if row is None:
            return None
        return XLeaseRow(
            owner_token=row[0], holder=row[1], site=row[2], acquired_at=row[3]
        )

    async def renew(self, digest: str, token: uuid.UUID, ttl_s: int) -> bool:
        self.calls.append(("renew", digest, token))
        with self._tx() as con:
            cur = con.execute(
                "UPDATE lease SET expires_at = ? WHERE digest = ? AND owner_token = ?",
                (time.time() + ttl_s, digest, str(token)),
            )
            return cur.rowcount == 1

    async def release(self, digest: str, token: uuid.UUID) -> bool:
        self.calls.append(("release", digest, token))
        with self._tx() as con:
            cur = con.execute(
                "UPDATE lease SET owner_token = NULL, expires_at = ? "
                "WHERE digest = ? AND owner_token = ?",
                (time.time(), digest, str(token)),
            )
            return cur.rowcount == 1


class _SqliteTx:
    """One ``BEGIN IMMEDIATE`` transaction on its own connection (commit on a clean
    exit, rollback on an exception, always closed)."""

    def __init__(self, path: str) -> None:
        self._con = sqlite3.connect(path, timeout=30.0, isolation_level=None)

    def __enter__(self) -> sqlite3.Connection:
        self._con.execute("BEGIN IMMEDIATE")
        return self._con

    def __exit__(self, exc_type: Any, exc: Any, tb: Any) -> None:
        try:
            self._con.execute("ROLLBACK" if exc_type is not None else "COMMIT")
        finally:
            self._con.close()


async def sleep_forever() -> None:
    """A ``before`` hook that never lets the call proceed (until cancelled)."""
    await asyncio.Event().wait()
