import { createAdminClient } from "@/lib/supabase/admin";
import { cookies } from "next/headers";
import { unstable_cache } from "next/cache";

export type IsolatedCategoryInfo = {
  isolatedCategoryId: number | null;
  categoryName: string | null;
};

/**
 * Internal DB query to fetch isolated category from DB (app_settings or activity_logs fallback).
 */
async function fetchIsolatedCategoryFromDB(): Promise<IsolatedCategoryInfo> {
  const adminClient = createAdminClient();

  // 1. Attempt reading from `app_settings`
  try {
    const { data, error } = await adminClient
      .from("app_settings")
      .select("value")
      .eq("key", "isolated_category")
      .maybeSingle();

    if (!error && data && data.value) {
      const val = data.value as { category_id: number | null; category_name?: string | null };
      if (val.category_id && val.category_id > 0) {
        return {
          isolatedCategoryId: val.category_id,
          categoryName: val.category_name || null,
        };
      }
      return { isolatedCategoryId: null, categoryName: null };
    }
  } catch (err) {
    // If table doesn't exist, fall through to activity_logs
  }

  // 2. Fallback: check latest CATEGORY_ISOLATED / CATEGORY_DEISOLATED in activity_logs
  try {
    const { data: logs, error: logError } = await adminClient
      .from("activity_logs")
      .select("action, entity_id, details")
      .in("action", ["CATEGORY_ISOLATED", "CATEGORY_DEISOLATED"])
      .order("created_at", { ascending: false })
      .limit(1);

    if (!logError && logs && logs.length > 0) {
      const latest = logs[0];
      if (latest.action === "CATEGORY_ISOLATED" && latest.entity_id) {
        const catId = parseInt(latest.entity_id, 10);
        let catName: string | null = null;
        if (latest.details) {
          try {
            const parsed = JSON.parse(latest.details);
            catName = parsed.category_name || null;
          } catch {
            catName = latest.details;
          }
        }
        return {
          isolatedCategoryId: isNaN(catId) ? null : catId,
          categoryName: catName,
        };
      }
    }
  } catch (err) {
    console.error("Error reading isolated category fallback:", err);
  }

  return { isolatedCategoryId: null, categoryName: null };
}

/**
 * Cached fetcher for isolated category with tag invalidation.
 */
export const getCachedIsolatedCategory = unstable_cache(
  fetchIsolatedCategoryFromDB,
  ["isolated-category-cache"],
  { tags: ["category-isolation"], revalidate: 3600 }
);

/**
 * Get the currently isolated category.
 * Checks cookie for instant SSR request context, then cached DB record.
 */
export async function getIsolatedCategory(): Promise<IsolatedCategoryInfo> {
  // Check cookie first for zero-latency SSR
  try {
    const cookieStore = await cookies();
    const cookieVal = cookieStore.get("isolated_category_id")?.value;
    const cookieName = cookieStore.get("isolated_category_name")?.value;

    if (cookieVal) {
      const parsed = parseInt(cookieVal, 10);
      if (!isNaN(parsed) && parsed > 0) {
        return {
          isolatedCategoryId: parsed,
          categoryName: cookieName ? decodeURIComponent(cookieName) : null,
        };
      } else if (cookieVal === "NONE") {
        return { isolatedCategoryId: null, categoryName: null };
      }
    }
  } catch {
    // cookies() unavailable in certain test or static render contexts
  }

  // Fetch from cached DB
  return getCachedIsolatedCategory();
}

/**
 * Returns just the category ID if isolated, or null if normal mode.
 */
export async function getIsolatedCategoryId(): Promise<number | null> {
  const info = await getIsolatedCategory();
  return info.isolatedCategoryId;
}
