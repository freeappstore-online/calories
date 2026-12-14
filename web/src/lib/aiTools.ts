// The tools an AI on this computer can call through the FreeAppStore desktop app (see lib/useAiAccess.ts).
// Errors are thrown as instructions: the AI reads them as-is. Results stay far below the bridge's 1 MB message cap.

import { RUNTIME_LIMITS, type RuntimeSchema, type RuntimeTool } from "@freeappstore/sdk";
import type { AppTool } from "@freeappstore/sdk/bridge";
import { foods, servingSizes } from "../data";
import { MACRO_KEYS, MICRO_DEFS, type CustomFood, type DailyLog, type FoodEntry, type FoodItem, type MacroKey, type MealType, type MicroKey } from "../data/types";
import { normalizeBarcode } from "./barcode/gtin";
import { lookupBarcode, OFF_ATTRIBUTION } from "./barcode/off";
import { buildCustomFood, customFoodByBarcode, findFood, getCustomFoods, isValidGrams, MAX_CUSTOM_VALUE, MAX_GRAMS, MIN_GRAMS, saveCustomFood, servingsFor } from "./customFoods";
import { shiftDate, today, toDateString } from "./dates";
import { defaultMealForTime, rescaleEntry } from "./entryEdit";
import { matchesQuery, normalizeSearch, sameWord, searchWords } from "./foodSearch";
import { parseLabel } from "./labelParser";
import { countUnknownMacros, scaleMicros, scaleNutrition, sumEntries, sumMicros } from "./nutrition";
import type { EngineId, OcrLine } from "./ocr/types";
import { describeScan, type CorrectKey } from "./scanLab/accuracy";
import { getJobState } from "./scanLab/jobState";
import { accuracyReport, blobToDataUrl, getItem, itemReport, itemSummary, labAccuracy, listItems, PHOTO_KINDS, setCorrect, storageBytes, type LabItem, type PhotoKind } from "./scanLab/store";
import { getAllLogs, getLog, getProfile, getTargetOverrides, saveLog } from "./storage";
import { computeTargets } from "./targets";

/** Fires after a tool changed the log, the custom foods or the lab, so the screen shows it live */
export const DATA_CHANGED_EVENT = "calories:data-changed";

/** What the tools need from the browser side; the pure rest works on storage */
export interface AiDeps {
  /** Start reading a lab item's photos with downloaded models, resolving when done */
  rerun: (itemId: string, engine?: EngineId) => Promise<unknown>;
  readyEngines: () => EngineId[];
  /** Tell the screen the log or custom foods changed */
  changed: () => void;
  /** Longest a rerun_scan call waits before reporting it is still running (the bridge gives up at 30 s) */
  waitMs?: number;
}

const MEALS: MealType[] = ["breakfast", "lunch", "dinner", "snacks"];
const MAX_RANGE_DAYS = 366;
const r1 = (n: number) => Math.round(n * 10) / 10;
/** null = unknown, passed on as null so the AI does not take it for zero */
const r1OrNull = (n: number | null) => (n === null ? null : r1(n));

function dateArg(value: unknown, name: string): string {
  const d = value === undefined || value === null || value === "" ? today() : value;
  if (typeof d !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(d) || toDateString(new Date(d + "T12:00:00")) !== d) {
    throw new Error(`"${String(value)}" is not a valid ${name}. Use YYYY-MM-DD, for example ${today()}.`);
  }
  return d;
}

const mealArg = (value: unknown): MealType => {
  if (value === undefined || value === null || value === "") return defaultMealForTime(new Date());
  if (!MEALS.includes(value as MealType)) throw new Error(`Meal "${String(value)}" is not one of: ${MEALS.join(", ")}.`);
  return value as MealType;
};

function numberArg(value: unknown, name: string, { min = 0, max = MAX_CUSTOM_VALUE, required = false } = {}): number | undefined {
  if (value === undefined || value === null) {
    if (required) throw new Error(`${name} is required. Give a number.`);
    return undefined;
  }
  if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max) {
    throw new Error(`${name} must be a number from ${min} to ${max}; got ${JSON.stringify(value)}.`);
  }
  return value;
}

/** The optional macros of a food; what was not given is unknown (null), not zero */
function macrosArg(a: Record<string, unknown>): Record<MacroKey, number | null> {
  return Object.fromEntries(MACRO_KEYS.map((k) => [k, numberArg(a[k], k) ?? null])) as Record<MacroKey, number | null>;
}

