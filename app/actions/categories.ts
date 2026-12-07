"use server";

import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { revalidatePath, revalidateTag } from "next/cache";
import { cookies } from "next/headers";
import { logActivity } from "@/lib/logActivity";
import { getIsolatedCategory } from "@/lib/categoryIsolation";
import { z } from "zod";

export type CategoryWithCount = {
  id: number;
  name: string;
  productCount: number;
  isIsolated: boolean;
};

export type CategoryManagementData = {
  categories: CategoryWithCount[];
  isolatedCategoryId: number | null;
  isolatedCategoryName: string | null;
  totalCategories: number;
  totalProducts: number;
  userRole: string;
};

// Ensure caller is authenticated
async function requireAuth() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    throw new Error("Unauthorized: Please sign in");
  }

  const adminClient = createAdminClient();
  const { data: dbUser } = await adminClient
    .from("users")
    .select("id, role")
    .eq("supabase_uid", user.id)
    .maybeSingle();

  let userId = dbUser?.id;
  let role = user.app_metadata?.role || user.user_metadata?.role || dbUser?.role || "ADMIN";

  if (!userId && user.email) {
    const { data: dbUserEmail } = await adminClient
      .from("users")
      .select("id, role")
      .eq("email", user.email)
      .maybeSingle();
    userId = dbUserEmail?.id;
    if (dbUserEmail?.role) role = dbUserEmail.role;
  }

  if (!userId) {
    throw new Error("Your account is not fully linked to a staff profile.");
  }

  return { supabase, user, userId, role };
}

// Strict guard: Only SUPERADMIN can manage categories and isolation
async function verifySuperadmin() {
  const auth = await requireAuth();
  if (auth.role !== "SUPERADMIN") {
    throw new Error("Unauthorized: Only SUPERADMIN can perform this action");
  }
  return auth;
}

/**
 * List all categories with associated product counts and isolation state.
 */
export async function listCategoriesWithCounts(): Promise<CategoryManagementData> {
  const { role } = await requireAuth();
  const adminClient = createAdminClient();

  // 1. Fetch categories
  const { data: categories, error: catError } = await adminClient
    .from("categories")
    .select("id, name")
    .order("name", { ascending: true });

  if (catError) {
    console.error("Error fetching categories:", catError);
    return {
      categories: [],
      isolatedCategoryId: null,
      isolatedCategoryName: null,
      totalCategories: 0,
      totalProducts: 0,
      userRole: role,
    };
  }

  // 2. Fetch product category IDs to aggregate counts
  const { data: products, error: prodError } = await adminClient
    .from("products")
    .select("category_id");

  const countMap = new Map<number, number>();
  let totalProducts = 0;

  if (!prodError && products) {
    totalProducts = products.length;
    for (const p of products) {
      if (p.category_id) {
        countMap.set(p.category_id, (countMap.get(p.category_id) || 0) + 1);
      }
    }
  }

  // 3. Get current isolated category
  const isolationInfo = await getIsolatedCategory();

  const formattedCategories: CategoryWithCount[] = (categories || []).map((cat) => ({
    id: cat.id,
    name: cat.name,
    productCount: countMap.get(cat.id) || 0,
    isIsolated: isolationInfo.isolatedCategoryId === cat.id,
  }));

  return {
    categories: formattedCategories,
    isolatedCategoryId: isolationInfo.isolatedCategoryId,
    isolatedCategoryName: isolationInfo.categoryName,
    totalCategories: formattedCategories.length,
    totalProducts,
    userRole: role,
  };
}

const categorySchema = z.object({
  name: z
    .string()
    .min(2, "Category name must be at least 2 characters")
    .max(60, "Category name cannot exceed 60 characters")
    .transform((val) => val.trim()),
});

/**
 * Create a new category.
 * Restricted to SUPERADMIN.
 */
