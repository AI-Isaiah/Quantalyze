import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { isAdminUser } from "@/lib/admin";
import { assertSameOrigin } from "@/lib/csrf";
import { NO_STORE_HEADERS } from "@/lib/api/headers";
import { readAllPages, readAllRanges } from "@/lib/read-all-pages";

// Phase 277: dependent reads are chunked by allocator id (the URL carries the id list) and every
// chunk is paged (143 allocators x 7 retained batches already pass PostgREST's 1000-row cap).
const IN_CHUNK = 100;

function chunk<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

type PostgrestErrorLike = { code?: string; message?: string };

/**
 * The paging helper wraps a failed page as `{ message, cause }`; the branches below read the
 * PostgREST `code` / `message`, which live on the cause.
 */
function postgrestErrorOf(error: { message: string; cause?: unknown }): PostgrestErrorLike {
  return typeof error.cause === "object" && error.cause !== null
    ? (error.cause as PostgrestErrorLike)
    : error;
}

type BatchRow = {
  id: string;
  allocator_id: string;
  computed_at: string;
  mode: string;
  candidate_count: number;
  filter_relaxed: boolean;
};
type PreferenceRow = {
  user_id: string;
  mandate_archetype: string | null;
  founder_notes: string | null;
};
type IntroRow = { allocator_id: string; created_at: string };
type ProfileRow = {
  id: string;
  display_name: string | null;
  company: string | null;
  email: string | null;
  role: string;
  preferences_updated_at: string | null;
};