function microsArg(value: unknown): Partial<Record<MicroKey, number>> {
  if (value === undefined || value === null) return {};
  if (typeof value !== "object" || Array.isArray(value)) throw new Error("micros must be an object like {\"sodium\": 190}.");
  const out: Partial<Record<MicroKey, number>> = {};
  for (const [k, v] of Object.entries(value)) {
    const def = MICRO_DEFS.find((m) => m.key === k);
    if (!def) throw new Error(`"${k}" is not a micronutrient. Use: ${MICRO_DEFS.map((m) => m.key).join(", ")}.`);
    const n = numberArg(v, k);
    if (n !== undefined) out[def.key] = n;
  }
  return out;
}

const microsSchema = (description: string) => ({
  type: "object",
  description,
  properties: Object.fromEntries(MICRO_DEFS.map((m) => [m.key, { type: "number", description: m.unit }])),
  additionalProperties: false,
});

// ── Scan lab ──

async function itemArg(id: unknown): Promise<LabItem> {
  if (typeof id !== "string" || !id) throw new Error("Pass the scan's id. Call list_scans to see the ids.");
  const item = await getItem(id);
  if (!item) {
    const ids = (await listItems()).map((i) => `${i.id} (${i.name || "unnamed"})`).join(", ");
    throw new Error(`There is no scan with id "${id}". ${ids ? `Scans: ${ids}.` : "The scan lab is empty: the user adds items in Profile, Label scanner, Scan lab."}`);
  }
  return item;
}

const photoArg = (value: unknown): PhotoKind => {
  if (!PHOTO_KINDS.includes(value as PhotoKind)) throw new Error('photo must be "front" or "nutrition".');
  return value as PhotoKind;
};

/** Nothing the AI is sent may pass this: the bridge refuses 1 MB messages, with some room for the envelope */
const MAX_RESULT_BYTES = 900_000;

const CORRECT_KEYS: CorrectKey[] = ["calories", "protein", "carbs", "fat", "fiber", "sugar", ...MICRO_DEFS.map((m) => m.key), "servingGrams"];

function parseCorrect(values: unknown): Partial<Record<CorrectKey, number | null>> {
  if (typeof values !== "object" || values === null || Array.isArray(values) || Object.keys(values).length === 0) {
    throw new Error(`Pass "values" as an object of the label's true values per serving, e.g. {"calories": 250, "protein": 12}. Fields: ${CORRECT_KEYS.join(", ")}. Use null to clear one.`);
  }
  const out: Partial<Record<CorrectKey, number | null>> = {};
  for (const [k, v] of Object.entries(values)) {
    if (!CORRECT_KEYS.includes(k as CorrectKey)) throw new Error(`"${k}" is not a field. Fields: ${CORRECT_KEYS.join(", ")}.`);
    out[k as CorrectKey] = v === null ? null : numberArg(v, k);
  }
  return out;
}

