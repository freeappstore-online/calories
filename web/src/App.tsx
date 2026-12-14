import { useState, useCallback, useEffect, useMemo, useRef } from "react";
import type { DailyLog, SavedMeal, TargetOverrides, UserProfile, FoodEntry, MealType } from "./data/types";
import { today, shiftDate } from "./lib/dates";
import {
  getLog,
  saveLog,
  getTargetOverrides,
  saveTargetOverrides,
  getSavedMeals,
  saveSavedMeals,
  getProfile,
  saveProfile,
} from "./lib/storage";
import { computeTargets, TargetsContext } from "./lib/targets";
import DailyLogView from "./components/DailyLogView";
import DashboardView from "./components/DashboardView";
import ProfileView from "./components/ProfileView";
import FoodsView from "./components/FoodsView";
import { OPEN_LABEL_SCANNER_EVENT } from "./lib/labelScanner";
import { DATA_CHANGED_EVENT } from "./lib/aiTools";
import { useAiAccess } from "./lib/useAiAccess";

type Page = "log" | "foods" | "dashboard" | "profile";

const NAV_ITEMS: { id: Page; label: string; icon: React.ReactNode }[] = [
  {
    id: "log",
    label: "Log",
    icon: (
      <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2" />
      </svg>
    ),
  },
  {
    id: "foods",
    label: "Foods",
    icon: (
      <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M4 6a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2H6a2 2 0 01-2-2V6zm10 0a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2h-2a2 2 0 01-2-2V6zM4 16a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2H6a2 2 0 01-2-2v-2zm10 0a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2h-2a2 2 0 01-2-2v-2z" />
      </svg>
    ),
  },
  {
    id: "dashboard",
    label: "Dashboard",
    icon: (
      <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z" />
      </svg>
    ),
  },
  {
    id: "profile",
    label: "Profile",
    icon: (
      <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z" />
      </svg>
    ),
  },
];

