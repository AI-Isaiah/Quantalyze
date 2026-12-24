"""Sprint 5 Task 5.8 — unit tests for services/key_permissions.py.

Three layers:
  1. Per-exchange parser fixtures (read-only / read+trade / read+trade+withdraw)
  2. TTL cache: miss → call exchange; hit → no call; expiry → re-call.
  3. Dispatcher: routes by exchange.id, unknown ids degrade gracefully.

All exchange interactions are mocked — no network or DB.
"""

import asyncio
import time

import pytest
from unittest.mock import AsyncMock, MagicMock

from services import key_permissions
from services.key_permissions import (
    detect_binance_permissions,
    detect_bybit_permissions,
    detect_okx_permissions,
    detect_permissions,
)


# The full documented Binance answer for a key with only "Enable Reading" on.
_BINANCE_READ_ONLY = {
    "ipRestrict": False,
    "createTime": 1623840271000,
    "enableReading": True,
    "enableWithdrawals": False,
    "enableInternalTransfer": False,
    "enableMargin": False,
    "enableFutures": False,
    "permitsUniversalTransfer": False,
    "enableVanillaOptions": False,
    "enableFixApiTrade": False,
    "enableFixReadOnly": True,
    "enableSpotAndMarginTrading": False,
    "enablePortfolioMarginTrading": False,
}


# ---------------------------------------------------------------------------
# Per-exchange parsers
# ---------------------------------------------------------------------------


class TestBinanceParser:
    @pytest.mark.asyncio
    async def test_read_only(self):
        ex = AsyncMock()
        ex.id = "binance"
        ex.sapi_get_account_apirestrictions = AsyncMock(return_value={
            **_BINANCE_READ_ONLY,
            "enableReading": True,
            "enableSpotAndMarginTrading": False,
            "enableFutures": False,
            "enableWithdrawals": False,
        })
        result = await detect_binance_permissions(ex)
        assert result == {
            "read": True,
            "trade": False,
            "withdraw": False,
            "probe_error": False,
        }

    @pytest.mark.asyncio
    async def test_read_plus_trade(self):
        ex = AsyncMock()
        ex.id = "binance"
        ex.sapi_get_account_apirestrictions = AsyncMock(return_value={
            **_BINANCE_READ_ONLY,
            "enableSpotAndMarginTrading": True,
            "enableFutures": False,
            "enableWithdrawals": False,
        })
        result = await detect_binance_permissions(ex)
        assert {k: v for k, v in result.items() if k != "write_rights"} == {
            "read": True,
            "trade": True,
            "withdraw": False,
            "probe_error": False,
        }

    @pytest.mark.asyncio
    async def test_read_plus_trade_plus_withdraw(self):
        ex = AsyncMock()
        ex.id = "binance"
        ex.sapi_get_account_apirestrictions = AsyncMock(return_value={
            **_BINANCE_READ_ONLY,
            "enableSpotAndMarginTrading": True,
            "enableFutures": True,
            "enableWithdrawals": True,
        })
        result = await detect_binance_permissions(ex)
        assert {k: v for k, v in result.items() if k != "write_rights"} == {
            "read": True,
            "trade": True,
            "withdraw": True,
            "probe_error": False,
        }

    @pytest.mark.asyncio
    async def test_futures_only_counts_as_trade(self):
        ex = AsyncMock()
        ex.id = "binance"
        ex.sapi_get_account_apirestrictions = AsyncMock(return_value={
            **_BINANCE_READ_ONLY,
            "enableSpotAndMarginTrading": False,
            "enableFutures": True,
            "enableWithdrawals": False,
        })
        result = await detect_binance_permissions(ex)
        # Spot-only OR futures-only both flip the trade bit.
        assert result["trade"] is True

    @pytest.mark.asyncio
    async def test_exchange_error_fails_closed(self):
        ex = AsyncMock()
        ex.id = "binance"
        ex.sapi_get_account_apirestrictions = AsyncMock(side_effect=Exception("network"))
        result = await detect_binance_permissions(ex)
        # Fail-CLOSED: assume worst case so wizard rejects. probe_error
        # signals "do not cache" to the dispatcher.
        assert result == {
            "read": True,
            "trade": True,
            "withdraw": True,
            "probe_error": True,
        }


