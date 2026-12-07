export const dynamic = 'force-dynamic';

import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { redirect } from "next/navigation";
import { listCategoriesWithCounts } from "@/app/actions/categories";
import SettingsView from "./SettingsView";

export default async function SettingsPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect("/login");
  }

  const adminClient = createAdminClient();
  let role = user.app_metadata?.role || user.user_metadata?.role;

  if (!role) {
    const { data: dbUser } = await adminClient
      .from("users")
      .select("role")
      .eq("supabase_uid", user.id)
      .maybeSingle();

    role = dbUser?.role;
  }

  if (!role && user.email) {
    const { data: dbUserEmail } = await adminClient
      .from("users")
      .select("role")
      .eq("email", user.email)
      .maybeSingle();

    role = dbUserEmail?.role;
  }

  const userRole = role || "ADMIN";
  const isSuperAdmin = userRole === "SUPERADMIN";

  let initialCategoryData = null;
  if (isSuperAdmin) {
    initialCategoryData = await listCategoriesWithCounts();
  }

  return (
    <SettingsView
      userRole={userRole}
      initialCategoryData={initialCategoryData}
    />
  );
}