export default function App() {
  const [page, setPage] = useState<Page>("log");
  const [date, setDate] = useState(today());
  const [log, setLog] = useState<DailyLog>(() => getLog(today()));
  const [overrides, setOverrides] = useState<TargetOverrides>(getTargetOverrides);
  const [savedMeals, setSavedMeals] = useState<SavedMeal[]>(getSavedMeals);
  const [profile, setProfile] = useState<UserProfile | null>(getProfile);

  // "Set up Label scanner in Profile" link inside the Create food dialog
  useEffect(() => {
    const open = () => {
      setPage("profile");
      requestAnimationFrame(() => document.getElementById("label-scanner")?.scrollIntoView());
    };
    window.addEventListener(OPEN_LABEL_SCANNER_EVENT, open);
    return () => window.removeEventListener(OPEN_LABEL_SCANNER_EVENT, open);
  }, []);

  // The AI tools (Profile → AI access) change the log and custom foods behind the screen's back
  const aiAccess = useAiAccess();
  const dateRef = useRef(date);
  dateRef.current = date;
  const [dataVersion, setDataVersion] = useState(0);
  useEffect(() => {
    const reload = () => {
      setLog(getLog(dateRef.current));
      setDataVersion((v) => v + 1);
    };
    // Another tab wrote (key is null when storage was cleared): saving this tab's old copy would undo it
    const onStorage = (e: StorageEvent) => {
      if (e.key !== null && !e.key.startsWith("calories_")) return;
      setOverrides(getTargetOverrides());
      setSavedMeals(getSavedMeals());
      setProfile(getProfile());
      window.dispatchEvent(new Event(DATA_CHANGED_EVENT));
    };
    window.addEventListener(DATA_CHANGED_EVENT, reload);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(DATA_CHANGED_EVENT, reload);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  // Roll the selected day over after midnight if it was following "today"
  const lastToday = useRef(today());
  useEffect(() => {
    const rollover = () => {
      const now = today();
      if (now === lastToday.current) return;
      const prev = lastToday.current;
      lastToday.current = now;
      setDate((d) => (d === prev ? now : d));
    };
    document.addEventListener("visibilitychange", rollover);
    window.addEventListener("focus", rollover);
    return () => {
      document.removeEventListener("visibilitychange", rollover);
      window.removeEventListener("focus", rollover);
    };
  }, []);

  // Reload log when date changes
  useEffect(() => {
    setLog(getLog(date));
  }, [date]);

  // The screen only shows what was stored: a change that could not be saved would be gone after a reload
  const [saveFailed, setSaveFailed] = useState(false);
  const saved = useCallback((ok: boolean) => {
    setSaveFailed(!ok);
    return ok;
  }, []);

  const handleLogChange = useCallback(
    (newLog: DailyLog): boolean => {
      if (!saved(saveLog(newLog))) return false;
      setLog(newLog);
      return true;
    },
    [saved],
  );

  const handleAddEntry = useCallback(
    (entry: FoodEntry) => {
      return handleLogChange({ ...log, entries: [...log.entries, entry] });
    },
    [log, handleLogChange],
  );

  const handleOverridesChange = useCallback((next: TargetOverrides) => {
    if (saved(saveTargetOverrides(next))) setOverrides(next);
  }, [saved]);

  const handleProfileSave = useCallback((newProfile: UserProfile) => {
    if (saved(saveProfile(newProfile))) setProfile(newProfile);
  }, [saved]);

  const handleSaveMeal = useCallback(
    (name: string, entries: FoodEntry[]) => {
      const meal: SavedMeal = {
        id: crypto.randomUUID(),
        name,
        entries: entries.map(({ id: _id, ...rest }) => rest),
      };
      const updated = [...savedMeals, meal];
      if (!saved(saveSavedMeals(updated))) return false;
      setSavedMeals(updated);
      return true;
    },
    [savedMeals, saved],
  );

  const handleLoadSavedMeal = useCallback(
    (meal: SavedMeal, mealType: MealType) => {
      const newEntries: FoodEntry[] = meal.entries.map((e) => ({
        ...e,
        id: crypto.randomUUID(),
        meal: mealType,
      }));
      return handleLogChange({ ...log, entries: [...log.entries, ...newEntries] });
    },
    [log, handleLogChange],
  );

  const handleCopyYesterday = useCallback((): number | null => {
    const yesterdayDate = shiftDate(date, -1);
    const yesterdayLog = getLog(yesterdayDate);
    if (yesterdayLog.entries.length === 0) return 0;
    const copiedEntries: FoodEntry[] = yesterdayLog.entries.map((e) => ({
      ...e,
      id: crypto.randomUUID(),
    }));
    return handleLogChange({ date, entries: [...log.entries, ...copiedEntries] }) ? copiedEntries.length : null;
  }, [date, log, handleLogChange]);

  const goals = useMemo(() => computeTargets(profile, overrides), [profile, overrides]);

  return (
    <TargetsContext.Provider value={goals}>
    <div className="flex flex-col h-dvh" style={{ background: "var(--paper)" }}>
      <h1 className="sr-only">Calorie Counter</h1>

      {/* Main scrollable area */}
      <main
        className="flex-1 overflow-y-auto px-4 pb-20"
        // keep content clear of the iOS status bar (viewport-fit=cover)
        style={{ paddingTop: "calc(1rem + env(safe-area-inset-top))" }}
      >
        <div className="max-w-lg mx-auto">
          {page === "log" && (
            <DailyLogView
              date={date}
              log={log}
              savedMeals={savedMeals}
              onDateChange={setDate}
              onLogChange={handleLogChange}
              onSaveMeal={handleSaveMeal}
              onLoadSavedMeal={handleLoadSavedMeal}
              onCopyYesterday={handleCopyYesterday}
            />
          )}
          {page === "foods" && <FoodsView date={date} onAdd={handleAddEntry} />}
          {page === "dashboard" && (
            <DashboardView date={date} goals={goals} version={dataVersion} />
          )}
          {page === "profile" && (
            <ProfileView
              profile={profile}
              onSave={handleProfileSave}
              overrides={overrides}
              onOverridesChange={handleOverridesChange}
              aiAccess={aiAccess}
            />
          )}
        </div>
      </main>

      {/* Above any open dialog (z-50), which keeps what was typed */}
      {saveFailed && (
        <div
          role="alert"
          className="fixed left-4 right-4 z-[60] mx-auto max-w-md flex items-center gap-3 rounded-xl px-4 py-3 text-sm bg-[var(--ink)] text-[var(--paper)]"
          style={{ top: "calc(1rem + env(safe-area-inset-top))" }}
        >
          <span className="flex-1">Not saved: this browser's storage is full or blocked. Nothing was changed.</span>
          <button onClick={() => setSaveFailed(false)} className="font-semibold cursor-pointer">
            OK
          </button>
        </div>
      )}

      {/* Bottom navigation */}
      <nav
        className="shrink-0 fixed bottom-0 left-0 right-0 flex items-center justify-around py-2 px-2"
        style={{
          paddingBottom: "calc(0.5rem + env(safe-area-inset-bottom))",
          background: "var(--dock)",
          borderTop: "1px solid var(--line)",
        }}
      >
        {NAV_ITEMS.map((item) => (
          <button
            key={item.id}
            onClick={() => setPage(item.id)}
            className="flex flex-col items-center gap-0.5 px-3 py-1 rounded-lg cursor-pointer"
            style={{
              background: "transparent",
              border: "none",
              color: page === item.id ? "var(--accent)" : "var(--muted)",
            }}
          >
            {item.icon}
            <span className="text-[0.625rem] font-medium">{item.label}</span>
          </button>
        ))}
      </nav>
    </div>
    </TargetsContext.Provider>
  );
}