function scanTools(deps: AiDeps): AppTool[] {
  return [
    {
      name: "list_scans",
      description:
        "List the scan lab: real nutrition-label photos the user saved, each with a front photo and a nutrition-panel photo that every downloaded OCR model has read. " +
        "Returns every item (id, name, which photos and models, whether correct values are entered, the chain's accuracy), the overall accuracy per model and the storage used. Call this first.",
      inputSchema: { type: "object", properties: {} },
      handler: async () => {
        const items = await listItems();
        const overall = labAccuracy(items);
        const pc = (a: { total: number; right: number }) => (a.total ? Math.round((100 * a.right) / a.total) : null);
        return {
          count: items.length,
          storageBytes: storageBytes(items),
          downloadedModels: deps.readyEngines(),
          overallAccuracy: {
            itemsWithCorrectValues: overall.items,
            chain: overall.chain && { ...overall.chain, percentRight: pc(overall.chain) },
            byEngine: Object.fromEntries(Object.entries(overall.byEngine).map(([e, a]) => [e, { ...a, percentRight: pc(a) }])),
          },
          items: items.map(itemSummary),
        };
      },
    },
    {
      name: "get_scan",
      description:
        "Everything about one scan: for each model and photo the raw text it read, the parsed values with the printed name and figure each came from, warnings, confidence, time, " +
        "whether the failover chain would pick it, plus the correct values the user entered and the per-model accuracy. Photos are separate (get_scan_photo). " +
        "Box positions are left out unless include_boxes is true; use photo or engine to narrow a large result.",
      inputSchema: {
        type: "object",
        properties: {
          id: { type: "string", description: "Scan id from list_scans." },
          photo: { type: "string", enum: ["front", "nutrition"], description: "Only reads of this photo." },
          engine: { type: "string", enum: ["paddle", "tesseract", "florence"], description: "Only reads by this model." },
          include_boxes: { type: "boolean", description: "Include every recognised line with its box in image pixels." },
        },
        required: ["id"],
      },
      handler: async ({ id, photo, engine, include_boxes }) => {
        const item = await itemArg(id);
        const report = itemReport(item, include_boxes === true);
        const reads = report.reads.filter((r) => (photo === undefined || r.photo === photo) && (engine === undefined || r.engine === engine));
        const out = { ...report, reads, ...jobStatus(item) };
        if (JSON.stringify(out).length > MAX_RESULT_BYTES) {
          throw new Error("This scan is too large to return in one call. Narrow it with photo (front or nutrition) and engine, or leave include_boxes off.");
        }
        return out;
      },
    },
    {
      name: "get_scan_photo",
      description: "One of a scan's photos, downscaled, as a JPEG data URL (at most about 640 KB of image) so you can look at the real label.",
      inputSchema: {
        type: "object",
        properties: { id: { type: "string", description: "Scan id." }, photo: { type: "string", enum: ["front", "nutrition"] } },
        required: ["id", "photo"],
      },
      handler: async ({ id, photo }) => {
        const item = await itemArg(id);
        const kind = photoArg(photo);
        const p = item[kind];
        if (!p) throw new Error(`This scan has no ${kind} photo. The user adds it in the app: Profile, Label scanner, Scan lab, open "${item.name || "this item"}".`);
        return { id: item.id, photo: kind, mime: p.small.type || "image/jpeg", width: p.width, height: p.height, bytes: p.small.size, dataUrl: await blobToDataUrl(p.small) };
      },
    },
    {
      name: "rerun_scan",
      description:
        "Read a scan's photos again with the current parser and models (all downloaded models, or just one), to check parser changes against real photos. " +
        "Replaces the earlier reads. A slow model may not finish in time: the call then returns status \"running\"; call get_scan a little later to see the new reads.",
      inputSchema: {
        type: "object",
        properties: {
          id: { type: "string", description: "Scan id." },
          engine: { type: "string", enum: ["paddle", "tesseract", "florence"], description: "Only this model. Default: every downloaded model." },
        },
        required: ["id"],
      },
      handler: async ({ id, engine }) => {
        const item = await itemArg(id);
        const ready = deps.readyEngines();
        if (engine !== undefined && !["paddle", "tesseract", "florence"].includes(engine)) throw new Error('engine must be "paddle", "tesseract" or "florence".');
        if (ready.length === 0) throw new Error("No scanner model is downloaded. The user downloads one in the app: Profile, Label scanner (PaddleOCR is recommended).");
        if (engine !== undefined && !ready.includes(engine)) throw new Error(`The ${engine} model is not downloaded. Downloaded: ${ready.join(", ")}. Omit engine to use them all, or ask the user to download it in Profile, Label scanner.`);
        if (!item.front && !item.nutrition) throw new Error("This scan has no photos to read. The user adds them in the app.");
        const done = deps.rerun(item.id, engine);
        const finished = await Promise.race([done.then(() => true), new Promise<false>((r) => setTimeout(() => r(false), deps.waitMs ?? 20_000))]);
        if (!finished) return { id: item.id, status: "running", message: "Still reading. Call get_scan in a few seconds; reads are saved as each model finishes." };
        const fresh = await itemArg(item.id);
        return { id: item.id, status: "done", accuracy: accuracyReport(fresh), reads: itemReport(fresh, false).reads.map((r) => ({ photo: r.photo, engine: r.engine, ms: r.ms, good: r.good, chainPick: r.chainPick ?? false, error: r.error, values: r.parsed?.values })) };
      },
    },
    {
      name: "set_correct_values",
      description:
        "Record the label's true values for a scan (per serving, as printed), so the lab can score each model. Merges with what is there; null clears a field. " +
        `Fields: ${CORRECT_KEYS.join(", ")}. Returns the updated accuracy.`,
      inputSchema: {
        type: "object",
        properties: {
          id: { type: "string", description: "Scan id." },
          values: { type: "object", description: 'True values, e.g. {"calories": 250, "protein": 12, "servingGrams": 40}.', additionalProperties: { type: ["number", "null"] } },
        },
        required: ["id", "values"],
      },
      handler: async ({ id, values }) => {
        const item = await itemArg(id);
        const saved = (await setCorrect(item.id, parseCorrect(values)))!;
        return { id: saved.id, correct: saved.correct, accuracy: accuracyReport(saved) };
      },
    },
    {
      name: "parse_text",
      description:
        "Run the app's label parser on text you give it (one line per row of the label), for parser experiments. Returns the values it finds per serving, the printed name and figure each came from, warnings and conflicts. Nothing is saved.",
      inputSchema: { type: "object", properties: { text: { type: "string", description: "OCR text of a nutrition label." } }, required: ["text"] },
      handler: ({ text }) => {
        if (typeof text !== "string" || !text.trim()) throw new Error("Pass the label text in `text`, one line per row, e.g. \"Protein 12 g\\nCarbohydrate 30 g\".");
        if (text.length > 20_000) throw new Error("text is longer than 20000 characters. Pass only the nutrition panel.");
        const lines: OcrLine[] = text.split(/\r?\n/).map((l) => l.replace(/\s+/g, " ").trim()).filter(Boolean).map((t) => ({ text: t, conf: null, quad: [[0, 0], [1, 0], [1, 1], [0, 1]] }));
        return describeScan(parseLabel(text), lines);
      },
    },
  ];
}

