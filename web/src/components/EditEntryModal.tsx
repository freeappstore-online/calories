import { useState } from "react";
import { MACRO_KEYS, type FoodEntry, type MacroKey, type MealType } from "../data/types";
import { findFood, formatGrams, imageFor, isValidGrams, MAX_GRAMS, MIN_GRAMS, servingsFor } from "../lib/customFoods";
import { rescaleEntry } from "../lib/entryEdit";
import { formatMacro } from "../lib/nutrition";
import Modal from "./Modal";
import { FAT_COLOR } from "../lib/colors";
import FoodIcon from "./FoodIcon";

const MEALS: { id: MealType; label: string }[] = [
  { id: "breakfast", label: "Breakfast" },
  { id: "lunch", label: "Lunch" },
  { id: "dinner", label: "Dinner" },
  { id: "snacks", label: "Snacks" },
];

const inputStyle = { background: "var(--panel)", border: "1px solid var(--line)", color: "var(--ink)" };

interface EditEntryModalProps {
  entry: FoodEntry;
  onSave: (entry: FoodEntry) => void;
  onClose: () => void;
}

/** Edit a logged entry: portion (food entries) or name/macros (quick add), plus meal */
export default function EditEntryModal({ entry, onSave, onClose }: EditEntryModalProps) {
  const isFood = entry.foodId !== null && entry.portionGrams > 0;
  // Library and custom foods alike
  const food = isFood ? findFood(entry.foodId!) : undefined;
  const servings = food ? servingsFor(food) : undefined;
  const image = imageFor(entry.foodId, entry.name);
  const [meal, setMeal] = useState<MealType>(entry.meal);
  const [gramsText, setGramsText] = useState(String(Math.round(entry.portionGrams * 10) / 10));
  const [name, setName] = useState(entry.name);
  const [quick, setQuick] = useState({
    calories: String(entry.calories),
    ...(Object.fromEntries(MACRO_KEYS.map((k) => [k, String(entry[k] ?? "")])) as Record<MacroKey, string>),
  });

  const grams = Number(gramsText);
  const gramsValid = gramsText.trim() !== "" && Number.isFinite(grams) && isValidGrams(grams);
  const quickNums = {
    calories: Number(quick.calories),
    // A blank field is an unknown amount, not zero
    ...(Object.fromEntries(MACRO_KEYS.map((k) => [k, quick[k].trim() === "" ? null : Number(quick[k])])) as Record<MacroKey, number | null>),
  };
  const quickValid =
    quick.calories.trim() !== "" && Object.values(quickNums).every((n) => n === null || (Number.isFinite(n) && n >= 0));
  const valid = isFood ? gramsValid : quickValid;

  const preview = isFood && gramsValid ? rescaleEntry(entry, grams) : entry;

  const handleSave = () => {
    if (!valid) return;
    if (isFood) {
      onSave({ ...preview, meal });
    } else {
      onSave({
        ...entry,
        meal,
        name: name.trim() || "Quick add",
        ...quickNums,
        calories: Math.round(quickNums.calories),
      });
    }
  };

  return (
    <Modal
      titleId="edit-entry-title"
      onClose={onClose}
      sheet
      className="w-full max-w-lg max-h-[90vh] flex flex-col rounded-t-2xl sm:rounded-2xl overflow-hidden"
      style={{ background: "var(--paper)", border: "1px solid var(--line)" }}
    >
      <div className="px-4 py-3 shrink-0" style={{ borderBottom: "1px solid var(--line)" }}>
        <h2 id="edit-entry-title" className="text-base font-bold truncate" style={{ color: "var(--ink)" }}>
          Edit {entry.name}
        </h2>
      </div>
      <div className="p-4 flex flex-col gap-3 overflow-y-auto">
        {isFood ? (
          <>
            {image && (
              <div className="flex justify-center">
                <FoodIcon image={image} size={72} />
              </div>
            )}
            {servings && servings.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {servings.map((s) => (
                  <button
                    key={s.label}
                    onClick={() => setGramsText(String(s.grams))}
                    className="px-3 py-1.5 rounded-lg text-xs cursor-pointer"
                    style={{
                      background: grams === s.grams ? "var(--accent)" : "var(--panel)",
                      color: grams === s.grams ? "#fff" : "var(--ink)",
                      border: `1px solid ${grams === s.grams ? "var(--accent)" : "var(--line)"}`,
                    }}
                  >
                    {s.label} ({formatGrams(s.grams)})
                  </button>
                ))}
              </div>
            )}
            <label className="text-xs font-medium block" style={{ color: "var(--muted)" }}>
              Amount (grams)
              <input
                type="number"
                min={MIN_GRAMS}
                max={MAX_GRAMS}
                step="any"
                value={gramsText}
                onChange={(e) => setGramsText(e.target.value)}
                className="w-full mt-1 px-3 py-2 rounded-lg text-sm outline-none"
                style={inputStyle}
              />
            </label>
            <div className="rounded-xl p-3 grid grid-cols-4 gap-2 text-center" style={{ background: "var(--panel)" }}>
              {[
                ["cal", gramsValid ? String(Math.round(preview.calories)) : "–", "var(--accent)"],
                ["protein", gramsValid ? formatMacro(preview.protein) : "–", "#3b82f6"],
                ["carbs", gramsValid ? formatMacro(preview.carbs) : "–", "#f59e0b"],
                ["fat", gramsValid ? formatMacro(preview.fat) : "–", FAT_COLOR],
              ].map(([label, val, color]) => (
                <div key={label}>
                  <div className="text-sm font-bold" style={{ color }}>{val}</div>
                  <div className="text-[0.625rem]" style={{ color: "var(--muted)" }}>{label}</div>
                </div>
              ))}
            </div>
          </>
        ) : (
          <>
            <label className="text-xs font-medium block" style={{ color: "var(--muted)" }}>
              Name
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full mt-1 px-3 py-2 rounded-lg text-sm outline-none"
                style={inputStyle}
              />
            </label>
            <div className="grid grid-cols-2 gap-2">
              {(
                [
                  ["calories", "Calories"],
                  ["protein", "Protein (g)"],
                  ["carbs", "Carbs (g)"],
                  ["fat", "Fat (g)"],
                  ["fiber", "Fiber (g)"],
                  ["sugar", "Sugar (g)"],
                ] as const
              ).map(([key, label]) => (
                <label key={key} className="text-xs font-medium block" style={{ color: "var(--muted)" }}>
                  {label}
                  <input
                    type="number"
                    min={0}
                    placeholder={key === "calories" ? undefined : "Unknown"}
                    value={quick[key]}
                    onChange={(e) => setQuick({ ...quick, [key]: e.target.value })}
                    className="w-full mt-1 px-3 py-2 rounded-lg text-sm outline-none"
                    style={inputStyle}
                  />
                </label>
              ))}
            </div>
          </>
        )}

        <div className="grid grid-cols-4 gap-1" role="group" aria-label="Meal">
          {MEALS.map((m) => (
            <button
              key={m.id}
              onClick={() => setMeal(m.id)}
              aria-pressed={meal === m.id}
              className="py-1.5 rounded-lg text-xs cursor-pointer"
              style={{
                background: meal === m.id ? "var(--accent)" : "var(--panel)",
                color: meal === m.id ? "#fff" : "var(--muted)",
                border: "none",
              }}
            >
              {m.label}
            </button>
          ))}
        </div>

        <div className="flex gap-2">
          <button
            onClick={onClose}
            className="flex-1 py-2.5 rounded-lg text-sm cursor-pointer"
            style={{ background: "var(--panel)", color: "var(--muted)", border: "1px solid var(--line)" }}
          >
            Cancel
          </button>
          <button
            onClick={handleSave}
            disabled={!valid}
            className="flex-1 py-2.5 rounded-lg text-sm font-semibold cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
            style={{ background: "var(--accent)", color: "#fff", border: "none" }}
          >
            Save
          </button>
        </div>
      </div>
    </Modal>
  );
}