export async function createCategoryAction(name: string): Promise<{ success?: boolean; error?: string; category?: any }> {
  try {
    const { userId } = await verifySuperadmin();
    const parsed = categorySchema.safeParse({ name });

    if (!parsed.success) {
      return { error: parsed.error.issues[0].message };
    }

    const cleanName = parsed.data.name;
    const adminClient = createAdminClient();

    // Check duplicate
    const { data: existing } = await adminClient
      .from("categories")
      .select("id")
      .ilike("name", cleanName)
      .maybeSingle();

    if (existing) {
      return { error: `Category "${cleanName}" already exists.` };
    }

    const { data: newCat, error } = await adminClient
      .from("categories")
      .insert({ name: cleanName })
      .select()
      .single();

    if (error) {
      return { error: error.message };
    }

    await logActivity(
      adminClient,
      userId,
      "CATEGORY_ADDED",
      "category",
      newCat.id,
      `Created category "${cleanName}"`
    );

    revalidateTag("categories", "max" as any);
    revalidatePath("/dashboard/settings");
    revalidatePath("/dashboard/products");
    revalidatePath("/dashboard/pos");

    return { success: true, category: newCat };
  } catch (err: any) {
    return { error: err.message || "Failed to create category" };
  }
}

/**
 * Update/rename an existing category.
 * Restricted to SUPERADMIN.
 */
export async function updateCategoryAction(
  id: number,
  name: string
): Promise<{ success?: boolean; error?: string }> {
  try {
    const { userId } = await verifySuperadmin();
    const parsed = categorySchema.safeParse({ name });

    if (!parsed.success) {
      return { error: parsed.error.issues[0].message };
    }

    const cleanName = parsed.data.name;
    const adminClient = createAdminClient();

    // Check if another category has the same name
    const { data: existing } = await adminClient
      .from("categories")
      .select("id")
      .ilike("name", cleanName)
      .neq("id", id)
      .maybeSingle();

    if (existing) {
      return { error: `Another category named "${cleanName}" already exists.` };
    }

    const { error } = await adminClient
      .from("categories")
      .update({ name: cleanName })
      .eq("id", id);

    if (error) {
      return { error: error.message };
    }

    // If this category is currently isolated, update the isolated category cookie & app_settings
    const isolation = await getIsolatedCategory();
    if (isolation.isolatedCategoryId === id) {
      try {
        await adminClient.from("app_settings").upsert({
          key: "isolated_category",
          value: { category_id: id, category_name: cleanName },
          updated_at: new Date().toISOString(),
          updated_by: userId,
        });
      } catch {}

      try {
        const cookieStore = await cookies();
        cookieStore.set("isolated_category_name", encodeURIComponent(cleanName), {
          path: "/",
          maxAge: 31536000,
        });
      } catch {}
    }

    await logActivity(
      adminClient,
      userId,
      "CATEGORY_UPDATED",
      "category",
      id,
      `Renamed category to "${cleanName}"`
    );

    revalidateTag("categories", "max" as any);
    revalidateTag("category-isolation", "max" as any);
    revalidateTag("products", "max" as any);
    revalidatePath("/dashboard/settings");
    revalidatePath("/dashboard/products");
    revalidatePath("/dashboard/pos");

    return { success: true };
  } catch (err: any) {
    return { error: err.message || "Failed to update category" };
  }
}

/**
 * Delete a category.
 * Guardrails:
 * - Cannot delete if products are associated.
 * - Cannot delete if currently isolated.
 * Restricted to SUPERADMIN.
 */