/** Whether reads are running now, so the AI knows to ask again later */
function jobStatus(item: LabItem) {
  const { job, queued } = getJobState();
  return queued > 0 ? { readingNow: { thisScan: job?.itemId === item.id ? job : null, runsQueued: queued } } : {};
}

// ── Food log ──

const entryOut = (e: FoodEntry) => ({
  id: e.id,
  meal: e.meal,
  name: e.name,
  foodId: e.foodId,
  grams: e.portionGrams,
  calories: Math.round(e.calories),
  protein: r1OrNull(e.protein),
  carbs: r1OrNull(e.carbs),
  fat: r1OrNull(e.fat),
  fiber: r1OrNull(e.fiber),
  sugar: r1OrNull(e.sugar),
});

const TOTAL_KEYS = ["calories", ...MACRO_KEYS] as const;

/** Totals are a minimum for the nutrients listed here: that many entries have no value for them */
function unknownOut(entries: FoodEntry[]) {
  const unknown = Object.entries(countUnknownMacros(entries)).filter(([, n]) => n > 0);
  return unknown.length > 0 ? { entriesWithoutValue: Object.fromEntries(unknown) } : {};
}

function targetsOut() {
  const t = computeTargets(getProfile(), getTargetOverrides());
  return Object.fromEntries(TOTAL_KEYS.map((k) => [k, Math.round(t[k])]));
}

function dayOut(date: string) {
  const { entries } = getLog(date);
  const totals = sumEntries(entries);
  const targets = computeTargets(getProfile(), getTargetOverrides());
  const byMeal = Object.fromEntries(MEALS.map((m) => [m, sumEntries(entries.filter((e) => e.meal === m))]));
  const micros = sumMicros(entries);
  return {
    date,
    entries: entries.map(entryOut),
    totals,
    ...unknownOut(entries),
    targets: targetsOut(),
    percentOfTarget: Object.fromEntries(TOTAL_KEYS.map((k) => [k, Math.round((100 * totals[k]) / targets[k])])),
    byMeal,
    micronutrients: Object.fromEntries(
      MICRO_DEFS.filter((m) => micros[m.key].coveredEntries > 0).map((m) => [m.key, { total: r1(micros[m.key].total), unit: m.unit, target: targets[m.key], entriesWithoutValue: micros[m.key].unknownEntries }]),
    ),
  };
}

const foodOut = (f: FoodItem) => ({
  id: f.id,
  name: f.name,
  category: f.category,
  per100g: Object.fromEntries([...TOTAL_KEYS, ...MICRO_DEFS.map((m) => m.key)].map((k) => [k, f[k as keyof FoodItem]]).filter(([, v]) => v !== null)),
  servings: servingsFor(f) ?? [],
});

const customOut = (f: CustomFood) => ({ ...foodOut(f), servingLabel: f.servingLabel, servingGrams: f.servingGrams, ...(f.barcode ? { barcode: f.barcode } : {}) });

/** An entry by id, on whichever day it is */
function entryArg(id: unknown): { log: DailyLog; entry: FoodEntry } {
  for (const date of Object.keys(getAllLogs())) {
    const log = getLog(date);
    const entry = log.entries.find((e) => e.id === id);
    if (entry) return { log, entry };
  }
  throw new Error(`There is no entry with id "${String(id)}". Call get_day for that day and use an id from the result.`);
}