class TestOkxParser:
    @pytest.mark.asyncio
    async def test_read_only(self):
        ex = AsyncMock()
        ex.id = "okx"
        ex.private_get_account_config = AsyncMock(return_value={
            "data": [{"perm": "read_only"}],
        })
        result = await detect_okx_permissions(ex)
        assert result == {
            "read": True,
            "trade": False,
            "withdraw": False,
            "probe_error": False,
        }

    @pytest.mark.asyncio
    async def test_read_plus_trade(self):
        ex = AsyncMock()
        ex.id = "okx"
        ex.private_get_account_config = AsyncMock(return_value={
            "data": [{"perm": "read,trade"}],
        })
        result = await detect_okx_permissions(ex)
        assert {k: v for k, v in result.items() if k != "write_rights"} == {
            "read": True,
            "trade": True,
            "withdraw": False,
            "probe_error": False,
        }

    @pytest.mark.asyncio
    async def test_read_plus_trade_plus_withdraw(self):
        ex = AsyncMock()
        ex.id = "okx"
        ex.private_get_account_config = AsyncMock(return_value={
            "data": [{"permType": "read,trade,withdraw"}],
        })
        result = await detect_okx_permissions(ex)
        assert {k: v for k, v in result.items() if k != "write_rights"} == {
            "read": True,
            "trade": True,
            "withdraw": True,
            "probe_error": False,
        }

    @pytest.mark.asyncio
    async def test_exchange_error_fails_closed(self):
        # Updated for parity with Binance/Bybit: a flaky permission
        # endpoint must NOT silently mark a trading key as read-only.
        # Fail-CLOSED across the board.
        ex = AsyncMock()
        ex.id = "okx"
        ex.private_get_account_config = AsyncMock(side_effect=Exception("flaky"))
        result = await detect_okx_permissions(ex)
        assert result == {
            "read": True,
            "trade": True,
            "withdraw": True,
            "probe_error": True,
        }

    # Phase 167.1.2 (D-01): the account id rides on the SAME account/config
    # response the permission probe already fetched (no new request). It is
    # what the connect routes stamp into api_keys.venue_account_id so the
    # venue-identity index can refuse a second key on one OKX account.
    @pytest.mark.asyncio
    async def test_carries_the_account_uid_from_the_same_response(self):
        ex = AsyncMock()
        ex.id = "okx"
        ex.private_get_account_config = AsyncMock(return_value={
            "data": [{"perm": "read_only", "uid": "100000001", "mainUid": "100000000"}],
        })
        result = await detect_okx_permissions(ex)
        assert result == {
            "read": True,
            "trade": False,
            "withdraw": False,
            "probe_error": False,
            "account_id": "100000001",
        }
        assert ex.private_get_account_config.await_count == 1

    @pytest.mark.asyncio
    async def test_blank_uid_adds_no_account_id_key(self):
        ex = AsyncMock()
        ex.id = "okx"
        ex.private_get_account_config = AsyncMock(return_value={
            "data": [{"perm": "read_only", "uid": "  "}],
        })
        result = await detect_okx_permissions(ex)
        assert "account_id" not in result


