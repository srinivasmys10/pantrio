"use client";

import { useEffect } from "react";
import { ArrowLeftRight, CalendarDays, LogOut, Palette, UserRound, Users } from "lucide-react";
import { FailedChanges } from "@/components/failed-changes";
import { HouseholdSettings } from "@/components/household-settings";
import { PalettePicker } from "@/components/palette-picker";
import { Segmented, SettingRow, SettingsSection } from "@/components/settings";
import { useSignOut } from "@/components/sign-out";
import { ThemeSwitch } from "@/components/theme-switch";
import { Button } from "@/components/ui";
import { useAuth } from "@/lib/auth";
import { setWeekNav, setWeekStart, useWeekNav, useWeekStart, type WeekNav, type WeekStart } from "@/lib/meal-plan";

export default function SettingsPage() {
  const { user } = useAuth();
  const signOut = useSignOut();
  const weekStart = useWeekStart();
  const weekNav = useWeekNav();

  // Links like /settings#household (invite banner, "invite your household", old /household bookmarks)
  useEffect(() => {
    const id = window.location.hash.slice(1);
    if (!id) return;
    const t = setTimeout(() => document.getElementById(id)?.scrollIntoView({ block: "start" }), 60);
    return () => clearTimeout(t);
  }, []);

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <div className="pt-2 md:pt-0">
        <h1 className="font-display text-4xl font-extrabold leading-[0.98] tracking-[-0.045em] md:text-5xl">Settings</h1>
        <p className="mt-1.5 text-sm text-zinc-500">Your household, and how Pantrio looks and works for you.</p>
      </div>

      <FailedChanges />

      <SettingsSection
        id="household"
        bare
        title="Household"
        icon={Users}
        description="Everyone here shares one inventory, shopping list, menu and price history, kept in sync live."
      >
        <HouseholdSettings />
      </SettingsSection>

      <SettingsSection title="Appearance" icon={Palette} description="Saved on this device only.">
        <SettingRow label="Mode" hint="Auto matches your device's light or dark setting.">
          <ThemeSwitch />
        </SettingRow>
        <SettingRow stacked label="Colour theme" hint="Every theme works in light and dark mode. Changes straight away.">
          <PalettePicker />
        </SettingRow>
      </SettingsSection>

      <SettingsSection title="Meal plan" icon={CalendarDays} description="Saved on this device only.">
        <SettingRow label="Week starts on" hint="How weeks are shown on This week's menu.">
          <Segmented<WeekStart>
            label="Week starts on"
            value={weekStart}
            onChange={setWeekStart}
            options={[
              { value: "monday", label: "Monday" },
              { value: "sunday", label: "Sunday" },
            ]}
          />
        </SettingRow>
        <SettingRow label="Pick weeks with" hint="Arrows move one week at a time. Calendar shows the month, so you can jump to any week.">
          <Segmented<WeekNav>
            label="Pick weeks with"
            value={weekNav}
            onChange={setWeekNav}
            options={[
              { value: "arrows", label: "Arrows", icon: ArrowLeftRight },
              { value: "calendar", label: "Calendar", icon: CalendarDays },
            ]}
          />
        </SettingRow>
      </SettingsSection>

      <SettingsSection title="Account" icon={UserRound}>
        <SettingRow label="Signed in as" hint={user?.email}>
          <Button variant="secondary" onClick={() => void signOut()}>
            <LogOut className="size-4" /> Sign out
          </Button>
        </SettingRow>
      </SettingsSection>
    </div>
  );
}
