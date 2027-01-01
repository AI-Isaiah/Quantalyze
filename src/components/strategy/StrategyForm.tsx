"use client";

import { useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { Button } from "@/components/ui/Button";
import { FormError } from "@/components/ui/FormError";
import { Input } from "@/components/ui/Input";
import { Textarea } from "@/components/ui/Textarea";
import { Select } from "@/components/ui/Select";
import { Card } from "@/components/ui/Card";
import { Modal } from "@/components/ui/Modal";
import { STRATEGY_NAMES, STRATEGY_TYPES, SUBTYPES, MARKETS, EXCHANGES } from "@/lib/constants";
import type { OwnerStrategy } from "@/lib/types";
import { strategyDetailErrors, type StrategyDetailField } from "@/lib/strategy-details";
import { venueLabel } from "@/lib/display-labels";
import { ErrorEnvelope } from "@/components/error/ErrorEnvelope";
import { buildEnvelope, type ErrorEnvelope as ErrorEnvelopeShape } from "@/lib/envelope";
import { recogniseValidateAndEncryptCode } from "@/lib/wizardErrors";
import { newCorrelationId } from "@/lib/correlation-id-client";
import {
  readCredentialInput,
  CREDENTIAL_KEY_INPUT_PROPS,
  CREDENTIAL_SECRET_INPUT_PROPS,
} from "@/lib/credential-input";

// F4 (Phase 122): this legacy StrategyForm connect-key modal renders a HARDCODED
// API Secret field + generic "read-only keys only" copy — it is NOT token-only /
// F3-aware, so it structurally cannot serve sfox (single Bearer token, no secret,
// no per-key scope probe). The wizard ApiKeyForm handles sfox correctly; this
// legacy surface EXCLUDES sfox from its offer instead — even when SFOX_UI_ENABLED
// flips EXCHANGES to include it — so it can never render a secret field + generic
// copy for a sfox connect. Filtered on the canonical lowercase code.
const EXCHANGE_OPTIONS = EXCHANGES.filter((e) => e.toLowerCase() !== "sfox").map(
  (e) => ({ value: e.toLowerCase(), label: e }),
);

/**
 * H-0405 (audit-2026-05-07): map a raw Postgres/PostgREST error to a safe,
 * user-facing string. Piping `error.message` straight into the banner leaked
 * internal detail — SQLSTATE 42501 (RLS / SECURITY DEFINER trigger RAISE, such
 * as the cross-tenant api_key_id guard from migration 028/029 which embeds two
 * UUIDs + the migration name), constraint text, and column names. Keep all of
 * that server-side; show the user one of two safe messages.
 */
function toUserFacingStrategyError(error: { code?: string; message?: string }): string {
  const code = error.code ?? "";
  const message = error.message ?? "";
  if (code === "42501" || message.includes("cross-tenant linkage blocked")) {
    return "You can only link API keys you own.";
  }
  return "Couldn't save your strategy. Please try again.";
}

/** What the edit form says when `PATCH /api/strategies/[id]` did not answer 200. */
function saveRefusal(status: number): string {
  if (status === 401) return "Your session has ended. Sign in again in another tab, then save here.";
  if (status === 404) return "This strategy was not found in your account. Nothing was changed.";
  if (status === 429) return "Too many saves in a short time. Wait a minute, then save again.";
  if (status === 503) return "Saving is not available right now. Nothing was changed. Try again in a few minutes.";
  if (status === 400) return "Some values were refused. Nothing was changed.";
  return "We could not confirm the save. Reload the page to see what is stored.";
}

/** Sentinel: the response body was not JSON (distinct from a JSON `null`). */
const PARSE_FAILED = Symbol("parse-failed");

interface StrategyFormProps {
  strategy?: OwnerStrategy;
  mode: "create" | "edit";
}

export function StrategyForm({ strategy, mode }: StrategyFormProps) {
  // D-09 (200-12): the name is chosen at create and never again from this form.
  // Edit mode renders no picker and sends no `name`; a rename goes through the
  // name route (`/api/strategies/[id]/name`), whose D-17 admin-review gate is the
  // only rename writer. State is only read by create mode.
  const [name, setName] = useState<string>(STRATEGY_NAMES[0]);
  const [description, setDescription] = useState(strategy?.description ?? "");
  const [categoryId, setCategoryId] = useState<string>(strategy?.category_id ?? "");
  const [categories, setCategories] = useState<{ id: string; name: string }[]>([]);
  const [error, setError] = useState<string | null>(null);

  // Load the category list once on mount. We intentionally DON'T auto-pick
  // the first category inside this effect — doing so required referencing
  // `categoryId` and the exhaustive-deps rule would flag it, creating a
  // re-run hazard where the user's manual selection could be clobbered.
  // Instead, the effective selection is DERIVED below: the chosen id, else the
  // first category's id (react-hooks/set-state-in-effect: derive, don't mirror).
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const supabase = createClient();
      const { data, error: categoriesError } = await supabase
        .from("discovery_categories")
        .select("id, name")
        .order("sort_order");
      if (cancelled) return;
      if (data) setCategories(data);
      if (categoriesError) {
        setError("The list of categories could not be loaded. Reload the page before you save.");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Derived, not mirrored into state: with no list yet this is "", exactly what
  // the removed defaulting effect left; once categories arrive and nothing is
  // chosen it is the first category's id. A manual pick (`categoryId`) wins.
  const effectiveCategoryId = categoryId || categories[0]?.id || "";
  const [selectedTypes, setSelectedTypes] = useState<string[]>(strategy?.strategy_types ?? []);
  const [selectedSubtypes, setSelectedSubtypes] = useState<string[]>(strategy?.subtypes ?? []);
  const [selectedMarkets, setSelectedMarkets] = useState<string[]>(strategy?.markets ?? []);
  const [selectedExchanges, setSelectedExchanges] = useState<string[]>(strategy?.supported_exchanges ?? []);
  const [leverageRange, setLeverageRange] = useState(strategy?.leverage_range ?? "");
  const [aum, setAum] = useState(strategy?.aum?.toString() ?? "");
  const [maxCapacity, setMaxCapacity] = useState(strategy?.max_capacity?.toString() ?? "");
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<StrategyDetailField, string>>>({});
  const [loading, setLoading] = useState(false);
  const [dataSource, setDataSource] = useState<"none" | "api" | "csv">(strategy?.api_key_id ? "api" : "none");
  const [showApiModal, setShowApiModal] = useState(false);
  const [showNoApiWarning, setShowNoApiWarning] = useState(false);
  const [apiExchange, setApiExchange] = useState("binance");
  const [apiKey, setApiKey] = useState("");
  const [apiSecret, setApiSecret] = useState("");
  const [apiPassphrase, setApiPassphrase] = useState("");
  const [apiLoading, setApiLoading] = useState(false);
  const [apiError, setApiError] = useState<string | null>(null);
  // 212-08 / SC3 — the validate-and-encrypt `!res.ok` arm renders from the
  // route's `code`, as an envelope. `apiError` keeps carrying every other
  // message this modal shows (a 2xx with no id, a network throw).
  const [apiEnvelope, setApiEnvelope] = useState<ErrorEnvelopeShape | null>(null);
  const [apiConnected, setApiConnected] = useState(!!strategy?.api_key_id);
  // KEYLINK-01: the id of the `api_keys` row the SERVER minted for this
  // session's connect. Before this state existed the id was destructured off the
  // response, type-checked, and then DROPPED — nothing ever carried it to a
  // `strategies` row. The key was billed against the user's quota,
  // `strategies.api_key_id` stayed NULL, no sync was ever enqueued, and the
  // button still flipped to "API Key Connected". It seeds from the strategy so
  // this and `apiConnected` can never disagree about WHICH key is attached.
  const [connectedKeyId, setConnectedKeyId] = useState<string | null>(
    strategy?.api_key_id ?? null,
  );
  const router = useRouter();

  function toggleItem(list: string[], item: string, setter: (v: string[]) => void) {
    setter(list.includes(item) ? list.filter((x) => x !== item) : [...list, item]);
  }

  // ⭐ 212 review IN-01 — closing or cancelling the connect modal clears the
  // previous refusal (and its correlation id), matching AllocatorExchangeManager.
  // Left set, reopening the modal showed the last failure and an id that belongs
  // to a request the user is no longer looking at.
  function closeApiModal() {
    setShowApiModal(false);
    setApiEnvelope(null);
    setApiError(null);
  }

  async function handleApiKeySubmit() {
    setApiLoading(true);
    setApiError(null);
    setApiEnvelope(null);
    // 212-08 — minted BEFORE the request and SENT on it, so the id the envelope
    // prints is one the route logged (`getCorrelationId()` prefers this header).
    const correlationId = newCorrelationId("key-validate");
    try {
      // F4 (Phase 122): canonicalize the exchange to lowercase at the ONE point
      // it enters the validate path — the api_keys DB CHECK and the Python
      // /validate-key intercept both key on lowercase, so a display-cased value
      // must never reach either. The Select value is already lowercase today; this
      // is the explicit chokepoint mirroring the wizard routes' toLowerCase().
      //
      // 160-03 / RANK-03: the INSERT this value used to also feed is GONE — the
      // route writes the row now and re-normalizes independently at its own
      // chokepoint (`exchangeNormalized`). This stays because it is what the
      // request body carries, and a component that sends a canonical venue is
      // one less place a stray casing can originate.
      const exchangeCanonical = apiExchange.trim().toLowerCase();
      const res = await fetch("/api/keys/validate-and-encrypt", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Correlation-Id": correlationId,
        },
        body: JSON.stringify({
          exchange: exchangeCanonical,
          api_key: apiKey,
          api_secret: apiSecret,
          passphrase: apiPassphrase || null,
          // 160-03 / RANK-03 — the persist discriminator. With it, the route
          // writes the api_keys row ITSELF, stamping `exchange` AND
          // `attested_venue` from the venue its own validateKey call
          // authenticated against, and returns `{ api_key_id }` with NO
          // ciphertext. The label moves into the body because the server now
          // composes the row; it names the venue by display name, not wire code.
          persist: true,
          label: `${venueLabel(exchangeCanonical)} key`,
        }),
      });
      if (!res.ok) {
        // 212-08 / SC3 — DISCRIMINATE ON THE CODE, NOT THE PROSE.
        //
        // The route's error bodies are CURATED on every arm (the persist arm
        // scrubs the raw PostgREST message at both log sinks and never places
        // it in the response, 160-02). The wire `code` picks the envelope
        // through the one shared recogniser; the `error` sentence is only ever
        // the CAUSE of the UNKNOWN shell, never a bare paragraph.
        //
        // A body we cannot parse is logged by STATUS and statusText only:
        // credentials ride this request and an error body may echo them.
        const parsed: unknown = await res.json().catch(() => PARSE_FAILED);
        if (parsed === PARSE_FAILED) {
          console.error(
            `[StrategyForm] validate-and-encrypt: response body was not JSON — ` +
              `HTTP ${res.status} (${res.statusText || "no body"})`,
          );
        }
        const body = parsed === PARSE_FAILED ? null : parsed;
        const { code, recognised } = recogniseValidateAndEncryptCode(body, res.status);
        const curated =
          typeof body === "object" && body !== null
            ? (body as { error?: unknown }).error
            : undefined;
        const base = buildEnvelope(code, correlationId);
        // Fallback (UI-SPEC SC3 rule 5): an unrecognised code with a curated
        // sentence keeps that sentence, inside the UNKNOWN shell.
        //
        // ⭐ 212 review WR-02 — rule 5 limits that fallback to a 4xx (or a body
        // with no code / the route's own `UNKNOWN`, which is the persist-INSERT
        // 500's specific sentence). A 5xx carrying a FORWARDED service code
        // (`KEK_UNAVAILABLE`, `SERVICE_KEY_UNCONFIGURED`, ...) is an operator
        // fault: the route's static "Key validation failed" sentence would read
        // as the user's key failing, so UNKNOWN's own cause renders instead.
        const wireCode =
          typeof body === "object" && body !== null
            ? (body as { code?: unknown }).code
            : undefined;
        const curatedAllowed =
          res.status < 500 || typeof wireCode !== "string" || wireCode === "UNKNOWN";
        setApiEnvelope(
          !recognised && curatedAllowed && typeof curated === "string" && curated.length > 0
            ? { ...base, cause: curated }
            : base,
        );
        return;
      }
      const { api_key_id: newKeyId } = await res.json();

      if (typeof newKeyId !== "string") {
        // Rule 12 / fail loud. A 2xx carrying no id means the server did not
        // persist — reporting the key as connected would leave the user
        // believing a key exists that will never sync.
        throw new Error("Your key was verified but not saved. Please try again.");
      }

      // D-03 / D-07 (200-12): this handler runs in create mode only — edit mode
      // renders no Data Source card, so there is no browser write of
      // `strategies.api_key_id` here. Re-pointing a strategy goes through the
      // confirmed route, never through this form.
      // Create mode has no row to attach to yet, so the id is held here and
      // rides in on the INSERT that handleSubmit composes (see the payload).
      setConnectedKeyId(newKeyId);
      setApiConnected(true);
      setDataSource("api");
      setShowApiModal(false);
      setApiKey("");
      setApiSecret("");
      setApiPassphrase("");
    } catch (err) {
      setApiError(err instanceof Error ? err.message : "Failed to connect key");
    } finally {
      setApiLoading(false);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();

    // If no data source and creating, show warning
    if (mode === "create" && !apiConnected && dataSource !== "csv") {
      setShowNoApiWarning(true);
      return;
    }

    setError(null);
    setFieldErrors({});
    const details = {
      description: description || null,
      category_id: effectiveCategoryId || null,
      strategy_types: selectedTypes,
      subtypes: selectedSubtypes,
      markets: selectedMarkets,
      supported_exchanges: selectedExchanges,
      leverage_range: leverageRange || null,
      aum: aum ? parseFloat(aum) : null,
      max_capacity: maxCapacity ? parseFloat(maxCapacity) : null,
    };
    const refused = strategyDetailErrors(details);
    if (refused) {
      setFieldErrors(refused);
      setError("Nothing was saved. Correct the marked fields and save again.");
      return;
    }
    setLoading(true);

    if (mode === "edit" && strategy) {
      // D-09 (200-12): an edit NEVER sends `name`; the name route is the only rename writer.
      try {
        const res = await fetch(`/api/strategies/${strategy.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(details),
        });
        if (!res.ok) {
          const body = (await res.json().catch(() => null)) as {
            fields?: Partial<Record<StrategyDetailField, string>>;
          } | null;
          setFieldErrors(body?.fields ?? {});
          setError(saveRefusal(res.status));
          setLoading(false);
          return;
        }
      } catch {
        setError("We could not confirm the save. Your text is still here. Check your connection, then save again.");
        setLoading(false);
        return;
      }
      router.push("/strategies?strategy_saved=1");
      router.refresh();
      return;
    }

    const supabase = createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) { setError("Not authenticated"); setLoading(false); return; }

    const payload = {
      user_id: user.id,
      name,
      ...details,
      // KEYLINK-01: create mode has no `strategies` row at connect time, so the
      // id the server minted can only reach the database here.
      ...(connectedKeyId ? { api_key_id: connectedKeyId } : {}),
    };

    const { error } = await supabase.from("strategies").insert(payload);
    if (error) { setError(toUserFacingStrategyError(error)); setLoading(false); return; }

    router.push("/strategies");
    router.refresh();
  }

  function proceedWithoutApi() {
    setShowNoApiWarning(false);
    setDataSource("csv");
    // Re-trigger submit
    const form = document.querySelector("form");
    if (form) form.requestSubmit();
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-6">
      <Card>
        <h2 className="text-lg font-semibold text-text-primary mb-4">Strategy details</h2>
        <div className="space-y-4">
          {mode === "create" && (
            <Select
              label="Strategy Name"
              options={STRATEGY_NAMES.map((n) => ({ value: n, label: n }))}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          )}
          <Textarea
            label="Description"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            rows={3}
            placeholder="Describe your strategy..."
            error={fieldErrors.description}
          />
          <Select
            label="Category"
            options={categories.map((c) => ({ value: c.id, label: c.name }))}
            value={effectiveCategoryId}
            onChange={(e) => setCategoryId(e.target.value)}
          />
        </div>
      </Card>

      <Card>
        <h2 className="text-lg font-semibold text-text-primary mb-4">Classification</h2>
        <div className="space-y-4">
          <ChipGroup label="Strategy types" items={[...STRATEGY_TYPES]} selected={selectedTypes} onToggle={(t) => toggleItem(selectedTypes, t, setSelectedTypes)} />
          <ChipGroup label="Subtypes" items={[...SUBTYPES]} selected={selectedSubtypes} onToggle={(t) => toggleItem(selectedSubtypes, t, setSelectedSubtypes)} />
          <ChipGroup label="Markets" items={[...MARKETS]} selected={selectedMarkets} onToggle={(t) => toggleItem(selectedMarkets, t, setSelectedMarkets)} />
          <ChipGroup label="Exchanges" items={[...EXCHANGES]} selected={selectedExchanges} onToggle={(t) => toggleItem(selectedExchanges, t, setSelectedExchanges)} />
        </div>
      </Card>

      <Card>
        <h2 className="text-lg font-semibold text-text-primary mb-4">Parameters</h2>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Input label="Leverage range" value={leverageRange} onChange={(e) => setLeverageRange(e.target.value)} placeholder="e.g. 1x - 5x" error={fieldErrors.leverage_range} />
          <Input label="AUM ($)" value={aum} onChange={(e) => setAum(e.target.value)} type="number" placeholder="0" error={fieldErrors.aum} />
          <Input label="Max capacity ($)" value={maxCapacity} onChange={(e) => setMaxCapacity(e.target.value)} type="number" placeholder="0" error={fieldErrors.max_capacity} />
        </div>
      </Card>

      {/* D-03 / D-07 (200-12): create only. Edit mode has no unconfirmed key writer. */}
      {mode === "create" && (
        <Card>
          <h2 className="text-lg font-semibold text-text-primary mb-4">Data source</h2>
          <p className="mb-4 text-sm text-text-secondary">
            A read-only key lets us compute your track record from the exchange. A CSV upload is
            labelled &ldquo;CSV uploaded&rdquo; on your factsheet.
          </p>
          <div className="flex gap-3">
            <Button
              type="button"
              onClick={() => setShowApiModal(true)}
              disabled={apiConnected}
            >
              {apiConnected ? "API Key Connected" : "Connect API Key"}
            </Button>
            <Button
              type="button"
              variant="secondary"
              onClick={() => setDataSource("csv")}
              disabled={dataSource === "csv"}
            >
              {dataSource === "csv" ? "CSV Selected" : "Upload CSV"}
            </Button>
          </div>
          {apiConnected && (
            <p className="text-xs text-positive mt-2">Read-only API key verified and connected.</p>
          )}
          {dataSource === "csv" && !apiConnected && (
            <p className="text-xs text-text-muted mt-2">You can upload your trade CSV after creating the strategy.</p>
          )}
        </Card>
      )}

      <FormError>{error}</FormError>

      <div className="flex gap-3">
        <Button variant="secondary" type="button" onClick={() => router.back()}>
          Cancel
        </Button>
        <Button type="submit" disabled={loading}>
          {loading ? "Saving..." : mode === "create" ? "Create strategy" : "Save changes"}
        </Button>
      </div>

      {/* API Key Modal: create only (D-03 / D-07, 200-12) */}
      {mode === "create" && (
        <Modal open={showApiModal} onClose={closeApiModal} busy={apiLoading} title="Connect Exchange API Key">
          <div className="space-y-4">
            <Select
              label="Exchange"
              options={EXCHANGE_OPTIONS}
              value={apiExchange}
              onChange={(e) => setApiExchange(e.target.value)}
            />
            <Input
              label="API Key"
              value={apiKey}
              onChange={(e) => setApiKey(readCredentialInput(e))}
              placeholder="Your read-only API key"
              {...CREDENTIAL_KEY_INPUT_PROPS}
            />
            <Input
              label="API Secret"
              value={apiSecret}
              onChange={(e) => setApiSecret(readCredentialInput(e))}
              placeholder="Your API secret"
              type="password"
              {...CREDENTIAL_SECRET_INPUT_PROPS}
            />
            {apiExchange === "okx" && (
              <Input
                label="Passphrase (OKX)"
                value={apiPassphrase}
                onChange={(e) => setApiPassphrase(e.target.value)}
                placeholder="OKX passphrase"
                type="password"
                {...CREDENTIAL_SECRET_INPUT_PROPS}
              />
            )}
            <p className="text-xs text-text-muted">
              Only read-only keys are accepted. Keys with trading or withdrawal permissions will be rejected.
            </p>
            {apiEnvelope && (
              <div className="mt-4">
                <ErrorEnvelope envelope={apiEnvelope} />
              </div>
            )}
            <FormError>{apiError}</FormError>
            <div className="flex gap-3">
              <Button variant="secondary" type="button" onClick={closeApiModal} disabled={apiLoading}>Cancel</Button>
              <Button type="button" onClick={handleApiKeySubmit} disabled={apiLoading || !apiKey || !apiSecret}>
                {apiLoading ? "Validating..." : "Connect Key"}
              </Button>
            </div>
          </div>
        </Modal>
      )}

      {/* No API Warning Modal */}
      <Modal open={showNoApiWarning} onClose={() => setShowNoApiWarning(false)} title="Connect Your Data">
        <div className="space-y-4">
          <p className="text-sm text-text-secondary">
            You haven&apos;t connected an API key. A read-only key lets us compute your track record from the exchange.
          </p>
          <div className="flex flex-col gap-2">
            <Button type="button" onClick={() => { setShowNoApiWarning(false); setShowApiModal(true); }}>
              Connect API Key (recommended)
            </Button>
            <Button type="button" variant="secondary" onClick={proceedWithoutApi}>
              Continue without API key
            </Button>
          </div>
        </div>
      </Modal>
    </form>
  );
}

function ChipGroup({ label, items, selected, onToggle }: {
  label: string; items: string[]; selected: string[]; onToggle: (item: string) => void;
}) {
  return (
    <div>
      <p className="text-sm font-medium text-text-primary mb-2">{label}</p>
      <div className="flex flex-wrap gap-2">
        {items.map((item) => (
          <button
            key={item}
            type="button"
            aria-pressed={selected.includes(item)}
            onClick={() => onToggle(item)}
            className={`rounded-md px-3 py-1.5 text-xs font-medium border transition-colors ${
              selected.includes(item)
                ? "border-accent bg-accent/10 text-accent"
                : "border-border text-text-muted hover:border-accent/50"
            }`}
          >
            {item}
          </button>
        ))}
      </div>
    </div>
  );
}
