"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

/** Household moved into Settings. Old links, bookmarks and installed shortcuts land there. */
export default function HouseholdPage() {
  const router = useRouter();
  useEffect(() => router.replace("/settings#household"), [router]);
  return null;
}