class TestBybitParser:
    @pytest.mark.asyncio
    async def test_read_only(self):
        ex = AsyncMock()
        ex.id = "bybit"
        ex.private_get_v5_user_query_api = AsyncMock(return_value={
            "result": {"readOnly": 1, "permissions": {}},
        })
        result = await detect_bybit_permissions(ex)
        assert result == {
            "read": True,
            "trade": False,
            "withdraw": False,
            "probe_error": False,
        }

    @pytest.mark.asyncio
    async def test_read_plus_trade(self):
        ex = AsyncMock()
        ex.id = "bybit"
        ex.private_get_v5_user_query_api = AsyncMock(return_value={
            "result": {"readOnly": 0, "permissions": {"Spot": ["SpotTrade"]}},
        })
        result = await detect_bybit_permissions(ex)
        assert {k: v for k, v in result.items() if k != "write_rights"} == {
            "read": True,
            "trade": True,
            "withdraw": False,
            "probe_error": False,
        }

    @pytest.mark.asyncio
    async def test_read_plus_trade_plus_withdraw(self):
        ex = AsyncMock()
        ex.id = "bybit"
        ex.private_get_v5_user_query_api = AsyncMock(return_value={
            "result": {
                "readOnly": 0,
                "permissions": {
                    "ContractTrade": ["Order"],
                    "Wallet": ["AccountTransfer"],
                },
            },
        })
        result = await detect_bybit_permissions(ex)
        assert {k: v for k, v in result.items() if k != "write_rights"} == {
            "read": True,
            "trade": True,
            "withdraw": True,
            "probe_error": False,
        }

    @pytest.mark.asyncio
    async def test_exchange_error_fails_closed(self):
        ex = AsyncMock()
        ex.id = "bybit"
        ex.private_get_v5_user_query_api = AsyncMock(side_effect=Exception("503"))
        result = await detect_bybit_permissions(ex)
        assert result == {
            "read": True,
            "trade": True,
            "withdraw": True,
            "probe_error": True,
        }

    # Phase 167.1.2 (D-01): the account id rides on the SAME query-api response
    # the permission probe already fetched. userID, never parentUid: a
    # sub-account has its own userID and parentUid is its master's.
    @pytest.mark.asyncio
    async def test_carries_user_id_from_the_same_response(self):
        ex = AsyncMock()
        ex.id = "bybit"
        ex.private_get_v5_user_query_api = AsyncMock(return_value={
            "result": {"readOnly": "1", "permissions": {}, "userID": 100000001, "parentUid": "100000000"},
        })
        result = await detect_bybit_permissions(ex)
        assert result == {
            "read": True,
            "trade": False,
            "withdraw": False,
            "probe_error": False,
            "account_id": "100000001",
        }
        assert ex.private_get_v5_user_query_api.await_count == 1

    @pytest.mark.asyncio
    async def test_carries_user_id_on_the_permissions_arrays_path_too(self):
        ex = AsyncMock()
        ex.id = "bybit"
        ex.private_get_v5_user_query_api = AsyncMock(return_value={
            "result": {"readOnly": "0", "permissions": {}, "userID": "100000001"},
        })
        result = await detect_bybit_permissions(ex)
        assert result["account_id"] == "100000001"

    @pytest.mark.asyncio
    async def test_parent_uid_alone_adds_no_account_id(self):
        ex = AsyncMock()
        ex.id = "bybit"
        ex.private_get_v5_user_query_api = AsyncMock(return_value={
            "result": {"readOnly": "1", "permissions": {}, "parentUid": "100000000"},
        })
        result = await detect_bybit_permissions(ex)
        assert "account_id" not in result

    @pytest.mark.asyncio
    async def test_read_only_flag_supersedes_permissions_array(self):
        # Regression: 2026-05-05. A real Bybit V5 read-only key
        # (id=8qI8luq5LQeo023aDp, note="MWF-Read") returned
        # readOnly="1" BUT also reported ContractTrade=[Order, Position],
        # Spot=[SpotTrade], Options=[OptionsTrade], Derivatives=[
        # DerivativesTrade]. Pre-fix that tripped trade=True and the
        # wizard rejected the key with "Key has trading permissions."
        # Post-fix: readOnly="1" is the authoritative flag and the key is
        # accepted. The permissions arrays describe READ-side scopes
        # (which API areas are queryable), not write capability.
        # NOTE: readOnly is "1" (STRING) in the live ccxt response. An
        # earlier version of this test used the int 1 and the fix code
        # used `== 1`, so the test passed but production failed.
        ex = AsyncMock()
        ex.id = "bybit"
        ex.private_get_v5_user_query_api = AsyncMock(return_value={
            "result": {
                "readOnly": "1",  # STRING — matches live ccxt response shape
                "permissions": {
                    "ContractTrade": ["Order", "Position"],
                    "Spot": ["SpotTrade"],
                    "Options": ["OptionsTrade"],
                    "Derivatives": ["DerivativesTrade"],
                    "Wallet": [],
                },
            },
        })
        result = await detect_bybit_permissions(ex)
        assert result == {
            "read": True,
            "trade": False,
            "withdraw": False,
            "probe_error": False,
        }, (
            "readOnly=\"1\" (string) must supersede the permissions array; "
            "the live Bybit V5 key returned permission categories alongside "
            "readOnly=\"1\" and was incorrectly rejected as a trading key."
        )

    @pytest.mark.asyncio
    async def test_read_only_flag_accepts_int_one_too(self):
        # Bybit V5 occasionally returns numeric fields as int (raw curl
        # vs ccxt's string-coerced shape differ). The check must be
        # robust against both wire shapes.
        ex = AsyncMock()
        ex.id = "bybit"
        ex.private_get_v5_user_query_api = AsyncMock(return_value={
            "result": {
                "readOnly": 1,  # int — matches raw HTTP response
                "permissions": {"Spot": ["SpotTrade"]},
            },
        })
        result = await detect_bybit_permissions(ex)
        assert result["trade"] is False, (
            "readOnly as int 1 must also be treated as read-only; "
            "the check has to handle both str and int wire shapes."
        )

    @pytest.mark.asyncio
    async def test_read_only_flag_one_with_populated_wallet_array_still_no_withdraw(self):
        # Live evidence (2026-05-06 testnet read-only key fGeLli3QWGhqX2Lrob):
        # a read-only Bybit key returns readOnly="1" AND a populated
        # Wallet array like ["AccountTransfer", "SubMemberTransfer"].
        # Those scopes describe READ access to wallet subsystems
        # (transfer-history queries), not actual write capability.
        # The Bybit V5 contract makes readOnly the authoritative flag for
        # both trade AND withdraw — readOnly=1 means the key cannot move
        # funds, regardless of the Wallet array shape. Pre-fix the
        # defense-in-depth Wallet check produced false-positive
        # WITHDRAW_SCOPE rejections on legitimate read-only keys.
        ex = AsyncMock()
        ex.id = "bybit"
        ex.private_get_v5_user_query_api = AsyncMock(return_value={
            "result": {
                "readOnly": "1",  # STRING (matches live ccxt response)
                "permissions": {
                    "ContractTrade": ["Order", "Position"],
                    "Spot": ["SpotTrade"],
                    "Wallet": ["AccountTransfer", "SubMemberTransfer"],
                    "Options": ["OptionsTrade"],
                    "Derivatives": ["DerivativesTrade"],
                    "Exchange": ["ExchangeHistory"],
                    "Earn": ["Earn"],
                },
            },
        })
        result = await detect_bybit_permissions(ex)
        assert result == {
            "read": True,
            "trade": False,
            "withdraw": False,
            "probe_error": False,
        }, (
            "readOnly=\"1\" supersedes the Wallet array. The live response "
            "from a read-only testnet key contains populated trade/wallet "
            "permission scopes that describe READ access; treating them as "
            "write capability rejects valid keys."
        )

    @pytest.mark.asyncio
    async def test_read_only_zero_with_wallet_perm_does_grant_withdraw(self):
        # readOnly="0" path: defense-in-depth Wallet check stays valid
        # because Bybit's readOnly flag does NOT vouch for the key.
        # A non-read-only key with a populated Wallet array is treated
        # as withdraw-capable until proven otherwise.
        ex = AsyncMock()
        ex.id = "bybit"
        ex.private_get_v5_user_query_api = AsyncMock(return_value={
            "result": {
                "readOnly": "0",
                "permissions": {
                    "Wallet": ["WithdrawCryptocurrency"],
                },
            },
        })
        result = await detect_bybit_permissions(ex)
        assert result["read"] is True
        assert result["withdraw"] is True, (
            "readOnly=\"0\" + populated Wallet array must be treated as "
            "withdraw-capable; the readOnly-supersedes rule applies only "
            "when readOnly=\"1\"."
        )

    @pytest.mark.asyncio
    async def test_read_only_zero_falls_through_to_permissions(self):
        # Explicit readOnly=0 must NOT bypass the permissions check —
        # the trading flag stays as detected from ContractTrade/Spot/Exchange.
        ex = AsyncMock()
        ex.id = "bybit"
        ex.private_get_v5_user_query_api = AsyncMock(return_value={
            "result": {
                "readOnly": "0",  # STRING (matches live ccxt response)
                "permissions": {"Spot": ["SpotTrade"]},
            },
        })
        result = await detect_bybit_permissions(ex)
        assert {k: v for k, v in result.items() if k != "write_rights"} == {
            "read": True,
            "trade": True,
            "withdraw": False,
            "probe_error": False,
        }