// GET /api/admin/match/allocators
//
// Returns the allocator list for the /admin/match index page, with triage-sort
// metadata (days since last intro, new candidates since last visit, etc).
//
// Triage sort: "needs attention" first = (new candidates since last visit) OR
// (no intro sent in 14 days). Then stale-batch, then zero decisions, then recency.
//
// Audit-2026-05-07 C-0041: response carries allocator PII (display_name, email,
// company). Mirror the sibling admin/match POST/DELETE handlers and require a
// same-origin Origin/Referer header — defense-in-depth on top of the admin
// auth gate so a token-replay or stolen-session probe from an off-origin
// context fails at the perimeter instead of fetching the PII payload.
export async function GET(req: NextRequest): Promise<NextResponse> {
  const csrfError = assertSameOrigin(req);
  if (csrfError) return csrfError;

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  // P444 (audit-2026-05-07) — RFC 7235: 401 unauthenticated, 403 forbidden.
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers: NO_STORE_HEADERS });
  }
  if (!(await isAdminUser(supabase, user))) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403, headers: NO_STORE_HEADERS });
  }

  const admin = createAdminClient();

  // Load all allocators (role IN ('allocator', 'both'))
  // The profiles table is from migration 001 — if THIS query fails, surface the error.
  const profilesRead = await readAllPages<ProfileRow>({
    label: "admin/match/allocators profiles",
    keyOf: (p) => p.id,
    fetchPage: (after, pageSize) => {
      let query = admin
        .from("profiles")
        .select("id, display_name, company, email, role, preferences_updated_at")
        .in("role", ["allocator", "both"]);
      if (after !== null) query = query.gt("id", after);
      return query.order("id", { ascending: true }).limit(pageSize);
    },
  });
  const profiles = profilesRead.data;
  const profilesErr = profilesRead.error ? postgrestErrorOf(profilesRead.error) : null;

  if (profilesErr) {
    console.error("[api/admin/match/allocators] profiles error:", profilesErr);
    // 'preferences_updated_at' is added by migration 011. If it's missing, the
    // founder hasn't applied the migration yet — surface that explicitly.
    const isSchemaError =
      profilesErr.code === "PGRST205" ||
      profilesErr.message?.includes("preferences_updated_at") ||
      profilesErr.message?.includes("schema cache");
    return NextResponse.json(
      {
        error: isSchemaError
          ? "Match engine schema not found. Apply migration 011 to your Supabase project."
          : "Failed to load allocators",
      },
      { status: isSchemaError ? 503 : 500, headers: NO_STORE_HEADERS },
    );
  }

  const allocators = profiles ?? [];
  const allocatorIds = allocators.map((a) => a.id);

  if (allocatorIds.length === 0) {
    return NextResponse.json({ allocators: [] }, { headers: NO_STORE_HEADERS });
  }

  // The three dependent reads run per 100-id chunk and are concatenated in chunk order. A
  // per-allocator "latest" pick below stays correct across chunks because an allocator's rows
  // all sit in ONE chunk.
  const batchRows: BatchRow[] = [];
  const prefRows: PreferenceRow[] = [];
  const introRows: IntroRow[] = [];
  for (const ids of chunk(allocatorIds, IN_CHUNK)) {
    const [batchesRead, prefsRead, introsRead] = await Promise.all([
      // Latest batch per allocator
      readAllRanges<BatchRow>({
        label: "admin/match/allocators match_batches",
        fetchRange: (from, to) =>
          admin
            .from("match_batches")
            .select(
              "id, allocator_id, computed_at, mode, candidate_count, filter_relaxed",
            )
            .in("allocator_id", ids)
            .order("computed_at", { ascending: false })
            .order("id", { ascending: false })
            .range(from, to),
      }),
      // Preferences (mandate archetype specifically)
      readAllPages<PreferenceRow>({
        label: "admin/match/allocators allocator_preferences",
        keyOf: (r) => r.user_id,
        fetchPage: (after, pageSize) => {
          let query = admin
            .from("allocator_preferences")
            .select("user_id, mandate_archetype, founder_notes")
            .in("user_id", ids);
          if (after !== null) query = query.gt("user_id", after);
          return query.order("user_id", { ascending: true }).limit(pageSize);
        },
      }),
      // Latest sent_as_intro per allocator (to compute days-since-last-intro)
      readAllRanges<IntroRow>({
        label: "admin/match/allocators match_decisions",
        fetchRange: (from, to) =>
          admin
            .from("match_decisions")
            .select("allocator_id, created_at")
            .eq("decision", "sent_as_intro")
            .in("allocator_id", ids)
            .order("created_at", { ascending: false })
            .order("id", { ascending: false })
            .range(from, to),
      }),
    ]);

    // Any failed dependent read answers the same stable envelope: a 200 with null archetype,
    // notes or last-intro for the failed chunk would read as "no data" to the admin, not as a
    // failed read. The raw error is logged, never returned (M-0916).
    if (batchesRead.error || prefsRead.error || introsRead.error) {
      const readError = batchesRead.error ?? prefsRead.error ?? introsRead.error;
      const batchErr = readError ? postgrestErrorOf(readError) : null;
      console.error("[api/admin/match/allocators] dependent read error:", readError);
      const isSchemaError = batchErr?.code === "PGRST205";
      return NextResponse.json(
        {
          error: isSchemaError
            ? "Match engine schema not found. Apply migration 011 to your Supabase project."
            : "Failed to load match data",
        },
        { status: isSchemaError ? 503 : 500, headers: NO_STORE_HEADERS },
      );
    }
    batchRows.push(...batchesRead.data);

    prefRows.push(...prefsRead.data);
    introRows.push(...introsRead.data);
  }

  const latestBatchByAllocator = new Map<string, Omit<BatchRow, "allocator_id">>();
  for (const row of batchRows) {
    if (!latestBatchByAllocator.has(row.allocator_id)) {
      latestBatchByAllocator.set(row.allocator_id, {
        id: row.id,
        computed_at: row.computed_at,
        mode: row.mode,
        candidate_count: row.candidate_count,
        filter_relaxed: row.filter_relaxed,
      });
    }
  }

  const prefsByAllocator = new Map<string, { mandate_archetype: string | null; founder_notes: string | null }>();
  for (const row of prefRows) {
    prefsByAllocator.set(row.user_id, {
      mandate_archetype: row.mandate_archetype,
      founder_notes: row.founder_notes,
    });
  }

  const lastIntroByAllocator = new Map<string, string>();
  for (const row of introRows) {
    if (!lastIntroByAllocator.has(row.allocator_id)) {
      lastIntroByAllocator.set(row.allocator_id, row.created_at);
    }
  }

  // Assemble + score
  const now = Date.now();
  const enriched = allocators.map((a) => {
    const batch = latestBatchByAllocator.get(a.id);
    const prefs = prefsByAllocator.get(a.id);
    const lastIntro = lastIntroByAllocator.get(a.id);

    let daysSinceLastIntro: number | null = null;
    if (lastIntro) {
      daysSinceLastIntro = Math.floor((now - Date.parse(lastIntro)) / 86_400_000);
    }

    let hoursSinceRecompute: number | null = null;
    if (batch?.computed_at) {
      hoursSinceRecompute = Math.floor((now - Date.parse(batch.computed_at)) / 3_600_000);
    }

    const needsAttention =
      batch !== undefined && batch.candidate_count > 0 &&
      (daysSinceLastIntro === null || daysSinceLastIntro > 14);
    const isStale = hoursSinceRecompute !== null && hoursSinceRecompute > 48;
    const zeroDecisions = daysSinceLastIntro === null;

    // Triage score: higher = more urgent
    let triageScore = 0;
    if (needsAttention) triageScore += 100;
    if (isStale) triageScore += 50;
    if (zeroDecisions) triageScore += 25;
    if (batch?.filter_relaxed) triageScore += 30;

    return {
      id: a.id,
      display_name: a.display_name,
      company: a.company,
      email: a.email,
      role: a.role,
      mandate_archetype: prefs?.mandate_archetype ?? null,
      has_founder_notes: Boolean(prefs?.founder_notes),
      latest_batch: batch ?? null,
      hours_since_recompute: hoursSinceRecompute,
      days_since_last_intro: daysSinceLastIntro,
      needs_attention: needsAttention,
      is_stale: isStale,
      zero_decisions: zeroDecisions,
      triage_score: triageScore,
    };
  });

  // Sort by triage score desc, then by recency
  enriched.sort((a, b) => {
    if (b.triage_score !== a.triage_score) return b.triage_score - a.triage_score;
    const aRecent = a.latest_batch?.computed_at ?? "";
    const bRecent = b.latest_batch?.computed_at ?? "";
    return bRecent.localeCompare(aRecent);
  });

  return NextResponse.json({ allocators: enriched }, { headers: NO_STORE_HEADERS });
}