/** Save a day's new entries and report its totals */
function saveDay(deps: AiDeps, date: string, entries: FoodEntry[]) {
  if (!saveLog({ date, entries })) throw new Error("Could not save: the browser's storage is full or unavailable. Nothing was changed.");
  deps.changed();
  return { date, totals: sumEntries(entries), ...unknownOut(entries), targets: targetsOut() };
}

const entryDetail = (e: FoodEntry) => ({
  ...entryOut(e),
  micronutrients: Object.fromEntries(Object.entries(e.micros ?? {}).flatMap(([k, v]) => (v === null ? [] : [[k, r1(v)]]))),
});

const entryName = (value: unknown): string => {
  if (typeof value !== "string" || !value.trim()) throw new Error("A quick add needs a name, e.g. \"Coffee with milk\". For a known food pass food_id and grams instead.");
  return value.trim().slice(0, 60);
};

function foodTools(deps: AiDeps): AppTool[] {
  const date = { type: "string", description: "Day as YYYY-MM-DD. Default today." };
  return [
    {
      name: "get_day",
      description: "One day's food log: every entry (with the id), totals, % of the daily target, totals per meal and micronutrients, plus the targets and what is left.",
      inputSchema: { type: "object", properties: { date } },
      handler: ({ date }) => {
        const d = dayOut(dateArg(date, "date"));
        return { ...d, remaining: Object.fromEntries(TOTAL_KEYS.map((k) => [k, r1(Number(d.targets[k]) - d.totals[k])])) };
      },
    },
    {
      name: "get_range_summary",
      description: `Totals per day over a date range (at most ${MAX_RANGE_DAYS} days), the average over days that have entries, and the targets. Days with no entries are listed with logged: false.`,
      inputSchema: {
        type: "object",
        properties: { from: { type: "string", description: "First day, YYYY-MM-DD." }, to: { type: "string", description: "Last day, YYYY-MM-DD. Default today." } },
        required: ["from"],
      },
      handler: ({ from, to }) => {
        const a = dateArg(from, "from date");
        const b = dateArg(to, "to date");
        if (a > b) throw new Error(`from (${a}) is after to (${b}). Swap them.`);
        const days: string[] = [];
        for (let d = a; d <= b; d = shiftDate(d, 1)) {
          days.push(d);
          if (days.length > MAX_RANGE_DAYS) throw new Error(`That range is longer than ${MAX_RANGE_DAYS} days. Ask for a shorter one, or call it more than once.`);
        }
        const all = days.flatMap((d) => getLog(d).entries);
        const rows = days.map((d) => {
          const entries = getLog(d).entries;
          return { date: d, logged: entries.length > 0, entries: entries.length, ...sumEntries(entries) };
        });
        const logged = rows.filter((r) => r.logged);
        const avg = (k: (typeof TOTAL_KEYS)[number]) => (logged.length ? r1(logged.reduce((s, r) => s + r[k], 0) / logged.length) : null);
        return { from: a, to: b, days: rows, daysLogged: logged.length, averagePerLoggedDay: Object.fromEntries(TOTAL_KEYS.map((k) => [k, avg(k)])), ...unknownOut(all), targets: targetsOut() };
      },
    },
    {
      name: "search_foods",
      description: "Search the food library and the user's custom foods by name. Returns ids to use with add_entry, nutrition per 100 g and common servings. Best matches first; partial: true means no food matched every word and these are the closest.",
      inputSchema: {
        type: "object",
        properties: { query: { type: "string", description: 'Words from the food name, e.g. "greek yogurt".' }, limit: { type: "number", description: "Most results, 1 to 50. Default 10." } },
        required: ["query"],
      },
      handler: ({ query, limit }) => {
        if (typeof query !== "string" || !query.trim()) throw new Error('Pass the food to look for in `query`, e.g. "banana".');
        const max = Math.round(numberArg(limit, "limit", { min: 1, max: 50 }) ?? 10);
        const q = normalizeSearch(query);
        const words = searchWords(query);
        const all: FoodItem[] = [...getCustomFoods(), ...foods];
        let found = all.filter((f) => matchesQuery(query, f.name));
        const partial = found.length === 0;
        if (partial) {
          // "medium banana": keep the foods that match the most words. Short words ("of", "a") match nearly anything.
          const telling = words.filter((w) => w.length >= 3);
          const counted = all.map((f) => ({ f, n: telling.filter((w) => matchesQuery(w, f.name)).length }));
          const most = Math.max(...counted.map((c) => c.n));
          found = most > 0 ? counted.filter((c) => c.n === most).map((c) => c.f) : [];
        }
        const hits = found
          .map((f) => {
            const n = normalizeSearch(f.name);
            const names = searchWords(f.name);
            const exact = names.every((x) => words.some((w) => sameWord(x, w)));
            return { f, rank: exact ? 0 : n.startsWith(q) ? 1 : names.some((x) => words.some((w) => x.startsWith(w) || sameWord(x, w))) ? 2 : 3 };
          })
          .sort((x, y) => x.rank - y.rank || x.f.name.length - y.f.name.length);
        return { query, total: hits.length, ...(partial && hits.length > 0 ? { partial } : {}), foods: hits.slice(0, max).map((h) => foodOut(h.f)) };
      },
    },
    {
      name: "add_entry",
      description:
        "Log food. Call search_foods first: a known food (food_id and grams) records full nutrition. Only when nothing matches, quick add with name, calories " +
        "and every other nutrient you know, as totals for the portion eaten, not per 100 g. What you leave out is recorded as unknown. " +
        "Fix mistakes with update_entry, not a second entry. Returns the entry and the day's new totals.",
      inputSchema: {
        type: "object",
        properties: {
          food_id: { type: "string", description: "Food id from search_foods / list_custom_foods." },
          grams: { type: "number", description: `Portion in grams, ${MIN_GRAMS} to ${MAX_GRAMS}. With food_id.` },
          name: { type: "string", description: "Quick add: what it is." },
          calories: { type: "number", description: "Quick add: calories." },
          ...Object.fromEntries(MACRO_KEYS.map((k) => [k, { type: "number", description: "Quick add: g" }])),
          micros: microsSchema("Quick add: micronutrients in the portion."),
          meal: { type: "string", enum: MEALS, description: "Default: the meal that fits the time of day." },
          date,
        },
        additionalProperties: false,
      },
      handler: (a) => {
        const day = dateArg(a.date, "date");
        const meal = mealArg(a.meal);
        let entry: FoodEntry;
        if (a.food_id !== undefined) {
          const food = typeof a.food_id === "string" ? findFood(a.food_id) : undefined;
          if (!food) throw new Error(`There is no food with id "${String(a.food_id)}". Call search_foods or list_custom_foods and use an id from the result.`);
          if (a.grams === undefined) throw new Error(`Pass grams, the portion eaten, ${MIN_GRAMS} to ${MAX_GRAMS}. Common servings: ${(servingsFor(food) ?? servingSizes[food.id] ?? []).map((s) => `${s.label} = ${s.grams} g`).join(", ") || "none listed"}.`);
          const grams = numberArg(a.grams, "grams", { min: MIN_GRAMS, max: MAX_GRAMS, required: true })!;
          if (!isValidGrams(grams)) throw new Error(`grams must be from ${MIN_GRAMS} to ${MAX_GRAMS}.`);
          entry = { id: crypto.randomUUID(), foodId: food.id, name: food.name, meal, portionGrams: grams, ...scaleNutrition(food, grams), micros: scaleMicros(food, grams) };
        } else if (a.name !== undefined || a.calories !== undefined) {
          entry = {
            id: crypto.randomUUID(),
            foodId: null,
            name: entryName(a.name),
            meal,
            portionGrams: 0,
            calories: numberArg(a.calories, "calories", { required: true })!,
            ...macrosArg(a),
            micros: microsArg(a.micros),
          };
        } else {
          throw new Error("Pass either food_id and grams (a known food, see search_foods), or name and calories (a quick add).");
        }
        return { added: entryDetail(entry), day: saveDay(deps, day, [...getLog(day).entries, entry]) };
      },
    },
    {
      name: "update_entry",
      description:
        "Correct a logged entry; only the fields passed change. A food entry (grams above 0) takes grams and meal: its nutrition follows the portion. " +
        "A quick add takes name, calories, nutrients (totals for the portion) and meal.",
      inputSchema: {
        type: "object",
        properties: {
          entry_id: { type: "string", description: "Entry id from get_day or add_entry." },
          grams: { type: "number", description: "New portion." },
          name: { type: "string" },
          calories: { type: "number" },
          ...Object.fromEntries(MACRO_KEYS.map((k) => [k, { type: "number" }])),
          micros: microsSchema("Added to those already recorded."),
          meal: { type: "string", enum: MEALS },
        },
        required: ["entry_id"],
        additionalProperties: false,
      },
      handler: ({ entry_id, meal, ...a }) => {
        const { log, entry } = entryArg(entry_id);
        const given = Object.keys(a).filter((k) => a[k] !== undefined && a[k] !== null);
        if (given.length === 0 && !meal) throw new Error("Pass at least one field to change, e.g. grams or meal.");
        let next: FoodEntry;
        if (entry.portionGrams > 0) {
          const fixed = given.filter((k) => k !== "grams");
          if (fixed.length > 0) throw new Error(`"${entry.name}" was logged from a food, so ${fixed.join(", ")} cannot be set. Change grams, or delete the entry and add the right one.`);
          const grams = numberArg(a.grams, "grams", { min: MIN_GRAMS, max: MAX_GRAMS });
          next = grams === undefined ? entry : rescaleEntry(entry, grams);
        } else {
          if (given.includes("grams")) throw new Error(`"${entry.name}" is a quick add without a weight, so grams cannot be set. Change its calories and nutrients instead.`);
          const numbers = Object.fromEntries(TOTAL_KEYS.filter((k) => given.includes(k)).map((k) => [k, numberArg(a[k], k)]));
          next = { ...entry, ...numbers, ...(given.includes("name") ? { name: entryName(a.name) } : {}), micros: { ...entry.micros, ...microsArg(a.micros) } };
        }
        if (meal) next = { ...next, meal: mealArg(meal) };
        return { updated: entryDetail(next), day: saveDay(deps, log.date, log.entries.map((e) => (e.id === entry.id ? next : e))) };
      },
    },
    {
      name: "delete_entry",
      description: "Delete a logged entry for good, such as a duplicate. To correct one, use update_entry.",
      inputSchema: { type: "object", properties: { entry_id: { type: "string", description: "Entry id from get_day or add_entry." } }, required: ["entry_id"], additionalProperties: false },
      handler: ({ entry_id }) => {
        const { log, entry } = entryArg(entry_id);
        return { deleted: entryDetail(entry), day: saveDay(deps, log.date, log.entries.filter((e) => e.id !== entry.id)) };
      },
    },
    {
      name: "list_custom_foods",
      description: "The user's custom foods (their own labels), with ids, nutrition per 100 g and their serving.",
      inputSchema: { type: "object", properties: {} },
      handler: () => ({ foods: getCustomFoods().map(customOut) }),
    },
    {
      name: "create_custom_food",
      description:
        "Create a custom food from label values for one serving (stored per 100 g). Name, serving_grams and calories are required; micronutrients are optional per serving " +
        `(${MICRO_DEFS.map((m) => `${m.key} in ${m.unit}`).join(", ")}). Shows in the app's Foods list; log it with add_entry.`,
      inputSchema: {
        type: "object",
        properties: {
          name: { type: "string", description: "Food name, up to 60 characters." },
          serving_label: { type: "string", description: 'The serving as the label says, e.g. "1 bar". Default "1 serving".' },
          serving_grams: { type: "number", description: `Grams in one serving, ${MIN_GRAMS} to ${MAX_GRAMS}.` },
          calories: { type: "number" },
          protein: { type: "number", description: "g per serving" },
          carbs: { type: "number", description: "g per serving" },
          fat: { type: "number", description: "g per serving" },
          fiber: { type: "number", description: "g per serving" },
          sugar: { type: "number", description: "g per serving" },
          micros: microsSchema("Per serving, keyed by nutrient, e.g. {\"sodium\": 190}."),
          barcode: { type: "string", description: "The product's barcode (EAN/UPC), so the app finds this food again when it is scanned. Optional." },
        },
        required: ["name", "serving_grams", "calories"],
      },
      handler: (a) => {
        const name = typeof a.name === "string" ? a.name.trim() : "";
        if (name.length < 1 || name.length > 60) throw new Error("name is required, 1 to 60 characters.");
        const servingGrams = numberArg(a.serving_grams, "serving_grams", { min: MIN_GRAMS, max: MAX_GRAMS, required: true })!;
        const perServing = { calories: numberArg(a.calories, "calories", { required: true })!, ...macrosArg(a), ...microsArg(a.micros) };
        const barcode = a.barcode === undefined || a.barcode === null || a.barcode === "" ? undefined : (normalizeBarcode(String(a.barcode)) ?? undefined);
        if (a.barcode && !barcode) throw new Error(`"${String(a.barcode)}" is not a valid barcode number (EAN-13, UPC-A, EAN-8 or UPC-E, with its check digit).`);
        const food = buildCustomFood({ name, servingLabel: (typeof a.serving_label === "string" && a.serving_label.trim()) || "1 serving", servingGrams, perServing, barcode });
        if (!saveCustomFood(food)) throw new Error("Could not save: the browser's storage is full or unavailable.");
        deps.changed();
        return { created: customOut(food) };
      },
    },
    {
      name: "lookup_barcode",
      description:
        "Look a product up by barcode (EAN-13, UPC-A, EAN-8 or UPC-E digits) in the user's saved foods, then in Open Food Facts (needs the internet; data under the ODbL licence, credit Open Food Facts). " +
        "Returns the name, the serving and the values per serving, ready for create_custom_food (pass the same barcode to keep it). Nothing is saved.",
      inputSchema: { type: "object", properties: { barcode: { type: "string", description: "The digits printed under the barcode." } }, required: ["barcode"] },
      handler: async (a) => {
        const code = normalizeBarcode(String(a.barcode ?? ""));
        if (!code) throw new Error(`"${String(a.barcode ?? "")}" is not a valid barcode number. Pass the 8, 12 or 13 digits printed under the barcode.`);
        const saved = customFoodByBarcode(code);
        if (saved) return { source: "saved", barcode: code, food: customOut(saved) };
        const r = await lookupBarcode(code);
        if (r.status === "found") {
          return { source: r.fromCache ? "cache" : "open_food_facts", attribution: OFF_ATTRIBUTION, barcode: code, name: r.food.name, serving_label: r.food.servingLabel, serving_grams: r.food.servingGrams, per_serving: r.food.values };
        }
        if (r.status === "not-found") throw new Error(`Open Food Facts has no product for ${code}. Ask the user to scan the nutrition label, or enter the values with create_custom_food.`);
        if (r.status === "offline") throw new Error("Open Food Facts could not be reached: this computer is offline. Try again when it is online.");
        throw new Error(r.message);
      },
    },
    {
      name: "get_targets",
      description: "The user's daily targets (calories, protein, carbs, fat, fibre, sugar and micronutrients) as in effect, and which ones they set by hand.",
      inputSchema: { type: "object", properties: {} },
      handler: () => {
        const overrides = getTargetOverrides();
        const t = computeTargets(getProfile(), overrides);
        return { targets: Object.fromEntries(Object.entries(t).map(([k, v]) => [k, r1(v)])), setByUser: Object.keys(overrides), profileSet: getProfile() !== null };
      },
    },
  ];
}