# ---------------------------------------------------------------------------
# Dispatcher + cache
# ---------------------------------------------------------------------------


class TestDetectPermissionsCache:
    """Sprint 5 Task 5.8 cache contract:
       - First call with api_key_id → exchange call happens, result cached.
       - Subsequent call inside TTL → exchange call NOT made, returns cached.
       - After TTL expiry → exchange call happens again.
       - Calls without api_key_id bypass the cache entirely.
    """

    def setup_method(self):
        # Clear cache between tests to prevent cross-pollution.
        key_permissions._cache_clear()

    @pytest.mark.asyncio
    async def test_miss_then_hit(self, monkeypatch):
        monkeypatch.setenv("KEY_PERMISSION_CACHE_TTL", "900")
        ex = AsyncMock()
        ex.id = "binance"
        ex.sapi_get_account_apirestrictions = AsyncMock(return_value={
            **_BINANCE_READ_ONLY,
            "enableSpotAndMarginTrading": False,
            "enableFutures": False,
            "enableWithdrawals": False,
        })

        first = await detect_permissions(ex, api_key_id="key-abc")
        assert first == {
            "read": True,
            "trade": False,
            "withdraw": False,
            "probe_error": False,
        }
        assert ex.sapi_get_account_apirestrictions.await_count == 1

        # Second call with the same key_id should be cached — no new exchange call.
        second = await detect_permissions(ex, api_key_id="key-abc")
        assert second == first
        assert ex.sapi_get_account_apirestrictions.await_count == 1, (
            "Cache miss on second call — TTL cache not honoring hits"
        )

    @pytest.mark.asyncio
    async def test_expiry_recalls(self, monkeypatch):
        # Ultra-short TTL so we can verify expiry without sleeping.
        monkeypatch.setenv("KEY_PERMISSION_CACHE_TTL", "1")
        ex = AsyncMock()
        ex.id = "okx"
        ex.private_get_account_config = AsyncMock(return_value={
            "data": [{"perm": "read_only"}],
        })

        await detect_permissions(ex, api_key_id="key-xyz")
        assert ex.private_get_account_config.await_count == 1

        # Forge time forward past the TTL window using monotonic patch.
        real_monotonic = time.monotonic
        monkeypatch.setattr(
            time, "monotonic", lambda: real_monotonic() + 5,
        )

        await detect_permissions(ex, api_key_id="key-xyz")
        assert ex.private_get_account_config.await_count == 2, (
            "Cache should have expired after 1s but reused stale value"
        )

    @pytest.mark.asyncio
    async def test_no_key_id_bypasses_cache(self):
        ex = AsyncMock()
        ex.id = "bybit"
        ex.private_get_v5_user_query_api = AsyncMock(return_value={
            "result": {"readOnly": 1, "permissions": {}},
        })

        await detect_permissions(ex, api_key_id=None)
        await detect_permissions(ex, api_key_id=None)
        assert ex.private_get_v5_user_query_api.await_count == 2, (
            "api_key_id=None must skip the cache so the wizard pre-store "
            "validate path doesn't see stale results"
        )

    @pytest.mark.asyncio
    async def test_unknown_exchange_returns_all_false(self):
        ex = AsyncMock()
        ex.id = "kraken"  # not in the dispatch table
        result = await detect_permissions(ex)
        assert result == {
            "read": False,
            "trade": False,
            "withdraw": False,
            "probe_error": False,
        }

    @pytest.mark.asyncio
    async def test_probe_error_is_not_cached(self, monkeypatch):
        # Regression: a transient fail-CLOSED default must not be cached,
        # otherwise a single network blip pins the UI to "all scopes on"
        # for the full TTL.
        monkeypatch.setenv("KEY_PERMISSION_CACHE_TTL", "900")
        ex = AsyncMock()
        ex.id = "binance"
        # First call: probe raises -> fail-CLOSED with probe_error=True.
        ex.sapi_get_account_apirestrictions = AsyncMock(
            side_effect=Exception("blip"),
        )
        first = await detect_permissions(ex, api_key_id="key-flaky")
        assert first["probe_error"] is True
        assert ex.sapi_get_account_apirestrictions.await_count == 1

        # Second call: probe now succeeds — the cache MUST NOT have
        # persisted the previous fail-CLOSED default, so the detector
        # must run again.
        ex.sapi_get_account_apirestrictions = AsyncMock(return_value={
            **_BINANCE_READ_ONLY,
            "enableSpotAndMarginTrading": False,
            "enableFutures": False,
            "enableWithdrawals": False,
        })
        second = await detect_permissions(ex, api_key_id="key-flaky")
        assert second == {
            "read": True,
            "trade": False,
            "withdraw": False,
            "probe_error": False,
        }
        assert ex.sapi_get_account_apirestrictions.await_count == 1

    @pytest.mark.asyncio
    async def test_per_key_isolation(self):
        # Different key ids must NOT share a cache slot.
        ex = AsyncMock()
        ex.id = "binance"
        ex.sapi_get_account_apirestrictions = AsyncMock(return_value={
            **_BINANCE_READ_ONLY,
            "enableSpotAndMarginTrading": False,
            "enableFutures": False,
            "enableWithdrawals": False,
        })

        await detect_permissions(ex, api_key_id="key-1")
        await detect_permissions(ex, api_key_id="key-2")
        assert ex.sapi_get_account_apirestrictions.await_count == 2

    @pytest.mark.asyncio
    async def test_force_refresh_bypasses_cache(self, monkeypatch):
        # Security regression: the wizard finalize-scope-recheck calls
        # detect_permissions(..., force_refresh=True) right before
        # promoting a wizard draft to pending_review. If the user
        # broadens the key in their exchange dashboard between Connect
        # and Submit, the 15-minute TTL cache must NOT mask the new
        # scopes — otherwise a stale "trade=False" lets a now-trading
        # key sail through finalize.
        monkeypatch.setenv("KEY_PERMISSION_CACHE_TTL", "900")

        # First, prime the cache with a read-only response.
        ex = AsyncMock()
        ex.id = "binance"
        ex.sapi_get_account_apirestrictions = AsyncMock(return_value={
            **_BINANCE_READ_ONLY,
            "enableSpotAndMarginTrading": False,
            "enableFutures": False,
            "enableWithdrawals": False,
        })
        first = await detect_permissions(ex, api_key_id="key-rotated")
        assert first["trade"] is False
        assert ex.sapi_get_account_apirestrictions.await_count == 1

        # The exchange response now broadens to trade=True (user
        # toggled the scope on the dashboard). Without force_refresh
        # the cached read-only result would be returned.
        ex.sapi_get_account_apirestrictions = AsyncMock(return_value={
            **_BINANCE_READ_ONLY,
            "enableSpotAndMarginTrading": True,
            "enableFutures": False,
            "enableWithdrawals": False,
        })

        # Without force_refresh: cached value still wins → trade=False.
        cached_again = await detect_permissions(ex, api_key_id="key-rotated")
        assert cached_again["trade"] is False, (
            "sanity: TTL cache normally hides newer permission state"
        )
        assert ex.sapi_get_account_apirestrictions.await_count == 0, (
            "second call must hit the cache without force_refresh"
        )

        # With force_refresh=True: cache is bypassed, exchange is
        # called, the live trade=True scope surfaces.
        fresh = await detect_permissions(
            ex, api_key_id="key-rotated", force_refresh=True,
        )
        assert fresh["trade"] is True, (
            "force_refresh=True must skip the in-memory cache so a freshly "
            "broadened key cannot be masked by the 15-minute TTL"
        )
        assert ex.sapi_get_account_apirestrictions.await_count == 1, (
            "force_refresh=True must trigger a live exchange call"
        )

        # And the freshly-broadened result replaces the stale cache
        # entry, so subsequent normal calls also see trade=True.
        ex.sapi_get_account_apirestrictions = AsyncMock(return_value={
            **_BINANCE_READ_ONLY,
            "enableSpotAndMarginTrading": True,
            "enableFutures": False,
            "enableWithdrawals": False,
        })
        post_refresh = await detect_permissions(ex, api_key_id="key-rotated")
        assert post_refresh["trade"] is True
        assert ex.sapi_get_account_apirestrictions.await_count == 0, (
            "post-force_refresh entry must be cached normally"
        )