export async function deleteCategoryAction(id: number): Promise<{ success?: boolean; error?: string }> {
  try {
    const { userId } = await verifySuperadmin();
    const adminClient = createAdminClient();

    // 1. Check if category is currently isolated
    const isolation = await getIsolatedCategory();
    if (isolation.isolatedCategoryId === id) {
      return {
        error: "Cannot delete this category while Category Isolation is active for it. Please disable isolation first.",
      };
    }

    // 2. Check if products exist in this category
    const { count, error: countErr } = await adminClient
      .from("products")
      .select("id", { count: "exact", head: true })
      .eq("category_id", id);

    if (countErr) {
      return { error: countErr.message };
    }

    if (count && count > 0) {
      return {
        error: `Cannot delete category: ${count} product${count > 1 ? "s are" : " is"} currently assigned to it. Please reassign or delete these products first.`,
      };
    }

    // 3. Fetch category name for audit log
    const { data: catData } = await adminClient
      .from("categories")
      .select("name")
      .eq("id", id)
      .single();

    const catName = catData?.name || `ID #${id}`;

    // 4. Perform deletion
    const { error } = await adminClient
      .from("categories")
      .delete()
      .eq("id", id);

    if (error) {
      return { error: error.message };
    }

    await logActivity(
      adminClient,
      userId,
      "CATEGORY_DELETED",
      "category",
      id,
      `Deleted category "${catName}"`
    );

    revalidateTag("categories", "max" as any);
    revalidatePath("/dashboard/settings");
    revalidatePath("/dashboard/products");
    revalidatePath("/dashboard/pos");

    return { success: true };
  } catch (err: any) {
    return { error: err.message || "Failed to delete category" };
  }
}

/**
 * Toggle or set Category Isolation Mode.
 * - categoryId = number: Enters isolation mode for that category.
 * - categoryId = null: Disables isolation mode (all categories shown).
 * Restricted to SUPERADMIN.
 */
export async function toggleCategoryIsolationAction(
  categoryId: number | null
): Promise<{ success?: boolean; error?: string; isolatedCategoryId?: number | null }> {
  try {
    const { userId } = await verifySuperadmin();
    const adminClient = createAdminClient();
    const cookieStore = await cookies();

    let catName: string | null = null;

    if (categoryId !== null) {
      // Verify category exists
      const { data: cat, error } = await adminClient
        .from("categories")
        .select("id, name")
        .eq("id", categoryId)
        .single();

      if (error || !cat) {
        return { error: "Specified category does not exist." };
      }
      catName = cat.name;

      // 1. Try to upsert into app_settings
      try {
        await adminClient.from("app_settings").upsert({
          key: "isolated_category",
          value: { category_id: categoryId, category_name: catName },
          updated_at: new Date().toISOString(),
          updated_by: userId,
        });
      } catch (e) {
        console.warn("Could not upsert into app_settings, will use activity_logs fallback");
      }

      // 2. Audit log
      await logActivity(
        adminClient,
        userId,
        "CATEGORY_ISOLATED",
        "category",
        categoryId,
        JSON.stringify({ category_id: categoryId, category_name: catName })
      );

      // 3. Set cookies for SSR hydration
      cookieStore.set("isolated_category_id", String(categoryId), {
        path: "/",
        maxAge: 31536000,
        sameSite: "lax",
      });
      cookieStore.set("isolated_category_name", encodeURIComponent(catName || ""), {
        path: "/",
        maxAge: 31536000,
        sameSite: "lax",
      });
    } else {
      // Disable isolation
      try {
        await adminClient.from("app_settings").upsert({
          key: "isolated_category",
          value: { category_id: null, category_name: null },
          updated_at: new Date().toISOString(),
          updated_by: userId,
        });
      } catch (e) {
        console.warn("Could not update app_settings for de-isolation");
      }

      await logActivity(
        adminClient,
        userId,
        "CATEGORY_DEISOLATED",
        "category",
        0,
        "Category isolation cleared by Superadmin"
      );

      cookieStore.set("isolated_category_id", "NONE", {
        path: "/",
        maxAge: 31536000,
        sameSite: "lax",
      });
      cookieStore.delete("isolated_category_name");
    }

    // Invalidate all related caches and routes
    revalidateTag("category-isolation", "max" as any);
    revalidateTag("categories", "max" as any);
    revalidateTag("products", "max" as any);

    revalidatePath("/dashboard/settings");
    revalidatePath("/dashboard/products");
    revalidatePath("/dashboard/pos");
    revalidatePath("/dashboard/orders");
    revalidatePath("/dashboard/bookings");
    revalidatePath("/dashboard");

    return { success: true, isolatedCategoryId: categoryId };
  } catch (err: any) {
    return { error: err.message || "Failed to update category isolation mode" };
  }
}