export function buildTools(deps: AiDeps): AppTool[] {
  return [...scanTools(deps), ...foodTools(deps)];
}

// ── Remote AI (fas.runtime, through mcp.freeappstore.online) ──

/** The food log is what an assistant on the phone needs; the scan lab's photos and reports are far past the 12 KB a remote result may be */
const REMOTE: Record<string, Pick<RuntimeTool, "readOnly" | "destructive">> = {
  get_day: { readOnly: true, destructive: false },
  get_range_summary: { readOnly: true, destructive: false },
  search_foods: { readOnly: true, destructive: false },
  add_entry: { readOnly: false, destructive: false },
  update_entry: { readOnly: false, destructive: false },
  // The platform asks for the separate app_destructive permission
  delete_entry: { readOnly: false, destructive: true },
  list_custom_foods: { readOnly: true, destructive: false },
  create_custom_food: { readOnly: false, destructive: false },
  lookup_barcode: { readOnly: true, destructive: false },
  get_targets: { readOnly: true, destructive: false },
};

/** Room for the relay's envelope around the result */
const REMOTE_RESULT_BYTES = RUNTIME_LIMITS.maxResultBytes - 512;

/** The food log tools for a remote assistant. The relay passes on a thrown error only as "tool_failed", so the
 *  tools' instructions come back as an { error } result instead, as does a result too large to carry. */
export function buildRemoteTools(deps: AiDeps): RuntimeTool[] {
  return foodTools(deps)
    .filter((t) => t.name in REMOTE)
    .map((t) => ({
      name: t.name,
      description: t.description,
      inputSchema: t.inputSchema as unknown as RuntimeSchema,
      ...REMOTE[t.name]!,
      handler: async (args, { signal }) => {
        if (signal.aborted) return { error: "Stopped before it ran." };
        try {
          const result = await t.handler(args);
          if (new TextEncoder().encode(JSON.stringify(result ?? null)).length > REMOTE_RESULT_BYTES) {
            return { error: "The result is larger than a remote connection carries (about 12 KB). Ask for less: a shorter date range, a smaller limit, or search_foods by name instead of list_custom_foods." };
          }
          return result;
        } catch (e) {
          return { error: e instanceof Error ? e.message : String(e) };
        }
      },
    }));
}
